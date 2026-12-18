// 0.9g stage rules: the row clock, the colour that joins mid-stage, the CHAMELEON ball.
import { describe, it, expect } from 'vitest';
import { Grid, mk, chamAt, FREEZE_SECS, RAINBOW } from './logic';
import { Game, STAGES, ROW_MODE, ROW_WARN_SECS, CHAM_STEP, CHAM_FADE, CHAM_SAFE_DEALS, CHAM_GAP, TIMER_MISS_PRESS, COLOR_TEXT } from './game';

const DT = 1 / 60;
const run = (g: Game, secs: number) => { for (let i = 0; i < Math.round(secs / DT); i++) g.update(DT); };
/** A stage with a board that cannot reach the danger line for a while (two thin rows), so pushes can be watched for a long time. */
function thin(stage = 0, seed = 5) {
  const g = new Game(); g.load(stage, seed);
  const keep = g.grid.cells.slice(0, 2); g.grid = new Grid(); g.grid.cells[0] = keep[0]; g.grid.cells[1] = keep[1];
  return g;
}

describe('0.9g row clock', () => {
  it('is the default mode; the clock starts at rowSecs[0] and shortens to the floor rowSecs[1] by the last push', () => {
    expect(ROW_MODE).toBe('timer'); expect(ROW_WARN_SECS).toBe(3); expect(TIMER_MISS_PRESS).toBe(0);
    STAGES.forEach((d, i) => {
      const g = new Game(); g.load(i); expect(g.mode).toBe('timer'); expect(g.rowClock).toBeCloseTo(d.rowSecs[0], 6);
      expect(d.rowSecs[1]).toBeLessThan(d.rowSecs[0]); expect(d.rowSecs[1]).toBeGreaterThanOrEqual(7); // a clear floor: never impossible
      const seen: number[] = [];
      while (g.reserve > 0) { seen.push(g.rowInterval()); g.reserve--; }
      for (let k = 1; k < seen.length; k++) expect(seen[k]).toBeLessThanOrEqual(seen[k - 1] + 1e-9);
      expect(seen[0]).toBeCloseTo(d.rowSecs[0], 6); expect(seen[seen.length - 1]).toBeCloseTo(d.rowSecs[1], 6);
    });
  });
  it('pushes a row when the clock runs out, then restarts it a little shorter; DROP IN counts whole seconds', () => {
    const g = thin(0), first = g.rowClock, r0 = g.reserve;
    expect(g.dropIn).toBe(Math.ceil(first));
    run(g, first - 0.1); expect(g.reserve).toBe(r0); expect(g.dropIn).toBe(1);
    run(g, 0.2); expect(g.reserve).toBe(r0 - 1); expect(g.sincePress).toBeLessThan(0.2);
    expect(g.rowClock).toBeLessThan(first); expect(g.rowClock).toBeGreaterThan(first - 1);
  });
  it('ticks 3, 2, 1 with a rising row_warn and punches DROP IN', () => {
    const g = thin(0); g.sfx = [];
    run(g, g.rowClock - 3.5); expect(g.sfx.filter((f) => f.name === 'row_warn').length).toBe(0);
    run(g, 3.4); const ticks = g.sfx.filter((f) => f.name === 'row_warn');
    expect(ticks.length).toBe(3); expect(ticks.map((f) => f.rate)).toEqual([1, 1.12, 1.26]);
    expect(g.sinceTick).toBeLessThan(1.05);
  });
  it('stops while paused, on the menus, in the tutorial (hold), during a power show (lock) and while FREEZE runs', () => {
    const g = thin(0), c = g.rowClock;
    g.state = 'paused'; run(g, 5); expect(g.rowClock).toBe(c); g.state = 'play';
    g.hold = true; run(g, 5); expect(g.rowClock).toBe(c); g.hold = false;
    g.lock = 3; g.update(DT); expect(g.rowClock).toBe(c); g.lock = 0;
    g.freezeT = 2; run(g, 1); expect(g.rowClock).toBe(c); expect(g.freezeT).toBeCloseTo(1, 1);
    run(g, 1.5); expect(g.freezeT).toBe(0); expect(g.rowClock).toBeLessThan(c);
    const m = new Game(); m.toMenu(); const mc = m.rowClock; run(m, 3); expect(m.rowClock).toBe(mc);
  });
  it('FREEZE (ice) stops the clock for FREEZE_SECS, stacking', () => {
    const g = thin(0); for (let r = 0; r < 12; r++) for (let c = 0; c < 9; c++) g.grid.cells[r][c] = null;
    g.grid.set(0, 0, mk(2)); g.grid.set(1, 4, mk(0, 3)); g.grid.set(1, 5, mk(0)); // ice clear bubble + a pair
    const p = g.cellXY(1, 6); (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(0), bounces: 0 });
    run(g, 3); expect(FREEZE_SECS).toBe(8); expect(g.freezeT).toBeGreaterThan(FREEZE_SECS - 3); expect(g.freezeT).toBeLessThanOrEqual(FREEZE_SECS);
    const c = g.rowClock; run(g, 2); expect(g.rowClock).toBe(c);
  });
  it('a row owed by the clock waits for a shot in flight; misses alone no longer push (TIMER_MISS_PRESS 0)', () => {
    const g = thin(0), r0 = g.reserve;
    for (let i = 0; i < 3; i++) { const p = g.cellXY(3, 2 + i * 2); g.grid.set(2, 2 + i * 2, mk(7)); (g as any).land({ x: p.x, y: p.y, vx: 0, vy: -1, cell: mk(6), bounces: 0 }); }
    expect(g.pushDue).toBe(false); expect(g.reserve).toBe(r0);
    g.rowClock = 0.01; g.setAim(0); g.fire(); g.update(DT); expect(g.pushDue).toBe(true);
    for (let i = 0; i < 400 && g.shot; i++) { g.update(1 / 120); if (g.shot) expect(g.reserve).toBe(r0); }
    run(g, 1); expect(g.reserve).toBe(r0 - 1);
  });
  it('shots mode is still one switch away: a row after pressEvery shots, and the clock does nothing', () => {
    const g = thin(0); g.mode = 'shots'; const c = g.rowClock; run(g, 30); expect(g.rowClock).toBe(c); expect(g.reserve).toBe(STAGES[0].reserve);
  });
  it('the SHOTS sign counts the shots fired this stage', () => {
    const g = thin(0); expect(g.shotsFired).toBe(0); g.setAim(0); g.fire(); expect(g.shotsFired).toBe(1);
    g.load(0); expect(g.shotsFired).toBe(0);
  });
});

describe('0.9g a new colour joins partway through the stage', () => {
  it('rides in on the row at newColorAt of the reserve: a colour not in the palette, 3 of it in that row, announced once', () => {
    for (let stage = 0; stage < STAGES.length; stage++) {
      const d = STAGES[stage], g = thin(stage, 11 + stage), pal0 = g.palette.slice(), at = Math.round(d.newColorAt * d.reserve);
      for (let k = 0; k < at; k++) { g.pushRow(); g.grid.cells.fill(null as any, 6); g.grid.cells = g.grid.cells.map((r) => r ?? Array(9).fill(null)); expect(g.palette).toEqual(pal0); expect(g.newColor).toBe(-1); }
      const ref = g.palette; g.sfx = []; g.texts = [];
      g.pushRow();
      expect(g.palette).not.toBe(ref); // a new array, so render.ts sees the change (g.palette is the one source of truth)
      expect(g.palette.length).toBe(pal0.length + 1); expect(pal0).not.toContain(g.newColor); expect(g.palette).toContain(g.newColor);
      expect(g.grid.cells[0].filter((c) => c && c.color === g.newColor).length).toBeGreaterThanOrEqual(3);
      expect(g.grid.colors()).toContain(g.newColor);
      const txt = g.texts.find((t) => t.str === 'NEW COLOUR!'); expect(txt).toBeTruthy(); expect(txt!.color).toBe(COLOR_TEXT[g.newColor]);
      expect(g.sfx.map((f) => f.name)).toContain('new_colour');
      const once = g.palette.length; g.pushRow(); g.pushRow(); expect(g.palette.length).toBe(once);
    }
  });
  it('dealt balls can then be the new colour', () => {
    const g = thin(1, 3); const d = STAGES[1];
    for (let k = 0; k <= Math.round(d.newColorAt * d.reserve); k++) { g.pushRow(); g.grid.cells = g.grid.cells.map((r, i) => (i < 5 ? r : Array(9).fill(null))); }
    let hit = 0; for (let i = 0; i < 300; i++) if ((g as any).deal().color === g.newColor) hit++;
    expect(hit).toBeGreaterThan(0);
  });
});

describe('0.9g CHAMELEON ball', () => {
  it('chamAt: CHAM_STEP s per colour, cross-fades over the last CHAM_FADE s, counts as the next colour from halfway through the fade', () => {
    const cyc = [2, 5, 7];
    expect(chamAt(cyc, 0, 0.7, 0.2)).toMatchObject({ from: 2, to: 5, k: 0, shown: 2, i: 0 });
    expect(chamAt(cyc, 0.55, 0.7, 0.2).k).toBeCloseTo(0.25, 6); expect(chamAt(cyc, 0.55, 0.7, 0.2).shown).toBe(2);
    expect(chamAt(cyc, 0.65, 0.7, 0.2).shown).toBe(5);
    expect(chamAt(cyc, 0.75, 0.7, 0.2)).toMatchObject({ from: 5, k: 0, shown: 5, i: 1 });
    expect(chamAt(cyc, 1.45, 0.7, 0.2).from).toBe(7); expect(chamAt(cyc, 2.15, 0.7, 0.2).from).toBe(2); // wraps
    expect(CHAM_STEP).toBeGreaterThanOrEqual(0.6); expect(CHAM_STEP).toBeLessThanOrEqual(0.8); expect(CHAM_FADE).toBeLessThan(CHAM_STEP / 2);
  });
  it('is dealt rarely: never among the first CHAM_SAFE_DEALS of a stage, at least CHAM_GAP deals apart, about `cham` of the rest', () => {
    let total = 0, n = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const g = new Game(); g.load(0, seed); expect(g.current.cham).toBeUndefined(); expect(g.queue[0].cham).toBeUndefined();
      const deals: boolean[] = [false, false];
      for (let i = 0; i < 200; i++) deals.push((g as any).deal().cham !== undefined);
      deals.slice(0, CHAM_SAFE_DEALS).forEach((c) => expect(c).toBe(false));
      const at = deals.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
      for (let k = 1; k < at.length; k++) expect(at[k] - at[k - 1]).toBeGreaterThanOrEqual(CHAM_GAP);
      total += at.length; n += deals.length - CHAM_SAFE_DEALS;
    }
    expect(total / n).toBeGreaterThan(0.02); expect(total / n).toBeLessThan(STAGES[0].cham + 0.01);
  });
  it('cycles through the board colours while loaded AND while waiting as the next ball; fired, it is the colour it showed, a plain ball', () => {
    const g = thin(0); g.current = { ...mk(g.grid.colors()[0]), cham: 0 }; g.queue[0] = { ...mk(g.grid.colors()[0]), cham: 0.33 };
    const seenA = new Set<number>(), seenB = new Set<number>();
    for (let i = 0; i < Math.round((CHAM_STEP * g.chamCycle.length) / DT) + 5; i++) { g.update(DT); seenA.add(g.current.color); seenB.add(g.queue[0].color); }
    expect([...seenA].sort()).toEqual(g.chamCycle); expect([...seenB].sort()).toEqual(g.chamCycle);
    const shows = g.chamLook(g.current).shown; g.setAim(0); g.fire();
    expect(g.shot!.cell.color).toBe(shows); expect(g.shot!.cell.cham).toBeUndefined(); expect(g.shot!.cell.color).not.toBe(RAINBOW);
    for (let i = 0; i < 400 && g.shot; i++) g.update(1 / 120);
    g.grid.each((_r, _c, cell) => expect(cell.cham).toBeUndefined()); // never on the board
  });
  it('only cycles through colours still on the board', () => {
    const g = new Game(); g.load(2, 9); g.grid = new Grid(); g.grid.set(0, 0, mk(g.palette[0])); g.grid.set(0, 3, mk(g.palette[1]));
    expect(g.chamCycle).toEqual([g.palette[0], g.palette[1]].sort((a, b) => a - b));
  });
});

import { stageDef, DIFFICULTIES } from './game';
describe('difficulty', () => {
  it('normal is the tuned game; easy gives more time and fewer rows, hard less time and more rows', () => {
    STAGES.forEach((b, i) => {
      expect(stageDef(i, 'normal')).toEqual(b);
      const e = stageDef(i, 'easy'), h = stageDef(i, 'hard');
      expect(e.rowSecs[0]).toBeGreaterThan(b.rowSecs[0]); expect(h.rowSecs[0]).toBeLessThan(b.rowSecs[0]);
      expect(e.reserve).toBeLessThan(b.reserve); expect(h.reserve).toBeGreaterThan(b.reserve);
      expect(e.cham).toBe(0); expect(e.colors).toBe(Math.max(4, b.colors - 1)); expect(h.colors).toBe(b.colors);
    });
  });
  it('a loaded stage uses the chosen difficulty', () => {
    for (const d of DIFFICULTIES) { const g = new Game(); g.difficulty = d; g.load(3, 5); expect(g.reserve).toBe(stageDef(3, d).reserve); expect(g.rowClock).toBeCloseTo(stageDef(3, d).rowSecs[0]); }
  });
});
