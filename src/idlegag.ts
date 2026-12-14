// Build 0.9g idle gag "the runaway ball": after IDLE_AFTER seconds with no input the next ball on the ground sprouts eyes and legs and tiptoes off,
// Fizz grabs it and plonks it back, Pop facepalms and laughs. One filmed take (concepts/level01-neighborhood/idle-runaway-ball-v1.mp4) cut into two hard-edged
// layers over the ground strip, Pop's and Fizz+ball's (tools/idlegag.py -> assets/patches/idlegag.json). While a layer plays its live sprites are hidden;
// the ball is filmed white and drawn in the real next ball's colour from a per-colour tile (gradient-mapped bake). Any input cuts straight back to the live
// sprites. The game is never paused: the row clock keeps running (the gag only starts when the clock has room for the whole take).

/** Seconds without input before the gag may start. */
export const IDLE_AFTER = 25;
/** At most one gag every this many seconds (counted from the last start). */
export const GAG_GAP = 180;
/** Seconds the gag may wait for Pop and Fizz to reach their rest pose together (clip boundary) before giving up for now. */
export const ARM_MAX = 20;
/** Pop's clip is sped up / slowed down within this range while armed so his loop ends on the same frame as Fizz's. */
export const RATE_RANGE: [number, number] = [0.8, 1.25];

/** One cut-out layer: atlas cell k (fw x fh, stored size) is take frame `first + k`, drawn at x, y, w x h on the stage. While the take is inside
 *  [first, last] the layer's live sprites are hidden; outside it they are drawn live (held on their rest pose). */
export interface GagLayer { file: string; x: number; y: number; w: number; h: number; first: number; last: number; cols: number; fw: number; fh: number }
export interface GagMeta {
  fps: number; frames: number;
  /** 'pop': Pop (left of the cannon). 'right': Fizz and the next ball. Disjoint footprints. */
  layers: { pop: GagLayer; right: GagLayer };
  /** The ball tile, per colour (`idlegag_ball_<colour>.webp`), for take frames [first, last]: cell k = frame first + k, drawn at `at[k]` (top-left, stage px).
   *  The right layer carries the filmed white ball; the tile repaints it in the next ball's colour. */
  ball: { first: number; last: number; cols: number; fw: number; fh: number; at: [number, number][]; colours: string[] };
  /** Scene patch zones whose footprints overlap the gag: it never starts or keeps playing while one of them plays. */
  conflicts?: string[];
}

/** What the game looks like this frame (render.ts fills it from Game / Menu). */
export interface GagWorld {
  play: boolean; // state === 'play' and no menu / tutorial / pause screen
  sinceInput: number;
  danger: boolean;
  lock: boolean; // a power-up show
  delivering: boolean; // Fizz is delivering, or the next ball has not landed / settled
  frenzy: boolean; // Frenzy or WILD
  special: boolean; // the next ball is a chameleon / rainbow / clear (item) ball
  busy: boolean; // a shot in flight, pops, fallers or scheduled effects
  rowRoom: number; // seconds until the next row arrives (Infinity when no row is coming); a row owed counts as 0
  sincePress: number;
  blocked: boolean; // a scene patch that overlaps the gag strip is playing
}

/** May the gag (keep) play in this world? `need` = seconds of row clock the rest of the take needs. */
export function allowed(w: GagWorld, need: number) {
  return w.play && !w.danger && !w.lock && !w.delivering && !w.frenzy && !w.special && !w.busy && !w.blocked && w.rowRoom > need;
}

/** Pop's clip rate while armed: his loop (time `popLeft` to its end, then whole idle loops of `popLoop` s) ends when Fizz's clip does (`fizzLeft`, then loops of `fizzLoop`).
 *  Returns the rate and the seconds until both are at rest, or null if no rate inside RATE_RANGE lines them up within ARM_MAX. */
export function syncRate(popLeft: number, popLoop: number, fizzLeft: number, fizzLoop: number): { rate: number; at: number } | null {
  if (popLeft < 1e-3 && fizzLeft < 1e-3) return { rate: 1, at: 0 };
  let best: { rate: number; at: number } | null = null;
  for (let j = 0; j < 4; j++) {
    const T = fizzLeft + j * fizzLoop; if (T > ARM_MAX) break; if (T < 0.05) continue;
    for (let k = 0; k < 8; k++) {
      const r = (popLeft + k * popLoop) / T;
      if (r >= RATE_RANGE[0] && r <= RATE_RANGE[1] && (!best || Math.abs(Math.log(r)) < Math.abs(Math.log(best.rate)) - 0.05 || (T < best.at && Math.abs(Math.log(r)) < 0.15))) best = { rate: r, at: T };
    }
    if (best) return best;
  }
  return best;
}

export type GagPhase = 'idle' | 'armed' | 'play';

export class IdleGag {
  phase: GagPhase = 'idle';
  t = 0; // seconds into the take (play) or waiting (armed)
  clock = 0;
  lastStart = -Infinity;
  /** Set for one update when the gag stops (ended or cut): render puts Pop and Fizz back on idle frame 0. */
  stopped = false;
  /** Set for the one update on which the gag armed. */
  justArmed = false;
  cuts = 0; plays = 0;
  private prevInput = 0; private prevPress = 9; private holdUntil = 0;
  constructor(public meta: GagMeta | null) {}
  get dur() { return this.meta ? this.meta.frames / this.meta.fps : 0; }
  /** The take frame showing now, or -1. */
  get frame() { return this.phase === 'play' && this.meta ? Math.min(this.meta.frames - 1, Math.floor(this.t * this.meta.fps + 1e-6)) : -1; }
  /** Is this layer's live sprite (pop: Pop; right: Fizz and the next ball) replaced by the take right now? */
  hides(layer: 'pop' | 'right' | 'ball') { const f = this.frame, L = this.meta && (layer === 'ball' ? this.meta.ball : this.meta.layers[layer]); return f >= 0 && !!L && f >= L.first && f <= L.last; }
  update(dt: number, w: GagWorld) {
    this.clock += dt; this.stopped = false; this.justArmed = false;
    const input = w.sinceInput < this.prevInput - 1e-9, pushed = w.sincePress < this.prevPress - 1e-9;
    this.prevInput = w.sinceInput; this.prevPress = w.sincePress;
    if (!this.meta) return;
    if (this.phase === 'play') {
      if (input || pushed || !allowed(w, 0)) { this.cut(); return; }
      this.t += dt;
      if (this.t * this.meta.fps + 1e-6 >= this.meta.frames) { this.phase = 'idle'; this.t = 0; this.stopped = true; }
      return;
    }
    if (this.phase === 'armed') {
      this.t += dt;
      if (input || pushed || !allowed(w, this.dur + 0.5) || this.t > ARM_MAX) { if (this.t > ARM_MAX) this.holdUntil = this.clock + 10; this.phase = 'idle'; this.t = 0; this.stopped = true; }
      return;
    }
    if (w.sinceInput >= IDLE_AFTER && this.clock - this.lastStart >= GAG_GAP && this.clock >= this.holdUntil && allowed(w, this.dur + 1)) { this.phase = 'armed'; this.t = 0; this.justArmed = true; }
  }
  /** Pop and Fizz are both on their rest pose: roll. */
  start() { if (this.phase !== 'armed') return; this.phase = 'play'; this.t = 0; this.lastStart = this.clock; this.plays++; }
  /** Any input: straight back to the live sprites (the take counts as played). */
  cut() { if (this.phase === 'idle') return; this.phase = 'idle'; this.t = 0; this.stopped = true; this.cuts++; }

  /** Draw the take's layers that are on now and, over the right layer, the ball tile in `colour` (a COLOR_NAMES name; white: the filmed ball as is). */
  draw(ctx: CanvasRenderingContext2D, images: Record<string, CanvasImageSource>, colour: string) {
    const f = this.frame, m = this.meta; if (f < 0 || !m) return;
    for (const name of ['pop', 'right'] as const) {
      const L = m.layers[name], im = images[name]; if (!im || f < L.first || f > L.last) continue;
      const k = f - L.first; ctx.drawImage(im, (k % L.cols) * L.fw, Math.floor(k / L.cols) * L.fh, L.fw, L.fh, L.x, L.y, L.w, L.h);
    }
    const b = m.ball, tile = images[`ball_${colour}`];
    if (colour === 'white' || !tile || f < b.first || f > b.last) return;
    const k = f - b.first; ctx.drawImage(tile, (k % b.cols) * b.fw, Math.floor(k / b.cols) * b.fh, b.fw, b.fh, b.at[k][0], b.at[k][1], b.fw, b.fh);
  }
}
