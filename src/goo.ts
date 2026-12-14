// Build 0.9g: code-driven clay goo pops.
// A popped bubble becomes a handful of separate, hard-edged clay PIECES (sprites baked by tools/goopieces.py: splat, crown, sag, blob, chunk,
// drop, strand, tendril, bead, dust, smear; one atlas per ball colour + one colour-free shadow atlas). Code only moves, scales, rotates,
// squashes (by scale) and shadows them, every frame (dt-based), so the pop runs at the display's frame rate.
//  - the burst comes AT the viewer: every piece scales in fast with an overshoot, flying pieces gain height `z` off the board (drawn bigger, their
//    shadow on the board falls further down-right, grows softer and lighter), then gravity takes them and they fall off the bottom of the screen.
//  - the core splat lands back on the board where the ball was (squash), sticks, sags, then slides down the board faster and faster and off the
//    bottom; long drips grow out from under it and slide off too. Nothing fades mid-air, nothing is clipped to a frame.
//  - shadows: each piece draws its own shadow just before itself, lowest pieces first, so a piece higher up shades the pieces under it.
// Pure simulation here (no DOM); drawing takes the atlases as arguments (render.ts loads them).

export interface GooPieceDef { id: number; type: string; r: number[]; sc: number[]; sa: number[]; pad: number[] }
export interface GooManifest { w: number; h: number; sw: number; sh: number; shRes?: number; pieces: GooPieceDef[] }

/** One pop request (from a PopFx when its t reaches 0). `role` = the look picked by game.ts pickLook: a core type (splat / sag / crown) for normal
 *  pops, 'glitter' for 6+ chains and Frenzy, 'ring' for clear bubbles and big finales. `scale` includes Frenzy and the random size. */
export interface GooPop { x: number; y: number; color: number; scale: number; role: string; flip?: boolean; rot?: number; crowd?: number } // crowd = pops of this burst (started in the last 0.6 s or still waiting), if the caller knows

export type Phase = 'fly' | 'stick' | 'slide';
export interface Piece {
  def: number; color: number; x: number; y: number; vx: number; vy: number;
  z: number; vz: number; zDrag: number; zGrav: number; // height off the board (0 = on it, 1 = about a ball's width toward the viewer)
  rot: number; vr: number; k: number; // k = screen px per atlas px at z = 0
  flip: boolean; phase: Phase; t: number; hold: number; // hold = seconds left to stick before sliding
  slideG: number; gy: number; grow: number; growT: number; // scale-in: from `grow` to 1 over growT s with an overshoot (the burst toward the camera)
  squash: number; sqT: number; // landing squash amount, its age
  sag: number; align: boolean; seq: number; hh: number; // align = turn along the velocity (drops); hh = half the piece's drawn height (for leaving the screen)
  r0: number; core: boolean; slid: number; emit: number; sheds: number; // r0 = half the longer side at z 0; core splats stretch and shed drops as they slide (slid = px slid)
}

export const GOO = {
  D: 712 / 9, // a bubble's diameter (layout.ts: board width / columns)
  G: 2400, // gravity on flying pieces (px/s^2), close to the falling balls' 2300
  PERSP: 0.8, // drawn size x (1 + PERSP z)
  SH: { dx: 7, dy: 10, liftDx: 70, liftDy: 95, alpha: 0.62, airAlpha: 0.24, grow: 0.18 }, // shadow offset at z 0 / per unit z; alpha at z 0 / z 1
  MAX: 440, // pieces alive at once (all pops together): past this a pop gets only its core and one drip
  SOFT: 230, // from 40 live pieces up to this many, each new pop throws fewer flying pieces (none at SOFT)
  BOTTOM: 1080, // screen height: a piece is gone once fully below it
  /** The chalkboard's inner edges (layout.ts CHALK; render.ts sets them from BOARD): pieces AND their shadows stay inside left / right / top, and leave only through the bottom. */
  BOARD: { x0: 603, x1: 1315, y0: 61, y1: 927 },
  BIG: 8, // a pop with this many others spawned in the last 0.6 s is part of a big clear: only a few splats stick, the rest break up into falling pieces
};

const TYPES: Record<string, number[]> = {};
let defs: GooPieceDef[] = [], shUp = 1; // shUp = 1 / the shadow atlas's resolution
/** Install the baked manifest (render.ts at load; tests pass a fake one). */
export function setGooManifest(m: GooManifest) {
  defs = m.pieces; shUp = 1 / (m.shRes ?? 1); for (const k of Object.keys(TYPES)) delete TYPES[k];
  for (const p of m.pieces) (TYPES[p.type] ??= []).push(p.id);
}
export const gooDefs = () => defs;

type Rand = () => number;
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

export class GooSim {
  pieces: Piece[] = [];
  private seq = 0; private now = 0; private recent: number[] = []; // spawn times of the last pops (big-clear detection)
  constructor(public rand: Rand = Math.random) {}
  private r(a: number, b: number) { return lerp(a, b, this.rand()); }
  private pick<T>(a: T[]): T { return a[Math.floor(this.rand() * a.length) % a.length]; }
  private wpick(w: [string, number][]): string { let s = 0; for (const [, v] of w) s += v; let u = this.rand() * s; for (const [k, v] of w) if ((u -= v) <= 0) return k; return w[w.length - 1][0]; }

  /** Width in screen px -> scale for a piece def (by its longer atlas side). */
  private kFor(id: number, px: number) { const d = defs[id].r; return px / Math.max(d[2], d[3]); }

  private add(type: string, color: number, o: Partial<Piece> & { px: number }): Piece | null {
    const ids = TYPES[type]; if (!ids?.length) return null;
    const def = this.pick(ids);
    const p: Piece = {
      def, color, x: 0, y: 0, vx: 0, vy: 0, z: 0, vz: 0, zDrag: 5, zGrav: 0, rot: 0, vr: 0, k: this.kFor(def, o.px), flip: this.rand() < 0.5,
      phase: 'fly', t: 0, hold: 0, slideG: 900, gy: 1, grow: 0.35, growT: 0.11, squash: 0, sqT: 9, sag: 0, align: false, seq: this.seq++, hh: 0, r0: 0, core: false, slid: 0, emit: 0, sheds: 0, ...o,
    } as Piece;
    const d = defs[def].r; p.r0 = (Math.max(d[2], d[3]) * p.k) / 2; p.hh = p.r0 * (1 + GOO.PERSP) + 10 + (p.core ? p.r0 : 0);
    this.keepIn(p); this.pieces.push(p); return p;
  }

  /** Keep a piece (drawn size, burst overshoot and its shadow offset included) inside the chalkboard's left / right / top edges; a flying piece that reaches a side loses its sideways speed. */
  keepIn(p: Piece) {
    const B = GOO.BOARD, z = Math.max(0, p.z), half = p.r0 * (1 + GOO.PERSP * z) * (p.t < 0.3 ? 1.1 : 1), sdx = GOO.SH.dx + GOO.SH.liftDx * z;
    const lo = B.x0 + half, hi = B.x1 - half - sdx;
    if (lo > hi) p.x = (lo + hi) / 2;
    else if (p.x < lo) { p.x = lo; if (p.vx < 0) p.vx *= -0.2; }
    else if (p.x > hi) { p.x = hi; if (p.vx > 0) p.vx *= -0.2; }
    if (p.y - half < B.y0) { p.y = B.y0 + half; if (p.vy < 0) p.vy = 0; }
  }

  /** Spawn one pop's pieces. `colors` = the colours a rainbow bubble may scatter (each piece one of them). */
  spawn(pop: GooPop, rainbow = -1, colors: number[] = []) {
    const D = GOO.D * pop.scale, live = this.pieces.length;
    this.recent = this.recent.filter((t) => this.now - t < 0.6); this.recent.push(this.now);
    const big = Math.max(this.recent.length, pop.crowd ?? 0) > GOO.BIG, B = GOO.BOARD;
    const budget = Math.max(0, Math.min(1, 1 - (live - 40) / (GOO.SOFT - 40))) * (live < GOO.MAX ? 1 : 0); // crowded (a big clear): fewer flying pieces and quicker slides; the core and one drip always
    const col = () => (pop.color === rainbow && colors.length ? this.pick(colors) : pop.color);
    const role = pop.role, ring = role === 'ring', glitter = role === 'glitter';
    // ---- the core: lands where the ball was, sticks, sags, slides off the bottom
    const coreType = ring ? this.wpick([['crown', 1], ['splat', 1]]) : glitter ? this.wpick([['splat', 2], ['crown', 1]]) : TYPES[role] ? role : this.wpick([['splat', 2], ['sag', 1.2], ['crown', 0.7]]);
    const coreW = D * (ring ? this.r(2.0, 2.3) : coreType === 'crown' ? this.r(1.6, 1.95) : this.r(1.4, 1.8));
    const upright = coreType !== 'splat'; // crowns and sags have an up: only a small tilt
    // big clear: about one pop in five keeps a sticking splat (rings always); the others break up into falling chunks at once
    const stick = !big || ring || this.rand() < 0.2;
    if (!stick) {
      const n = 3 + Math.floor(this.rand() * 2);
      for (let i = 0; i < n; i++) this.add(this.wpick([['blob', 2], ['chunk', 1.5], ['drop', 1], ['smear', 0.6]]), col(), {
        px: D * this.r(0.45, 0.75), x: pop.x + this.r(-0.35, 0.35) * D, y: pop.y + this.r(-0.3, 0.3) * D, vx: this.r(-160, 160), vy: this.r(-260, 40), vz: this.r(1.5, 3.5), zDrag: 6,
        rot: this.r(-Math.PI, Math.PI), vr: this.r(-2.5, 2.5), grow: 0.4, growT: 0.08,
      });
    }
    if (stick) this.add( // pops out toward the viewer a little (z), then smacks back onto the board (gravity in z) about 0.3 s later
     coreType, col(), {
      px: coreW, x: pop.x + this.r(-3, 3), y: pop.y + this.r(-2, 4), z: ring ? 0.6 : 0.45, vz: ring ? 0.6 : 0.5, zDrag: 0, zGrav: ring ? 9 : 12, gy: 0,
      rot: (pop.rot ?? 0) + (upright ? this.r(-0.12, 0.12) : this.r(-Math.PI, Math.PI)), vr: this.r(-0.4, 0.4), grow: 0.3, growT: 0.1,
      hold: big ? this.r(0.1, 0.3) : (this.r(0.35, 0.85) + (ring ? 0.25 : 0)) * (0.45 + 0.55 * budget), slideG: big ? this.r(1600, 2400) : this.r(650, 1300), flip: pop.flip ?? this.rand() < 0.5,
      core: true, emit: this.r(0.08, 0.16), sheds: big ? 2 : 3 + Math.floor(this.rand() * 3),
    });
      // a second, smaller splat under / beside the core now and then: never the same silhouette twice
    if (stick && !big && this.rand() < (ring ? 0.9 : 0.4) * budget) this.add(this.wpick([['smear', 1], ['splat', 1], ['sag', 0.6]]), col(), {
      px: D * this.r(0.8, 1.15), x: pop.x + this.r(-0.45, 0.45) * D, y: pop.y + this.r(-0.2, 0.45) * D, z: 0.3, zDrag: 0, zGrav: 12, vz: 0.4, gy: 0,
      rot: this.r(-Math.PI, Math.PI), vr: 0, grow: 0.2, growT: 0.12, hold: this.r(0.2, 0.6), slideG: this.r(500, 1100),
    });
    // ---- drips that grow out of the splat's lower rim and slide down the board
    const nDrip = !stick ? 0 : big ? 1 : Math.max(1, Math.round((ring ? this.r(2, 4) : this.r(1, 3)) * Math.max(0.4, budget)));
    for (let i = 0; i < nDrip; i++) {
      const tp = 'drop'; // (long 'trail' drips were tried: they read as bones once they leave the splat)
      this.add(tp, col(), {
        px: D * this.r(0.34, 0.56), x: pop.x + this.r(-0.5, 0.5) * D, y: pop.y + this.r(0.25, 0.5) * D,
        z: 0, rot: this.r(-0.12, 0.12), grow: 0, growT: this.r(0.18, 0.32), phase: 'stick', hold: big ? this.r(0.08, 0.2) : this.r(0.12, 0.55), slideG: big ? this.r(1500, 2300) : this.r(500, 1400),
      });
    }
    // ---- flying pieces: burst toward the viewer and outward, then fall off the bottom
    const nFly = Math.round((ring ? this.r(11, 14) : glitter ? this.r(10, 13) : this.r(6, 9)) * budget);
    const a0 = this.r(0, Math.PI * 2);
    for (let i = 0; i < nFly; i++) {
      const tp = glitter ? this.wpick([['bead', 3], ['dust', 2], ['blob', 1.2], ['drop', 1], ['tendril', 0.8], ['chunk', 0.6]])
        : this.wpick([['blob', 2.4], ['bead', 1.6], ['chunk', 1.3], ['drop', 1.4], ['tendril', 1], ['strand', 0.5], ['dust', 0.4]]);
      const size = { blob: [0.38, 0.66], bead: [0.18, 0.3], chunk: [0.4, 0.62], drop: [0.36, 0.55], tendril: [0.55, 0.8], strand: [0.65, 1.0], dust: [0.08, 0.12] }[tp] ?? [0.3, 0.4];
      // directions: an even-ish spread around the ball (jittered), biased upward so the arc reads
      const ang = ring ? a0 + (i / nFly) * Math.PI * 2 + this.r(-0.2, 0.2) : a0 + (i / nFly) * Math.PI * 2 + this.r(-0.6, 0.6);
      const sp = this.r(260, 620) * (ring ? 1.3 : glitter ? 1.15 : 1) * Math.sqrt(pop.scale);
      // stay over the board: no more sideways drift than the room to that side (drag ~0.8/s: about 0.9 s of travel), no higher than the board's top edge
      const x0 = pop.x + Math.cos(ang) * D * 0.2, y0 = pop.y + Math.sin(ang) * D * 0.2, room = Math.cos(ang) < 0 ? x0 - B.x0 - D * 0.6 : B.x1 - x0 - D * 0.6 - 60;
      const vx = Math.sign(Math.cos(ang)) * Math.min(Math.abs(Math.cos(ang) * sp), Math.max(0, room) / 0.9);
      const vyMin = -Math.sqrt(2 * GOO.G * Math.max(0, y0 - B.y0 - D * 0.6));
      const back = this.rand() < (tp === 'dust' || tp === 'bead' ? 0.15 : 0.3) * (big ? 0.3 : 1); // some come back onto the board, stick and slide; the rest stay out in front
      const zMax = back ? this.r(0.25, 0.5) : this.r(0.45, 1.0) * (ring || glitter ? 1.15 : 1);
      this.add(tp, col(), {
        px: D * this.r(size[0], size[1]), x: x0, y: y0,
        vx, vy: Math.max(vyMin, Math.sin(ang) * sp * 0.85 - this.r(220, 480)), vz: zMax * 6, zDrag: 6, zGrav: back ? this.r(3, 5) : 0,
        rot: this.r(-Math.PI, Math.PI), vr: this.r(-3, 3) * (tp === 'drop' ? 0 : 1), align: tp === 'drop', grow: this.r(0.15, 0.4), growT: this.r(0.06, 0.12),
        hold: this.r(0.05, 0.3), slideG: big ? this.r(1500, 2300) : this.r(700, 1500),
      });
    }
  }

  /** Advance every piece by dt seconds (sub-stepped for big steps); removes pieces that have left the screen. */
  step(dt: number) {
    let left = Math.max(0, dt);
    this.now += Math.max(0, dt);
    while (left > 1e-6) { const h = Math.min(left, 1 / 60); this.sub(h); left -= h; }
    this.pieces = this.pieces.filter((p) => p.y - p.hh < GOO.BOTTOM && p.x > -300 && p.x < 2220);
  }

  private sub(h: number) {
    const shed: Piece[] = [];
    for (const p of this.pieces) {
      p.t += h; p.sqT += h;
      if (p.phase === 'fly') {
        p.vz -= p.zGrav * h; p.vz *= Math.exp(-p.zDrag * h); p.z += p.vz * h;
        p.vy += GOO.G * p.gy * h; p.vx *= Math.exp(-0.8 * h);
        p.x += p.vx * h; p.y += p.vy * h; p.rot += p.vr * h;
        if (p.zGrav > 0 && p.z <= 0 && p.t > 0.05) { // lands on the board: squash, stick, then slide
          p.z = 0; p.vz = 0; p.phase = 'stick'; p.squash = Math.min(0.3, 0.12 + Math.hypot(p.vx, p.vy) / 4000); p.sqT = 0;
          p.vx *= 0.1; p.vy = Math.min(p.vy, 60) * 0.2; p.vr = 0;
        }
      } else if (p.phase === 'stick') {
        p.hold -= h; p.sag = Math.min(1, p.sag + h * 1.6); p.y += (10 + 22 * p.sag) * h; p.x += p.vx * h; p.vx *= Math.exp(-8 * h);
        if (p.hold <= 0) p.phase = 'slide';
      } else { // slide: down the board, faster and faster, a little wobble sideways
        p.vy += p.slideG * h; p.y += p.vy * h; p.slid += p.vy * h; p.x += Math.sin(p.t * 3 + p.seq) * 6 * h; p.vr *= Math.exp(-6 * h); p.rot += p.vr * h;
        if (p.core && p.sheds > 0 && (p.emit -= h) <= 0 && p.y < GOO.BOARD.y1) { p.emit = lerp(0.12, 0.22, this.rand()); p.sheds--; shed.push(p); } // a sliding splat sheds drops behind it: it stretches into drips
      }
      this.keepIn(p);
    }
    for (const p of shed) this.add('drop', p.color, {
      px: p.r0 * 2 * lerp(0.2, 0.32, this.rand()), x: p.x + lerp(-0.6, 0.6, this.rand()) * p.r0, y: p.y + p.r0 * 0.3, phase: 'slide', vy: p.vy * lerp(0.4, 0.7, this.rand()),
      slideG: Math.max(900, p.slideG * lerp(0.7, 0.9, this.rand())), rot: lerp(-0.1, 0.1, this.rand()), grow: 0.3, growT: 0.1,
    });
  }

  get count() { return this.pieces.length; }
  clear() { this.pieces = []; }
}

/** Drawn-size multiplier from the scale-in (burst toward the viewer): `grow` -> overshoot 1.1 at growT -> 1 at 2.2 growT. */
export function growOf(p: Piece) {
  const u = p.t / p.growT;
  if (u >= 2.2) return 1;
  if (u < 1) { const e = 1 - (1 - u) * (1 - u); return lerp(p.grow, 1.1, e); }
  const v = (u - 1) / 1.2; return lerp(1.1, 1, v * v * (3 - 2 * v));
}
/** The 2x2 local -> screen matrix of a piece (rotation, flip, perspective, squash and stretch), without translation. */
export function pieceMatrix(p: Piece, shadow = false): [number, number, number, number] {
  const s = p.k * growOf(p) * (shadow ? 1 + GOO.SH.grow * p.z : 1 + GOO.PERSP * p.z);
  let sx = 1, sy = 1;
  // landing squash (decays like a damped spring)
  if (p.sqT < 0.35) { const w = p.squash * Math.exp(-p.sqT * 9) * Math.cos(p.sqT * 22); sx *= 1 + w; sy *= 1 - w; }
  if (p.phase !== 'fly') { // sag and slide stretch down; a sliding core splat keeps stretching into a long drip (never past 1.15x its baked size)
    let st = Math.min(0.32, (p.phase === 'slide' ? p.vy / 2500 : 0) + p.sag * 0.08);
    if (p.core) st = Math.min(st + Math.min(0.6, p.slid / 320), 1.15 / Math.max(1e-6, s) - 1);
    st = Math.max(0, st); sy *= 1 + st; sx /= Math.sqrt(1 + st * 0.6);
  }
  let rot = p.rot;
  if (p.align) rot = Math.atan2(p.vy, p.vx) - Math.PI / 2; // drops point their round end along the motion (tail up when falling)
  const c = Math.cos(rot), n = Math.sin(rot), f = p.flip ? -1 : 1;
  // M = Stretch(sx, sy in screen axes) * R(rot) * Flip * s
  let a = c * f * s, b = n * f * s, cc = -n * s, d = c * s;
  if (p.phase === 'fly' && !shadow) { // stretch along the velocity a little when fast
    const sp = Math.hypot(p.vx, p.vy), e = Math.min(0.28, sp / 3500);
    if (e > 0.02) {
      const ux = p.vx / sp, uy = p.vy / sp, A = 1 + e, B = 1 / (1 + e);
      // S = A u u^T + B v v^T, v = perpendicular
      const s11 = A * ux * ux + B * uy * uy, s12 = (A - B) * ux * uy, s22 = A * uy * uy + B * ux * ux;
      [a, b, cc, d] = [s11 * a + s12 * b, s12 * a + s22 * b, s11 * cc + s12 * d, s12 * cc + s22 * d];
    }
  }
  return [a * sx, b * sy, cc * sx, d * sy];
}

/** Shadow placement: offset (screen px) and alphas of the contact / air shadow sprites. */
export function shadowOf(p: Piece) {
  const S = GOO.SH, z = Math.max(0, p.z), wc = Math.max(0, 1 - z * 4);
  const al = S.alpha + (S.airAlpha - S.alpha) * Math.min(1, z);
  return { dx: S.dx + S.liftDx * z, dy: S.dy + S.liftDy * z, contact: al * wc, air: al * (1 - wc) };
}

/**
 * Draw every piece, sorted by height (lowest first, then by age). Raised pieces' shadows go first, onto the board and balls only; pieces on the board
 * draw their contact shadow just before themselves. `atlas(color)` returns that colour's piece atlas (or undefined while it loads: the piece is skipped). The canvas's current transform
 * (screen shake) is kept.
 */
export function drawGooPieces(ctx: CanvasRenderingContext2D, sim: GooSim, atlas: (color: number) => CanvasImageSource | undefined, shadow: CanvasImageSource | undefined) {
  if (!sim.pieces.length || !defs.length) return;
  const base = ctx.getTransform(), list = sim.pieces.slice().sort((p, q) => p.z - q.z || p.seq - q.seq);
  const ga = ctx.globalAlpha, RAISED = 0.12;
  const shadowOfPiece = (p: Piece) => {
    const d = defs[p.def], s = shadowOf(p), [a, b, c, e] = pieceMatrix(p, true);
    const X = p.x + s.dx, Y = p.y + s.dy, fade = Math.max(0, Math.min(1, (GOO.BOARD.y1 - Y) / 70)); // never on the bottom plank: fades out as it nears the board's bottom edge
    if (fade <= 0) return;
    ctx.setTransform(base.a * a + base.c * b, base.b * a + base.d * b, base.a * c + base.c * e, base.b * c + base.d * e, base.a * X + base.c * Y + base.e, base.b * X + base.d * Y + base.f);
    if (s.contact > 0.01) { const [sx, sy, sw, sh] = d.sc; ctx.globalAlpha = ga * s.contact * fade; ctx.drawImage(shadow!, sx, sy, sw, sh, (-sw / 2) * shUp, (-sh / 2) * shUp, sw * shUp, sh * shUp); }
    if (s.air > 0.01) { const [sx, sy, sw, sh] = d.sa; ctx.globalAlpha = ga * s.air * fade; ctx.drawImage(shadow!, sx, sy, sw, sh, (-sw / 2) * shUp, (-sh / 2) * shUp, sw * shUp, sh * shUp); }
    ctx.globalAlpha = ga;
  };
  // 1) shadows of pieces up in the air: on the board and the balls only, under all the goo (so they never read as holes in a stuck splat)
  if (shadow) for (const p of list) if (p.z > RAISED && atlas(p.color)) shadowOfPiece(p);
  // 2) pieces, lowest first; a piece on (or near) the board draws its tight contact shadow just before itself, so it shades the goo beside / under it
  for (const p of list) {
    const im = atlas(p.color); if (!im) continue;
    const [ax, ay, w, h] = defs[p.def].r;
    if (shadow && p.z <= RAISED) shadowOfPiece(p);
    const [a, b, c, e] = pieceMatrix(p);
    ctx.setTransform(base.a * a + base.c * b, base.b * a + base.d * b, base.a * c + base.c * e, base.b * c + base.d * e, base.a * p.x + base.c * p.y + base.e, base.b * p.x + base.d * p.y + base.f);
    ctx.drawImage(im, ax, ay, w, h, -w / 2, -h / 2, w, h);
  }
  ctx.setTransform(base);
}
