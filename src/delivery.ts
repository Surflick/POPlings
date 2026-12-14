// Build 0.9d: Fizz delivers every next ball by barfing, hiccuping or pooping it out. Pure rules and motion, no drawing (render.ts reads this, game.ts drives it).
// Clip data (frame count, release frame, mouth / rear point) comes from assets/clips/fizzdeliv.json (tools/clips.py); the defaults below are the same numbers.
// Build 0.9g: barf / barf2 (he gets sick, then throws the ball up) and poop / poop2 (he lays it like an egg) are re-filmed with a white clay ball that is
// visible in the clip up to the release frame (tinted to the ball colour by render.ts from a tint layer) and erased from the clip after it (the game ball takes over).

export type DKind = 'barf' | 'barf2' | 'hiccup' | 'poop' | 'poop2' | 'bigbarf';
export const DKINDS: DKind[] = ['barf', 'barf2', 'hiccup', 'poop', 'poop2', 'bigbarf'];
/** Chance of each performance (outside Frenzy). 0.9g: vomit 45% (sick 30, violently sick 15), egg 37% (from behind 25, three-quarter 12), hiccup 13, big barf 5. */
export const D_WEIGHTS: Record<DKind, number> = { barf: 0.3, barf2: 0.15, hiccup: 0.13, poop: 0.25, poop2: 0.12, bigbarf: 0.05 };
export const SPEED_PRE = 1.6, SPEED_POST = 2, SPEED_FAST = 3.5; // clip speed up to the release frame (unless the clip has its own `pre`), after it, and after an early jump
export const CHEER_WAIT = 0.3; // a delivery waits at most this long for a cheer clip that is playing

/** `pre`: the clip's own speed up to the release frame (0.9g clips play slower so the sick / straining beat reads). `ballR`: radius (clip px) of the filmed ball at the release
 * frame, where the game ball takes over at that size. `tint`: the tint layer (fizzdeliv_<kind>_tint.webp): clip frames first..first+frames-1, tiles w x h at (x, y) in the clip frame. */
export interface DTint { first: number; frames: number; cols: number; x: number; y: number; w: number; h: number }
export interface DClip { frames: number; fps: number; release: number; mouth: { x: number; y: number }; foot: { x: number; y: number }; pre?: number; ballR?: number; tint?: DTint }
/** Clip frame numbers count from the clip's own first frame (fizzdeliv.json; 0.9g: barf, barf2, poop, poop2 re-filmed, see BUILD-LOG 0.9g). `mouth` is in clip pixels (atlas scale): x right, y down; for poop it is the rear. */
export const DCLIPS: Record<DKind, DClip> = {
  barf: { frames: 115, fps: 24, release: 43, mouth: { x: 95.2, y: 158.9 }, foot: { x: 180.95, y: 260.4 }, pre: 1.25, ballR: 28.7 },
  barf2: { frames: 105, fps: 24, release: 64, mouth: { x: 140, y: 172.9 }, foot: { x: 243.25, y: 275.8 }, pre: 1.5, ballR: 29.4 },
  hiccup: { frames: 109, fps: 24, release: 61, mouth: { x: 60, y: 100 }, foot: { x: 160.65, y: 289.8 } },
  poop: { frames: 121, fps: 24, release: 57, mouth: { x: 158.2, y: 222.6 }, foot: { x: 159.25, y: 288.4 }, pre: 1.35, ballR: 29.1 },
  poop2: { frames: 110, fps: 24, release: 50, mouth: { x: 208.6, y: 234.5 }, foot: { x: 136.85, y: 305.2 }, pre: 1.35, ballR: 30.2 },
  bigbarf: { frames: 102, fps: 24, release: 56, mouth: { x: 45, y: 175 }, foot: { x: 220.85, y: 310.8 } },
};
/** Replace the defaults with what assets/clips/fizzdeliv.json says (frames, fps, foot, and the release / mouth recorded in it). */
export function setDeliveryClips(clips: Record<string, Partial<DClip>>) {
  for (const k of DKINDS) { const c = clips[k]; if (c) DCLIPS[k] = { ...DCLIPS[k], ...c, mouth: c.mouth ?? DCLIPS[k].mouth, foot: c.foot ?? DCLIPS[k].foot }; }
}
/** Sounds per performance (audio v2). With `release`: `name` is a build-up that starts with the clip and is cut at the release (or an early jump), `release` plays exactly as the
 * ball comes out, `after` follows RELIEF_DELAY later (not after an early jump). With `peak` instead: one file whose climax (that second inside it) meets the release frame. */
export interface DSound { name: string; peak?: number; release?: string; after?: string }
const SICK: DSound = { name: 'fizz_retch', release: 'fizz_vomit' }, EGG: DSound = { name: 'fizz_strain', release: 'fizz_plop', after: 'fizz_relief' };
export const D_SOUND: Record<DKind, DSound> = { barf: SICK, barf2: SICK, hiccup: { name: 'fizz_hiccup', peak: 1.2 }, poop: EGG, poop2: EGG, bigbarf: SICK };
/** The build-up sounds (cut by the 'stop_buildup' request). */
export const BUILDUPS = ['fizz_retch', 'fizz_strain'];
export const RELIEF_DELAY = 0.6;
/** Game seconds from the clip's start to its release frame at the normal speed. */
export const releaseSecs = (k: DKind) => DCLIPS[k].release / DCLIPS[k].fps / (DCLIPS[k].pre ?? SPEED_PRE);

/**
 * Which performance comes next. `r` is a uniform [0,1) number, `history` the kinds already done (newest last). Frenzy is always the big barf. Otherwise the weights in D_WEIGHTS,
 * except that a kind that already happened twice in a row is left out (never the same one 3 times in a row).
 */
export function chooseKind(r: number, history: DKind[], frenzy: boolean): DKind {
  if (frenzy) return 'bigbarf';
  const n = history.length, banned = n >= 2 && history[n - 1] === history[n - 2] ? history[n - 1] : null;
  const pool = DKINDS.filter((k) => k !== banned), total = pool.reduce((s, k) => s + D_WEIGHTS[k], 0);
  let x = Math.min(0.999999, Math.max(0, r)) * total;
  for (const k of pool) { x -= D_WEIGHTS[k]; if (x < 0) return k; }
  return pool[pool.length - 1];
}

export interface DEvents { start?: boolean; release?: boolean; end?: boolean }
/** One performance of Fizz's clip. `frame` is the clip frame (fractional); the release frame spawns the ball. */
export class Delivery {
  started = false; released = false; done = false; fast = false;
  wait = 0; hold = false; // hold: a cheer clip is still playing (render sets it); the start waits for it, but no longer than CHEER_WAIT
  frame = 0;
  constructor(public kind: DKind) {}
  get clip() { return DCLIPS[this.kind]; }
  speed() { return this.fast ? SPEED_FAST : this.released ? SPEED_POST : this.clip.pre ?? SPEED_PRE; }
  step(dt: number): DEvents {
    const ev: DEvents = {};
    if (this.done) return ev;
    if (!this.started) {
      this.wait += dt;
      if (!this.hold || this.wait >= CHEER_WAIT) { this.started = true; ev.start = true; }
      return ev;
    }
    const c = this.clip;
    this.frame += dt * c.fps * this.speed();
    if (!this.released && this.frame >= c.release) { this.frame = c.release; this.released = true; ev.release = true; }
    if (this.frame >= c.frames - 1) { this.frame = c.frames - 1; this.done = true; ev.end = true; }
    return ev;
  }
  /** The player fired or swapped: jump to the release frame now (the ball is out at once) and finish the clip fast. */
  jump(): DEvents {
    const ev: DEvents = {};
    if (this.done) return ev;
    if (!this.started) { this.started = true; ev.start = true; }
    this.fast = true;
    if (!this.released) { this.frame = this.clip.release; this.released = true; ev.release = true; }
    return ev;
  }
}

// ---- the ball's flight and landing ----
export interface Pt { x: number; y: number }
/** One leg of a ball's trip: an arc (lift `h` px above the straight line), a fall (accelerating straight down) or a roll (decelerating along the ground, spinning). `land`: touches the ground when the leg ends. */
export interface Leg { kind: 'arc' | 'fall' | 'roll'; to: Pt; T: number; h?: number; land: boolean }
export const GROW_T = 0.12, GROW_FROM = 0.4; // the ball starts at 40% of its ground size and grows to it over 0.12 s
export const SQUASH_T = 0.34;
export interface DBall {
  x: number; y: number; rot: number; t: number; // t: seconds since release
  r: number; // radius on screen (a rolling ball turns by distance / r)
  g0: number; // size it starts at (fraction of r): GROW_FROM, or the filmed ball's size for the 0.9g clips
  legs: Leg[]; leg: number; lt: number; from: Pt; // current leg, time inside it, where it started
  landed: boolean; // finished its last leg: it sits on the ground spot
  squash: number; // seconds since the last touchdown (9 = none); see squashOf
}
/** Legs for a performance, from the mouth / rear point `m` to the ground spot `spot`. */
export function planLegs(kind: DKind, m: Pt, spot: Pt): Leg[] {
  const dist = Math.abs(spot.x - m.x);
  if (kind === 'hiccup') return [{ kind: 'arc', to: spot, T: 0.72, h: 190, land: true }];
  // bigbarf: 0.9e overshoots 16 px past the spot (was 55), so the full-size ball no longer lands on the cart's wheel
  if (kind === 'bigbarf') { const over = { x: spot.x - 16, y: spot.y }; return [{ kind: 'arc', to: over, T: 0.36, h: 40, land: true }, { kind: 'arc', to: spot, T: 0.42, h: 95, land: true }]; }
  // poop / poop2: straight down to the ground under the rear, then a roll to the spot (the rear is right of the spot)
  // barf / barf2 (0.9g): the filmed ball drops out of his mouth onto the road in front of him and rolls on to the spot
  const ground = { x: kind === 'barf' || kind === 'barf2' ? m.x - 0.25 * (m.x - spot.x) : m.x, y: spot.y };
  return [{ kind: 'fall', to: ground, T: Math.max(0.18, Math.sqrt((2 * Math.max(30, ground.y - m.y)) / 2600)), land: true }, { kind: 'roll', to: spot, T: Math.max(0.3, dist / 300), land: true }];
}
export function newBall(m: Pt, legs: Leg[], r = 24, g0 = GROW_FROM): DBall { return { x: m.x, y: m.y, rot: 0, t: 0, r, g0, legs, leg: 0, lt: 0, from: { ...m }, landed: false, squash: 9 }; }
/** Size the delivered ball starts at: the filmed ball's size (0.9g clips with `ballR`; clip px x the characters' draw scale) or GROW_FROM. `r` = its ground radius on screen. */
export const startSize = (k: DKind, charScale: number, r: number) => { const b = DCLIPS[k].ballR; return b ? Math.min(1, (b * 1.12 * charScale) / r) : GROW_FROM; }; // 1.12: covers the erased filmed ball's soft edge
/** The 0.9g clips have their own filmed goo: no extra splat burst at the mouth / rear on the release. */
export const filmedBall = (k: DKind) => !!DCLIPS[k].ballR;
/** Size of the ball while it grows out of the mouth: `from` (0.4, or the filmed ball's size) .. 1 of its ground size over GROW_T (0.25 s when it starts from a filmed ball). */
export const growOf = (t: number, from = GROW_FROM) => from + (1 - from) * Math.min(1, t / (from === GROW_FROM ? GROW_T : 0.25));
/** Squash after a touchdown: wide and low (1.25 x 0.75), springing back with one small overshoot. */
export function squashOf(t: number) {
  if (t >= SQUASH_T) return { sx: 1, sy: 1 };
  const k = Math.exp(-9 * t) * Math.cos(26 * t);
  return { sx: 1 + 0.25 * k, sy: 1 - 0.25 * k };
}
/** Move the ball by dt; returns how many times it touched down during the step (0, or 1; 2 only for a huge dt). */
export function stepBall(b: DBall, dt: number): number {
  if (b.landed) { b.squash += dt; b.t += dt; return 0; }
  b.t += dt; b.squash += dt; let touched = 0, left = dt;
  while (left > 0 && !b.landed) {
    const L = b.legs[b.leg], use = Math.min(left, L.T - b.lt); b.lt += use; left -= use;
    const u = Math.min(1, b.lt / L.T), a = b.from, to = L.to;
    if (L.kind === 'arc') { b.x = a.x + (to.x - a.x) * u; b.y = a.y + (to.y - a.y) * u - 4 * (L.h ?? 0) * u * (1 - u); }
    else if (L.kind === 'fall') { b.x = a.x + (to.x - a.x) * u; b.y = a.y + (to.y - a.y) * u * u; }
    else { const e = 1 - (1 - u) * (1 - u), nx = a.x + (to.x - a.x) * e; b.rot += (nx - b.x) / b.r; b.x = nx; b.y = a.y + (to.y - a.y) * e; } // roll: decelerates, spins by distance / radius
    if (b.lt >= L.T - 1e-9) {
      b.x = to.x; b.y = to.y; b.from = { ...to }; b.lt = 0;
      if (L.land) { touched++; b.squash = 0; }
      if (++b.leg >= b.legs.length) { b.landed = true; b.leg = b.legs.length - 1; }
    }
  }
  return touched;
}
