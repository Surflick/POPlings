import { describe, it, expect } from 'vitest';
import { exposedPairs, ITEMS, RAINBOW, colsIn } from './logic';
import { LAYOUTS, RULES, buildLayout, pickColors, pickLayout } from './layouts';
import { Game, STAGES, START_ROWS } from './game';

const seeded = (seed: number) => () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

describe('start layouts', () => {
  it('there are at least 8, each with a 4, 5 and 6 colour variant, and the shapes differ', () => {
    expect(LAYOUTS.length).toBeGreaterThanOrEqual(8);
    expect(new Set(LAYOUTS.map((l) => l.name)).size).toBe(LAYOUTS.length);
    for (const l of LAYOUTS) for (const k of [4, 5, 6] as const) expect(l.variants[k]).toHaveLength(RULES.rows);
    const shape = (l: (typeof LAYOUTS)[number]) => l.variants[4].map((r) => r.replace(/[A-Fa-f]/g, '#')).join('/');
    expect(new Set(LAYOUTS.map(shape)).size).toBe(LAYOUTS.length);
  });
  it('rows alternate 9 and 8 cells and every ball hangs from the ceiling', () => {
    for (const l of LAYOUTS) for (const k of [4, 5, 6] as const) {
      l.variants[k].forEach((row, r) => expect(row).toHaveLength(colsIn(r)));
      expect(buildLayout(l, [0, 1, 2, 3, 4, 5].slice(0, k), seeded(1)).floating()).toEqual([]);
    }
  });
  it('every template under many colour mappings: no group of 3, 2-5 exposed pairs, 3+ of each colour, 1-2 items, none on the bottom row', () => {
    const rand = seeded(11);
    for (const l of LAYOUTS) for (const k of [4, 5, 6] as const) for (let m = 0; m < 12; m++) {
      const colors = pickColors([0, 1, 2, 3, 4, 5, 6, 7], k, rand), g = buildLayout(l, colors, rand), tag = `${l.name}/${k}/${colors}`;
      const counts = new Map<number, number>(); let items = 0, bottomItems = 0;
      g.each((r, c, cell) => {
        counts.set(cell.color, (counts.get(cell.color) ?? 0) + 1);
        expect(g.group(r, c, cell.color).length, `3-group in ${tag}`).toBeLessThan(3);
        expect(colors, tag).toContain(cell.color); expect(cell.color).not.toBe(RAINBOW);
        if (cell.item >= 0) { items++; expect(cell.item).toBeLessThan(ITEMS.length); if (r === RULES.rows - 1) bottomItems++; }
      });
      expect(counts.size, tag).toBe(k);
      for (const n of counts.values()) expect(n, tag).toBeGreaterThanOrEqual(RULES.minPerColor);
      const pairs = exposedPairs(g).length;
      expect(pairs, tag).toBeGreaterThanOrEqual(RULES.minExposedPairs); expect(pairs, tag).toBeLessThanOrEqual(RULES.maxExposedPairs);
      expect(items, tag).toBeGreaterThanOrEqual(RULES.minItems); expect(items, tag).toBeLessThanOrEqual(RULES.maxItems); expect(bottomItems, tag).toBe(0);
      expect(g.lowestRow()).toBe(RULES.rows - 1);
    }
  });
  it('a stage start never repeats the previous layout, and over many stages every layout turns up', () => {
    const g = new Game(); let prev = -2; const seen = new Set<number>();
    for (let i = 0; i < 80; i++) { g.load(i % STAGES.length, 500 + i); expect(g.layoutIdx).not.toBe(prev); prev = g.layoutIdx; seen.add(prev); }
    expect(seen.size).toBe(LAYOUTS.length);
    expect(START_ROWS).toBe(RULES.rows);
  });
  it('pickLayout skips the previous one', () => {
    const r = seeded(3); for (let i = 0; i < 200; i++) { const p = i % LAYOUTS.length; expect(pickLayout(5, p, r)).not.toBe(p); }
  });
  it('real stage loads meet the rules too (all seeds, all stages)', () => {
    for (let i = 0; i < 60; i++) {
      const g = new Game(); g.load(i % STAGES.length, 9000 + i);
      g.grid.each((r, c, cell) => expect(g.grid.group(r, c, cell.color).length).toBeLessThan(3));
      const n = exposedPairs(g.grid).length; expect(n).toBeGreaterThanOrEqual(2); expect(n).toBeLessThanOrEqual(5);
    }
  });
  it('row feed rows never make a group of 3, even against the rows already there', () => {
    for (const stage of [0, 2, 4]) {
      const g = new Game(); g.load(stage, 4242 + stage); let pushed = 0;
      for (let i = 0; i < 40; i++) { g.reserve = 5; g.grid.pushRow((cols) => (g as any).makeRow(cols)); pushed++; }
      g.grid.each((r, c, cell) => { expect(g.grid.group(r, c, cell.color).length).toBeLessThan(3); expect(g.palette).toContain(cell.color); });
      expect(pushed).toBe(40);
    }
  });
});
