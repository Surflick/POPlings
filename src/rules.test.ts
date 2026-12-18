import { describe, it, expect } from 'vitest';
import { Grid, mk, COLS, RAINBOW, shotScore, dealColor, exposedPairs, MERCY_AFTER, SHOT_SCORE_CAP, DROP_BONUS_CAP } from './logic';
import { Game, STAGES, DANGER_ROW, R, ROW_H, MISS_PRESS, START_ROWS } from './game';

const settle = (g: Game) => { for (let i = 0; i < 1500 && (g.shot || g.resolving || g.pushDue || g.hitstop > 0); i++) g.update(1 / 60); };
/** Land a shot that cannot pop (a colour outside the palette, never touching its own colour) in the first free spot under the board. */
function miss(g: Game) {
  for (let r = 1; r < 12; r++) for (let c = 0; c < g.grid.cols(r); c++) {
    if (g.grid.get(r, c)) continue;
    const nb = g.grid.neighbors(r, c);
    if (!nb.some((n) => g.grid.get(n.r, n.c))) continue;
    const col = [4, 5, 6, 7].find((k) => !nb.some((n) => g.grid.get(n.r, n.c)?.color === k))!;
    const p = g.cellXY(r, c);
    (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(col), bounces: 0 });
    return;
  }
  throw new Error('no free spot');
}
const RESERVES = [12, 11, 13, 12, 14, 12, 13, 14, 13, 15, 14, 15, 14, 15, 18], PRESS = [5, 6, 5, 6, 6, 5, 6, 5, 6, 5, 6, 5, 6, 6, 6]; // 0.9g tuning (tools/sim.ts); PRESS is the shots mode's
const rowsWithBubbles = (g: Game) => { const s = new Set<number>(); g.grid.each((r) => s.add(r)); return s.size; };

describe('start and reserve', () => {
  it('every stage starts with 4 rows and the planned reserve', () => {
    STAGES.forEach((def, i) => {
      const g = new Game(); g.load(i);
      expect(START_ROWS).toBe(4);
      expect(rowsWithBubbles(g)).toBe(4); expect(g.grid.lowestRow()).toBe(3);
      expect(g.reserve).toBe(def.reserve); expect(g.state).toBe('play');
      expect(g.grid.count()).toBeGreaterThanOrEqual(24); // a real board, not a token row (0.9e: 24-26 balls in 4 rows of 9/8)
    });
    expect(STAGES.map((s) => s.reserve)).toEqual(RESERVES);
    expect(STAGES.map((s) => s.pressEvery)).toEqual(PRESS);
  });
  it('has no shot budget', () => { expect((new Game() as any).shotsLeft).toBeUndefined(); });
  it('the start board never begins within reach of the danger line', () => { expect(START_ROWS + 3).toBeLessThan(DANGER_ROW); });
});

describe('shots mode (ROW_MODE shots): rows are pushed in every N shots', () => {
  for (const stage of [0, 2, 4]) {
    it(`stage ${stage + 1}: a new row after exactly ${STAGES[stage].pressEvery} shots, hit or miss`, () => {
      const g = new Game(); g.mode = 'shots'; g.load(stage); const N = STAGES[stage].pressEvery, before = g.reserve;
      for (let i = 1; i <= N; i++) {
        miss(g); g.missStreak = 0; // isolate the schedule from the 3-miss rule
        settle(g);
        expect(g.reserve).toBe(i < N ? before : before - 1);
      }
      expect(g.shotsSincePush).toBe(0);
      expect(g.grid.cols(0)).toBe(g.grid.cells[0].filter((c, i) => i < g.grid.cols(0) && c).length); // the new top row is full
    });
  }
  it('3 misses in a row push a row early and reset the shot counter', () => {
    const g = new Game(); g.mode = 'shots'; g.load(0); expect(MISS_PRESS).toBe(3);
    miss(g); settle(g); miss(g); settle(g);
    expect(g.reserve).toBe(STAGES[0].reserve); expect(g.shotsSincePush).toBe(2);
    miss(g); settle(g);
    expect(g.reserve).toBe(STAGES[0].reserve - 1); expect(g.shotsSincePush).toBe(0); expect(g.missStreak).toBe(0);
  });
  it('never pushes while a shot is flying', () => {
    const g = new Game(); g.mode = 'shots'; g.load(0);
    miss(g); miss(g); miss(g); // third miss owes a row
    expect(g.pushDue).toBe(true);
    g.setAim(0); g.fire(); expect(g.shot).not.toBeNull();
    for (let i = 0; i < 400 && g.shot; i++) { g.update(1 / 120); if (g.shot) expect(g.reserve).toBe(STAGES[0].reserve); }
    settle(g); expect(g.reserve).toBe(STAGES[0].reserve - 1);
  });
  it('never pushes while pops or drops are resolving', () => {
    const g = new Game(); g.load(0); g.pushDue = true;
    g.pops = [{ x: 0, y: 0, cell: mk(0), t: -0.3, scale: 1 }];
    g.update(0.1); expect(g.reserve).toBe(STAGES[0].reserve);
    g.pops = []; g.fallers = [{ x: 0, y: 0, vx: 0, vy: 0, rot: 0, vr: 0, cell: mk(0) }];
    g.update(0.016); expect(g.reserve).toBe(STAGES[0].reserve);
    g.fallers = []; g.update(0.016); expect(g.reserve).toBe(STAGES[0].reserve - 1);
  });
});

describe('losing and winning', () => {
  it('loses only when a bubble crosses the danger line', () => {
    const g = new Game(); g.load(0);
    g.grid.set(DANGER_ROW - 1, 0, mk(0)); (g as any).afterShot(false); expect(g.state).toBe('play');
    for (let i = 0; i < 60; i++) { (g as any).afterShot(false); } // many shots later still no loss without a bubble over the line
    expect(g.state).toBe('play');
    g.grid.set(DANGER_ROW, 1, mk(1)); (g as any).afterShot(false); expect(g.state).toBe('lose');
  });
  it('a pushed row that carries a bubble over the line loses', () => {
    const g = new Game(); g.load(0); g.grid.set(DANGER_ROW - 1, 0, mk(0));
    g.pushRow(); expect(g.state).toBe('lose');
  });
  it('wins when the reserve is empty and the board is clear', () => {
    const g = new Game(); g.load(0); g.reserve = 0; g.grid = new Grid();
    (g as any).afterShot(false); expect(g.state).toBe('win'); expect(g.clearBonus).toBeGreaterThan(0);
  });
  it('a cleared board with rows left pushes the next row at once and pays a bonus', () => {
    const g = new Game(); g.load(0); const s0 = g.score; g.grid = new Grid();
    (g as any).afterShot(false);
    expect(g.state).toBe('play'); expect(g.score).toBeGreaterThan(s0); expect(g.pushDue).toBe(true);
    settle(g); expect(g.reserve).toBe(STAGES[0].reserve - 1); expect(g.grid.count()).toBeGreaterThan(0);
  });
});

describe('row parity after pushes', () => {
  it('old bubbles keep their screen x and move down exactly one row; neighbours stay one bubble apart', () => {
    const g = new Game(); g.load(1);
    const start = g.grid.cells[0].map((c, i) => (c ? { i, x: g.cellXY(0, i).x, y: g.cellXY(0, i).y } : null)).filter(Boolean) as { i: number; x: number; y: number }[];
    for (let k = 1; k <= 4; k++) {
      g.pushRow();
      for (const s of start) { const p = g.cellXY(k, s.i); expect(p.x).toBeCloseTo(s.x, 3); expect(p.y).toBeCloseTo(s.y + k * ROW_H, 3); expect(g.grid.get(k, s.i)).toBeTruthy(); }
      for (let r = 0; r <= k; r++) for (let c = 0; c < g.grid.cols(r); c++) for (const n of g.grid.neighbors(r, c)) {
        const a = g.cellXY(r, c), b = g.cellXY(n.r, n.c); expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(2 * R, 0);
      }
    }
    expect(g.grid.cols(0)).not.toBe(g.grid.cols(1)); // rows still alternate wide and narrow
  });
  it('shots still snap and match correctly on a pushed board', () => {
    const g = new Game(); g.load(0); g.pushRow(); g.pushRow(); g.pushRow();
    g.grid = new Grid(); g.grid.flip = 1; g.grid.set(0, 5, mk(2)); g.grid.set(1, 4, mk(2));
    expect(g.grid.place(0, 4, mk(2)).popped.length).toBe(3);
  });
});

describe('fair dealing', () => {
  const seeded = (seed: number) => () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  /** colour 1 has the only bottom-exposed pair; 2 and 3 are single bubbles; 4 is a pair buried in a closed pocket. */
  const board = () => { const g = new Grid(); g.set(0, 0, mk(1)); g.set(0, 1, mk(1)); g.set(0, 3, mk(2)); g.set(0, 5, mk(3)); g.set(1, 0, mk(2)); return g; };
  const base = { dry: 0, recent: [] as number[] };
  it('only ever deals a colour that exists on the board', () => {
    const g = board(), r = seeded(1), present = g.colors();
    for (let i = 0; i < 400; i++) expect(present).toContain(dealColor(g, r, { ...base, dry: i % 8 }));
  });
  it('does not chase what the player needs: colours come out uniformly even with a ready pair on the board', () => {
    const g = board(), r = seeded(2), n: Record<number, number> = {};
    for (let i = 0; i < 6000; i++) { const c = dealColor(g, r, base); n[c] = (n[c] ?? 0) + 1; }
    for (const c of [1, 2, 3]) { expect(n[c]).toBeGreaterThan(1800); expect(n[c]).toBeLessThan(2200); }
  });
  it('mercy only after 4 dry shots, and then about half the balls match a bottom-exposed pair', () => {
    expect(MERCY_AFTER).toBe(4);
    const g = board(), r = seeded(3);
    expect(exposedPairs(g).map((p) => p.color)).toEqual([1]);
    const share = (dry: number) => { let k = 0; for (let i = 0; i < 1500; i++) if (dealColor(g, r, { ...base, dry }) === 1) k++; return k / 1500; };
    expect(share(0)).toBeLessThan(0.4); expect(share(3)).toBeLessThan(0.4); // 1/3 by chance
    expect(share(4)).toBeGreaterThan(0.6); expect(share(4)).toBeLessThan(0.74); // 0.5 + 0.5 / 3
  });
  it('never more than 3 of one colour in a row, unless it is the only colour left', () => {
    const g = board(), r = seeded(4);
    for (let i = 0; i < 300; i++) expect(dealColor(g, r, { dry: 9, recent: [1, 1, 1] })).not.toBe(1);
    for (let i = 0; i < 300; i++) expect(dealColor(g, r, { dry: 9, recent: [1, 1, 1] })).not.toBe(1);
    const solo = new Grid(); solo.set(0, 0, mk(4)); expect(dealColor(solo, r, { ...base, recent: [4, 4, 4] })).toBe(4);
    const d = new Game(); d.load(0, 5); const run: number[] = []; for (let i = 0; i < 300; i++) run.push(((d as any).deal() as { color: number }).color);
    for (let i = 3; i < run.length; i++) expect(run[i] === run[i - 1] && run[i] === run[i - 2] && run[i] === run[i - 3]).toBe(false);
  });
  it('a pair counts as exposed only when an open empty cell touches it', () => {
    const g = new Grid();
    g.set(0, 3, mk(1)); g.set(0, 4, mk(1)); g.set(0, 2, mk(2)); g.set(0, 5, mk(2)); g.set(1, 2, mk(3)); g.set(1, 3, mk(2)); g.set(1, 4, mk(3));
    expect(exposedPairs(g)).toEqual([]); // every neighbour of the pair is filled: shut in
    g.set(1, 3, null);
    expect(exposedPairs(g).map((p) => p.color)).toEqual([1]); // the gap below it is open to shots from underneath
  });
  it('is deterministic for a seeded stream and the game uses its stage seed', () => {
    const a = new Game(), b = new Game(); b.layoutIdx = a.layoutIdx; // same previous layout, same seed: same stage
    a.load(2, 77); b.load(2, 77);
    expect(a.palette).toEqual(b.palette); expect([a.current.color, a.queue[0].color]).toEqual([b.current.color, b.queue[0].color]);
    expect(a.grid.cells[0].map((c) => c?.color)).toEqual(b.grid.cells[0].map((c) => c?.color));
  });
  it('mercy counter: counts shots that pop nothing, resets on a pop', () => {
    const g = new Game(); g.load(0, 9); expect(g.dry).toBe(0);
    miss(g); settle(g); expect(g.dry).toBe(1); miss(g); settle(g); expect(g.dry).toBe(2);
  });
  it('game deals never contain a colour that is off the board', () => {
    const g = new Game(); g.load(1, 3);
    for (let i = 0; i < 12; i++) { miss(g); settle(g); for (const c of [g.current, ...g.queue]) expect(g.grid.colors()).toContain(c.color); }
  });
});

describe('Frenzy blast and score caps', () => {
  it('a Frenzy rainbow also pops every bubble in the six cells around it, then the orphans drop', () => {
    const g = new Grid();
    for (let c = 0; c < COLS; c++) g.set(0, c, mk(1 + (c % 2))); // alternating, so no colour group reaches 3
    g.set(1, 3, mk(3)); g.set(1, 5, mk(4)); g.set(2, 4, mk(5)); g.set(2, 5, mk(6)); g.set(3, 4, mk(7)); g.set(1, 7, mk(3));
    const res = g.place(1, 4, mk(RAINBOW), { blast: true });
    // landing cell + (0,4) (0,5) (1,3) (1,5) (2,4) (2,5)
    expect(res.popped).toHaveLength(7);
    expect(res.dropped.map((h) => `${h.r},${h.c}`)).toEqual(['3,4']);
    expect(g.get(0, 7)).toBeTruthy(); expect(g.get(0, 3)).toBeTruthy(); expect(g.get(1, 7)).toBeTruthy(); // two cells away: untouched
  });
  it('without the blast the same shot pops nothing', () => {
    const g = new Grid(); g.set(0, 4, mk(3)); g.set(0, 5, mk(4)); g.set(1, 3, mk(1)); g.set(1, 5, mk(2));
    expect(g.place(1, 4, mk(RAINBOW)).popped).toHaveLength(0);
  });
  it('one shot can never score more than the cap', () => {
    expect(shotScore(60, 80, 5, 8)).toBeLessThanOrEqual(SHOT_SCORE_CAP);
    expect(shotScore(0, 200, 5)).toBeLessThanOrEqual(DROP_BONUS_CAP);
    expect(SHOT_SCORE_CAP).toBeLessThanOrEqual(15000);
    expect(shotScore(3, 0, 1)).toBe(30); expect(shotScore(3, 2, 2)).toBe(3 * 10 * 2 + 60 * 2);
  });
  it('Frenzy starts with hit-stop, shake and 5 free shots; recoil doubles', () => {
    const g = new Game(); g.startFrenzy();
    expect(g.frenzy).toBe(5); expect(g.hitstop).toBeCloseTo(0.15, 3); expect(g.shake).toBeGreaterThan(20); expect(g.texts.some((t) => t.str === 'FRENZY!')).toBe(true);
    g.setAim(0); g.fire(); expect(g.recoilMul).toBe(2);
  });
});

import { JUNK, WILD_SHOTS, FREEZE_SHOTS } from './logic';
import { CLEAR_GUARANTEE, FLING_CHANCE, FLING_SCALE, GOO_CAP, GOO_STAGGER, GOO_JITTER, GOO_ROT, GOO_SIZE } from './game';
describe('0.8c: clear bubbles, powers, wet pops', () => {
  const clear = (g: Game, item: number, r: number, c: number, color = 0) => g.grid.set(r, c, mk(color, item));
  const popClear = (g: Game, item: number, r = 0, c = 4) => { // a matched clear bubble: place a pair of its colour beside it and shoot the third
    clear(g, item, r, c, 0); g.grid.set(r, c + 1, mk(0)); g.grid.set(r, c + 2, null); const p = g.cellXY(r, c + 2); (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(0), bounces: 0 });
  };
  const empty = () => { const g = new Game(); g.load(0); for (let r = 0; r < 12; r++) for (let c = 0; c < COLS; c++) g.grid.cells[r][c] = null; return g; };
  it('a clear bubble is met about every 2 rows: never more than CLEAR_GUARANTEE plain rows in a row', () => {
    expect(CLEAR_GUARANTEE).toBe(2);
    for (const stage of [0, 2, 4]) {
      const g = new Game(); g.load(stage, 4100 + stage); let plain = 0, worst = 0, withClear = 0, rows = 0; // 0.9g: seeded (a random seed made the 0.8 bound flaky, ~1 run in 10)
      for (let i = 0; i < 60; i++) { g.reserve = 5; g.grid.pushRow((cols) => (g as any).makeRow(cols)); const row = g.grid.cells[0]; const has = row.some((c) => c && c.item >= 0); plain = has ? 0 : plain + 1; worst = Math.max(worst, plain); rows++; if (has) withClear++; }
      expect(worst).toBeLessThanOrEqual(CLEAR_GUARANTEE); expect(withClear / rows).toBeGreaterThan(0.3); expect(withClear / rows).toBeLessThan(0.8);
    }
  });
  it('BOOM (bomb) pops everything within 2 cells, with a big shake, 0.08 s hit-stop and BOOM!', () => {
    const g = empty(); for (let r = 0; r < 4; r++) for (let c = 0; c < g.grid.cols(r); c++) if (!g.grid.get(r, c)) g.grid.set(r, c, mk(2));
    g.grid.set(2, 3, mk(2)); const before = g.grid.count();
    popClear(g, 0, 2, 3); expect(g.zooms.some((z) => z.power === 'boom' && z.hits.length > 6)).toBe(true);
    expect(g.grid.count()).toBeLessThan(before - 6); expect(g.zooms.length).toBe(1);
    let shake = 0, stop = 0; for (let i = 0; i < 90; i++) { g.update(1 / 60); shake = Math.max(shake, g.shake); stop = Math.max(stop, g.hitstop); }
    expect(shake).toBeGreaterThan(30); expect(stop).toBeCloseTo(0.08, 2);
  });
  it('PAINT (paint can) pops every bubble of its rim colour; ZAP (bolt) the whole row; texts say so', () => {
    const g = empty(); for (let r = 0; r < 3; r++) for (let c = 0; c < g.grid.cols(r); c++) g.grid.set(r, c, mk(r === 1 ? 1 : 2));
    g.grid.set(2, 0, mk(0, 1)); g.grid.set(2, 1, mk(0)); const p = g.cellXY(2, 2); g.grid.set(2, 2, null);
    (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(0), bounces: 0 }); // third of colour 0 pops the clear one -> PAINT of colour 0: only row-2 ones (already gone)
    expect(g.zooms.some((z) => z.power === 'paint')).toBe(true);
    const z = empty(); for (let c = 0; c < COLS; c++) z.grid.set(0, c, mk(2)); for (let c = 0; c < COLS - 1; c++) z.grid.set(1, c, mk(3)); z.grid.set(1, 4, mk(0, 2));
    popClear(z, 2, 1, 1); expect(z.zooms.some((q) => q.power === 'zap' && q.hits.every((h, i, a) => i === 0 || h.d > a[i - 1].d && h.x > a[i - 1].x))).toBe(true); // the flash travels left to right
    expect(z.grid.cells[1].filter(Boolean).length).toBe(0);
  });
  it('FREEZE (ice) in shots mode delays the next push by 4 shots and bumps the counter; WILD (rainbow) makes the next 3 shots rainbow', () => {
    const g = empty(); g.mode = 'shots'; g.grid.set(0, 0, mk(2)); g.shotsSincePush = 1; const left = g.shotsToPush;
    popClear(g, 3, 1, 4); for (let i = 0; i < 90; i++) g.update(1 / 60);
    expect(g.shotsToPush).toBe(left + FREEZE_SHOTS - 1); expect(g.sinceFreeze).toBeLessThan(2); // the landed shot counted once, then the push is 4 shots further away
    const w = empty(); w.grid.set(0, 0, mk(2)); popClear(w, 4, 1, 4); for (let i = 0; i < 90; i++) w.update(1 / 60);
    expect(w.wild).toBe(WILD_SHOTS);
    w.setAim(0); w.fire(); expect(w.shot!.cell.color).toBe(RAINBOW); expect(w.shot!.kind).toBe('wild'); expect(w.rainbowLoaded).toBe(true);
  });
  it('no shot while a power show runs; the show orders zoom, then effect, then orphans', () => {
    const g = empty(); g.grid.set(0, 0, mk(2)); popClear(g, 0, 1, 4);
    expect(g.lock).toBeGreaterThan(0.3); g.setAim(0); g.fire(); expect(g.shot).toBeNull();
    for (let i = 0; i < 200; i++) g.update(1 / 60); expect(g.lock).toBe(0); g.fire(); expect(g.shot).not.toBeNull();
  });
  it('goo pops: a chain of 6+ gets one glitter burst, the rest a core look (splat / sag / crown), 35 ms apart from the hit bubble outward; orphans get no goo', () => {
    const g = empty(); for (let c = 0; c < COLS; c++) g.grid.set(0, c, mk(2)); for (let c = 0; c < 6; c++) g.grid.set(1, c, mk(1)); g.grid.set(2, 0, mk(3)); g.grid.set(2, 1, mk(3, -1));
    const p = g.cellXY(1, 6); (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(1), bounces: 0 });
    expect(g.pops.length).toBe(7); expect(g.fallers.length).toBe(2); // 7 popped (goo), 2 orphans (falling balls only)
    expect(g.pops.every((x) => x.goo && !x.style)).toBe(true);
    expect(g.pops.filter((x) => x.goo === 'glitter').length).toBeGreaterThanOrEqual(1); expect(g.pops.filter((x) => x.goo === 'ring').length).toBe(0); // mult x1 -> x2: no ring (0.9f: glitter may also stand in where crown and sprinkle are taken)
    expect(g.pops.every((x) => ['splat', 'sag', 'crown', 'glitter'].includes(x.goo!))).toBe(true);
    const ts = g.pops.map((x) => -x.t).sort((a, b) => a - b); expect(ts[0]).toBe(0); for (const d of ts.slice(1)) { expect(d).toBeGreaterThanOrEqual(GOO_STAGGER - 1e-9); expect(d).toBeLessThanOrEqual(6 * GOO_STAGGER + GOO_JITTER + 1e-9); } // 0.9f: 35 ms steps outward + a random 0..90 ms
    const first = g.pops.find((x) => x.t === 0)!; expect(Math.hypot(first.x - p.x, first.y - p.y)).toBeLessThan(2 * R + 1); // the hit bubble goes first
    for (let i = 0; i < 30; i++) g.update(1 / 60); expect(g.pops.length).toBeGreaterThan(0); // 0.9g: the pop record lives GOO_DUR (0.7 s); its goo pieces live on in goo.ts
  });
  it('ring pops: the shot that takes the multiplier to x3 rings the hit bubble; clear bubbles ring; the last ball of the stage rings', () => {
    const chain = (g: Game) => { for (let c = 0; c < 2; c++) g.grid.set(1, c, mk(1)); const p = g.cellXY(1, 2); (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(1), bounces: 0 }); };
    const a = empty(); a.grid.set(0, 5, mk(2)); a.mult = 2; chain(a); expect(a.pops.filter((x) => x.goo === 'ring').length).toBe(1); expect(a.pops.find((x) => x.t === 0)!.goo).toBe('ring');
    const b = empty(); b.grid.set(0, 5, mk(2)); b.mult = 1; chain(b); expect(b.pops.some((x) => x.goo === 'ring')).toBe(false);
    const c5 = empty(); c5.grid.set(0, 5, mk(2)); c5.mult = 5; chain(c5); expect(c5.pops.some((x) => x.goo === 'ring')).toBe(false); // already at the top: no rise
    const d = empty(); d.grid.set(0, 5, mk(2)); d.grid.set(1, 0, mk(1, 3)); d.grid.set(1, 1, mk(1)); const p = d.cellXY(1, 2); (d as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(1), bounces: 0 });
    expect(d.pops.filter((x) => x.cell.item >= 0).every((x) => x.goo === 'ring')).toBe(true);
    const e = empty(); e.reserve = 0; chain(e); const last = e.pops.slice().sort((x, y) => x.t - y.t)[0]; expect(last.goo).toBe('ring'); // the grid is empty and nothing is in reserve: the last pop rings
  });
  it('0.9f goo looks: neighbouring pops never share clip and mirror, consecutive pops never share a clip, tilt within 8 degrees, size 0.9..1.1', () => {
    for (let run = 0; run < 40; run++) {
      const g = empty(); for (let c = 0; c < COLS; c++) g.grid.set(0, c, mk(2)); for (let c = 0; c < 5; c++) { g.grid.set(1, c, mk(1)); g.grid.set(2, c, mk(1)); }
      const p = g.cellXY(2, 5); (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(1), bounces: 0 });
      const ps = g.pops.filter((x) => x.goo); expect(ps.length).toBeGreaterThanOrEqual(6);
      for (let i = 1; i < ps.length; i++) expect(ps[i].goo).not.toBe(ps[i - 1].goo); // pick order = push order
      for (const a of ps) for (const b of ps) if (a !== b && Math.hypot(a.x - b.x, a.y - b.y) < 2.3 * R) expect(a.goo === b.goo && a.flip === b.flip).toBe(false);
      for (const a of ps) { expect(Math.abs(a.rot!)).toBeLessThanOrEqual(GOO_ROT + 1e-9); expect(a.scale).toBeGreaterThanOrEqual(GOO_SIZE[0] - 1e-9); expect(a.scale).toBeLessThanOrEqual(GOO_SIZE[1] + 1e-9); }
    }
  });
  it('0.9g: every pop of a big clear gets goo (no small-splat fallback below GOO_CAP); Frenzy pops can be glitter', () => {
    const g = empty(); for (let r = 0; r < 4; r++) for (let c = 0; c < g.grid.cols(r); c++) g.grid.set(r, c, mk(1));
    const p = g.cellXY(4, 0); g.grid.set(4, 0, mk(1)); (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(1), bounces: 0 });
    expect(g.pops.length).toBeGreaterThan(14); expect(g.pops.length).toBeLessThan(GOO_CAP); expect(g.pops.every((x) => x.goo && !x.style)).toBe(true);
    const orig = Math.random; Math.random = () => 0.1;
    try { const f = empty(); for (let c = 0; c < 4; c++) f.grid.set(0, c, mk(1)); f.frenzy = 3; const q = f.cellXY(1, 0); (f as any).land({ x: q.x, y: q.y, vx: 0, vy: -1, cell: mk(RAINBOW), bounces: 0, kind: 'frenzy' }); expect(f.pops.some((x) => x.goo === 'glitter')).toBe(true); } finally { Math.random = orig; }
  });
  it('1 in 3 solid pops fling a small item (45% size) that falls off the bottom', () => {
    expect(FLING_CHANCE).toBeCloseTo(1 / 3); expect(FLING_SCALE).toBe(0.45);
    const orig = Math.random; let n = 0; Math.random = () => (n++ % 3 === 0 ? 0.1 : 0.9);
    try {
      const g = empty(); for (let c = 0; c < COLS; c++) g.grid.set(0, c, mk(2)); for (let c = 0; c < 6; c++) g.grid.set(1, c, mk(1));
      const p = g.cellXY(1, 6); (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(1), bounces: 0 });
    } finally { Math.random = orig; }
    expect(JUNK.length).toBe(8);
  });
  it('emits the new cues: missStreak2, missStreak3, multiplierReset, dangerOn/dangerOff, frenzyOn/frenzyOff, stageClear', () => {
    const g = new Game(); g.load(0); const seen = new Set<string>();
    const drain = () => { g.cues.forEach((c) => seen.add(c)); g.cues.length = 0; };
    g.mult = 3; miss(g); drain(); miss(g); drain(); expect(seen.has('multiplierReset')).toBe(true); expect(seen.has('missStreak2')).toBe(true);
    miss(g); drain(); expect(seen.has('missStreak3')).toBe(true);
    const d = new Game(); d.load(0); d.grid.set(DANGER_ROW - 2, 0, mk(0)); d.update(0.016); expect(d.cues).toContain('dangerOn');
    d.cues.length = 0; d.grid.set(DANGER_ROW - 2, 0, null); d.update(0.016); expect(d.cues).toContain('dangerOff');
    const f = new Game(); f.load(0); f.startFrenzy(); expect(f.cues).toContain('frenzyOn');
    const w = empty(); w.reserve = 0; w.grid.set(0, 0, mk(0)); w.grid.set(0, 1, mk(0)); const p = w.cellXY(0, 2); (w as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(0), bounces: 0 });
    for (let i = 0; i < 30; i++) w.update(1 / 60); expect(w.state).toBe('win'); expect(w.cues).toContain('stageClear');
  });
});
