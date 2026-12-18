// The filmed performances of levels 2-15 (tools/worldanim.py -> assets/worlds/<id>.json + atlases in assets/pack). Each act starts and ends on the
// level's still picture and paints its own spot (no two acts overlap), so any of them can play at any time. One starts every few seconds at
// random, never the same twice in a row; big moments in play set off one or all of them. (The Neighborhood has its own, older system: patches.ts.)
import type { Perf as Base } from './patches';
/** `on`: the act never plays at random, only when one of these cues comes (the BBQ grill bursts open on big moments). Acts with the same `group` take
 *  turns in one spot: only one of them at a time, never the same take twice in a row. */
export type Perf = Base & { on?: string[]; group?: string };

export const EVERY: [number, number] = [2.5, 6]; // seconds between random starts
/** Cue (game.ts) -> how many acts it sets off. */
export const WORLD_CUES: Record<string, number> = { missStreak2: 1, mult3: 1, pop5: 1, push: 1, dangerOn: 2, frenzyOn: 99, stageClear: 99 };

export class WorldAnim {
  playing = new Map<string, number>(); // act -> seconds in
  last = '';
  private next: number;
  constructor(public acts: Record<string, Perf>, private rand: () => number = Math.random) { this.next = 1 + this.rand() * 2; }
  /** Start up to n acts that are not already playing (the one that played last only when nothing else is free). */
  private lastIn = new Map<string, string>();
  trigger(n = 1) {
    for (; n > 0; n--) {
      const free = Object.keys(this.acts).filter((a) => !this.playing.has(a) && !this.acts[a].on), fresh = free.filter((a) => a !== this.last), pool = fresh.length ? fresh : Object.keys(this.acts).filter((a) => !this.acts[a].on).length > 1 && n === 1 ? [] : free;
      if (!pool.length) return;
      const a = pool[Math.floor(this.rand() * pool.length)]; this.playing.set(a, 0); this.last = a;
    }
  }
  cue(name: string) {
    const groups = new Map<string, string[]>();
    for (const [a, p] of Object.entries(this.acts)) if (p.on?.includes(name)) { const g = p.group ?? a; groups.set(g, [...(groups.get(g) ?? []), a]); }
    for (const [g, takes] of groups) {
      if (Object.keys(this.acts).some((a) => (this.acts[a].group ?? a) === g && this.playing.has(a))) continue;
      const fresh = takes.filter((a) => a !== this.lastIn.get(g)), pool = fresh.length ? fresh : takes, a = pool[Math.floor(this.rand() * pool.length)];
      this.playing.set(a, 0); this.lastIn.set(g, a);
    }
    const n = WORLD_CUES[name]; if (n) this.trigger(n);
  }
  update(dt: number) {
    for (const [a, t] of this.playing) { const p = this.acts[a]; if ((t + dt) * p.fps >= p.frames) this.playing.delete(a); else this.playing.set(a, t + dt); }
    this.next -= dt;
    if (this.next <= 0) { this.trigger(); this.next = EVERY[0] + this.rand() * (EVERY[1] - EVERY[0]); }
  }
  /** Always in the file's order, so where two acts reach into each other the nearer one (written last) stays in front. */
  draw(frame: (file: string, f: number, x: number, y: number) => void) {
    for (const a of Object.keys(this.acts)) { const t = this.playing.get(a), p = this.acts[a]; if (t !== undefined) frame(p.file, Math.min(p.frames - 1, Math.floor(t * p.fps)), p.x, p.y); }
  }
}
