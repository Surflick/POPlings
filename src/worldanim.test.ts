import { describe, it, expect } from 'vitest';
// @ts-ignore (node types are not installed; tests run in node)
import { existsSync, readFileSync } from 'node:fs';
import { WorldAnim } from './worldanim';
import { WORLDS } from './worlds';

const P = (file: string) => ({ file, x: 0, y: 0, w: 10, h: 10, frames: 100, cols: 10, fw: 10, fh: 10, fps: 24 });
const rnd = () => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
describe('world performances', () => {
  it('keeps the scene alive, every act gets its turn, never the same one twice in a row', () => {
    const a = new WorldAnim({ a: P('a'), b: P('b'), c: P('c') }, rnd()); const starts: string[] = []; let quiet = 0, worst = 0, was = new Set<string>();
    for (let i = 0; i < 60 * 300; i++) { a.update(1 / 60); const now = new Set(a.playing.keys()); for (const k of now) if (!was.has(k)) starts.push(k); was = now; quiet = now.size ? 0 : quiet + 1; worst = Math.max(worst, quiet); }
    expect(new Set(starts).size).toBe(3); expect(starts.some((s, i) => i > 0 && s === starts[i - 1])).toBe(false); expect(worst / 60).toBeLessThan(7);
  });
  it('a big moment sets off every act; frames stay in range', () => {
    const a = new WorldAnim({ a: P('a'), b: P('b') }, rnd()); a.cue('stageClear'); expect(a.playing.size).toBe(2); a.cue('nothing'); a.cue('stageClear'); expect(a.playing.size).toBe(2);
    for (let i = 0; i < 400; i++) { a.update(1 / 60); a.draw((_f, f) => { expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThan(100); }); }
  });
  it('acts with cues play only on those cues, one take of a group at a time, never the same take twice running', () => {
    const g = (f: string) => ({ ...P(f), on: ['pop5', 'stageClear'], group: 'grill' });
    const a = new WorldAnim({ a: P('a'), b: P('b'), g1: g('g1'), g2: g('g2') }, rnd()); const seen: string[] = [];
    for (let i = 0; i < 60 * 120; i++) { a.update(1 / 60); expect(a.playing.has('g1') || a.playing.has('g2')).toBe(false); }
    for (let k = 0; k < 6; k++) {
      a.cue('pop5'); a.cue('pop5'); const on = ['g1', 'g2'].filter((x) => a.playing.has(x)); expect(on).toHaveLength(1); seen.push(on[0]);
      for (let i = 0; i < 300; i++) a.update(1 / 60);
    }
    expect(seen.some((s, i) => i > 0 && s === seen[i - 1])).toBe(false);
    a.cue('stageClear'); expect(a.playing.has('a') && a.playing.has('b')).toBe(true); expect(['g1', 'g2'].filter((x) => a.playing.has(x))).toHaveLength(1);
  });
  it('every world marked as animated has its file, packed atlases, and acts that do not overlap the board', () => {
    const pack = JSON.parse(readFileSync('public/assets/pack/pack.json', 'utf8'));
    for (const w of WORLDS.filter((x) => x.anim)) {
      expect(existsSync(`public/assets/worlds/${w.id}.json`)).toBe(true);
      for (const p of Object.values(JSON.parse(readFileSync(`public/assets/worlds/${w.id}.json`, 'utf8'))) as any[]) { expect(pack[`worlds/${p.file}`].f).toHaveLength(p.frames); expect(p.x + p.w <= 560 || p.x >= 1360).toBe(true); }
    }
  });
});
