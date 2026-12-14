import { describe, it, expect, beforeAll } from 'vitest';
import pieces from '../public/assets/goo/pieces.json';
import { GooSim, GOO, setGooManifest, gooDefs, pieceMatrix, shadowOf, growOf, type GooManifest } from './goo';

function rng(seed: number) { return () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const RAINBOW = 8;

describe('0.9g goo pieces (goo.ts)', () => {
  beforeAll(() => setGooManifest(pieces as GooManifest));

  it('the baked manifest has every piece type the pops use', () => {
    const types = new Set(gooDefs().map((d) => d.type));
    for (const t of ['splat', 'sag', 'crown', 'blob', 'chunk', 'drop', 'bead', 'tendril', 'strand', 'dust', 'smear']) expect(types.has(t)).toBe(true);
  });

  it('a pop: a core splat at the ball, drips stuck under it, flying pieces; everything leaves through the bottom of the screen within 3 s', () => {
    for (let s = 1; s < 30; s++) {
      const sim = new GooSim(rng(s)); sim.spawn({ x: 960, y: 120, color: 2, scale: 1, role: 'splat' });
      const n = sim.count; expect(n).toBeGreaterThanOrEqual(8);
      expect(sim.pieces.filter((p) => p.phase === 'stick').length).toBeGreaterThanOrEqual(1);
      expect(sim.pieces.filter((p) => p.phase === 'fly' && p.gy > 0).length).toBeGreaterThanOrEqual(5);
      let lowest = -1e9;
      for (let i = 0; i < 180; i++) { sim.step(1 / 60); for (const p of sim.pieces) lowest = Math.max(lowest, p.y); }
      expect(sim.count).toBe(0); // gone = below the screen (no fade-out)
      expect(lowest).toBeGreaterThan(GOO.BOTTOM - 1);
    }
  });

  it('pieces never fade: they are removed only once fully below the screen (or far off the side)', () => {
    const sim = new GooSim(rng(7)); sim.spawn({ x: 700, y: 300, color: 0, scale: 1, role: 'ring' });
    let prev = new Set(sim.pieces);
    for (let i = 0; i < 300; i++) {
      sim.step(1 / 60); const now = new Set(sim.pieces);
      for (const p of prev) if (!now.has(p)) expect(p.y - p.hh >= GOO.BOTTOM || p.x < -300 || p.x > 2220).toBe(true);
      prev = now;
    }
  });

  it('never drawn bigger than baked (no upscaled, soft sprites): at most 1.2x the atlas size at any moment', () => {
    let worst = 0;
    for (const role of ['splat', 'sag', 'crown', 'glitter', 'ring']) for (let s = 0; s < 20; s++) {
      const sim = new GooSim(rng(100 + s)); sim.spawn({ x: 900, y: 200, color: 1, scale: 1.15 * 1.1, role }); // Frenzy x the largest random size
      for (let i = 0; i < 150; i++) { sim.step(1 / 60); for (const p of sim.pieces) { const [a, b, c, d] = pieceMatrix(p); worst = Math.max(worst, Math.hypot(a, b), Math.hypot(c, d)); } }
    }
    expect(worst).toBeLessThan(1.2);
  });

  it('every pop is different (piece mix, positions)', () => {
    const sig = (seed: number) => { const sim = new GooSim(rng(seed)); sim.spawn({ x: 960, y: 200, color: 3, scale: 1, role: 'splat' }); sim.step(0.3); return sim.pieces.map((p) => `${p.def}:${Math.round(p.x)}:${Math.round(p.y)}`).join('|'); };
    const all = new Set(Array.from({ length: 50 }, (_, i) => sig(i + 1)));
    expect(all.size).toBe(50);
  });

  it('a 30-ball clear stays under the piece cap; later pops throw fewer pieces', () => {
    const sim = new GooSim(rng(3)); const per: number[] = [];
    for (let i = 0; i < 30; i++) { const n0 = sim.count; sim.spawn({ x: 650 + (i % 9) * 79, y: 100 + Math.floor(i / 9) * 68, color: i % 5, scale: 1, role: i === 0 ? 'ring' : 'splat' }); per.push(sim.count - n0); sim.step(0.03); }
    expect(sim.count).toBeLessThanOrEqual(GOO.MAX);
    expect(per[per.length - 1]).toBeLessThan(per[1]);
    expect(Math.min(...per)).toBeGreaterThanOrEqual(2); // every pop still gets its core and a drip
  });

  it('pieces and their shadows stay inside the chalkboard left / right / top edges, even for pops at the corners', () => {
    const B = GOO.BOARD; let worst = -1e9;
    for (const [x, y] of [[B.x0 + 40, B.y0 + 40], [B.x1 - 40, B.y0 + 40], [B.x0 + 40, 500], [B.x1 - 40, 500]]) for (let s = 0; s < 10; s++) {
      const sim = new GooSim(rng(500 + s)); sim.spawn({ x, y, color: 0, scale: 1.15, role: s % 2 ? 'ring' : 'splat' });
      for (let i = 0; i < 200; i++) {
        sim.step(1 / 60);
        for (const p of sim.pieces) {
          const half = p.r0 * (1 + GOO.PERSP * Math.max(0, p.z)), sh = shadowOf(p);
          worst = Math.max(worst, B.x0 - (p.x - half), p.x + half + sh.dx - B.x1, B.y0 - (p.y - half));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(0.5);
  });

  it('a big clear (22 balls): only a few splats stick, the rest break up and fall; the goo is gone ~1.6 s after the last pop', () => {
    const sim = new GooSim(rng(77)); let cores = 0;
    for (let i = 0; i < 22; i++) { const n0 = sim.count; sim.spawn({ x: 640 + (i % 9) * 79, y: 100 + Math.floor(i / 9) * 68, color: i % 5, scale: 1, role: i === 0 ? 'ring' : 'splat', crowd: 22 }); cores += sim.pieces.slice(n0).filter((p) => p.core).length; sim.step(0.03); }
    expect(cores).toBeLessThanOrEqual(9); expect(cores).toBeGreaterThanOrEqual(1);
    let t = 0; while (sim.count > 0 && t < 5) { sim.step(1 / 60); t += 1 / 60; }
    expect(t).toBeLessThan(1.9);
  });

  it('a sliding splat stretches into a drip and sheds drops behind it', () => {
    const sim = new GooSim(rng(4)); sim.spawn({ x: 960, y: 150, color: 0, scale: 1, role: 'splat' });
    const core = sim.pieces.find((p) => p.core)!; let st = 0, shed = 0;
    for (let i = 0; i < 120 && sim.pieces.includes(core); i++) { const n0 = sim.count; sim.step(1 / 60); if (core.phase === 'slide') { const [, , c, d] = pieceMatrix(core); st = Math.max(st, Math.hypot(c, d) / core.k); shed += Math.max(0, sim.count - n0); } }
    expect(st).toBeGreaterThan(1.4); expect(shed).toBeGreaterThan(2);
  });

  it('rainbow bubbles scatter the stage colours', () => {
    const sim = new GooSim(rng(9)); sim.spawn({ x: 960, y: 200, color: RAINBOW, scale: 1, role: 'glitter' }, RAINBOW, [0, 2, 4]);
    const cols = new Set(sim.pieces.map((p) => p.color)); expect(cols.has(RAINBOW)).toBe(false); expect(cols.size).toBeGreaterThan(1);
  });

  it('shadows: tight and dark on the board, further down-right and lighter the higher a piece is', () => {
    const sim = new GooSim(rng(5)); sim.spawn({ x: 960, y: 200, color: 0, scale: 1, role: 'splat' });
    const p = sim.pieces[0]; p.z = 0; const lo = shadowOf(p); p.z = 1; const hi = shadowOf(p);
    expect(hi.dx).toBeGreaterThan(lo.dx * 4); expect(hi.dy).toBeGreaterThan(lo.dy * 4);
    expect(lo.contact).toBeGreaterThan(0.5); expect(lo.air).toBe(0); expect(hi.air).toBeLessThan(lo.contact); expect(hi.contact).toBe(0);
  });

  it('the burst scales in fast (toward the viewer) with an overshoot, then settles at 1', () => {
    const sim = new GooSim(rng(2)); sim.spawn({ x: 960, y: 200, color: 0, scale: 1, role: 'splat' }); const p = sim.pieces[0];
    expect(growOf(p)).toBeLessThan(0.5); p.t = p.growT; expect(growOf(p)).toBeCloseTo(1.1, 5); p.t = p.growT * 3; expect(growOf(p)).toBe(1);
  });
});
