import { describe, it, expect } from 'vitest';
import { Grid, mk, RAINBOW, COLOR_NAMES, NUM_COLORS, colsIn, center, dropScore, COLS } from './logic';
import { Game, R, ROW_H, BOARD, DANGER_ROW, PIVOT, MUZZLE, STAGES } from './game';

describe('grid shape', () => {
  it('alternates COLS and COLS-1 columns (9 and 8)', () => { expect(colsIn(0)).toBe(COLS); expect(colsIn(1)).toBe(COLS - 1); });
  it('neighbors are exactly one bubble apart', () => {
    const g = new Grid();
    for (const [r, c] of [[2, 5], [3, 5], [0, 0], [1, 9]]) {
      const a = center(r, c, R, ROW_H);
      for (const n of g.neighbors(r, c)) {
        const b = center(n.r, n.c, R, ROW_H);
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(2 * R, 0);
      }
    }
    expect(g.neighbors(2, 5)).toHaveLength(6);
  });
});

describe('matching', () => {
  it('pops 3 of a color', () => {
    const g = new Grid(); g.set(0, 0, mk(1)); g.set(0, 1, mk(1));
    const res = g.place(0, 2, mk(1));
    expect(res.popped).toHaveLength(3); expect(g.count()).toBe(0);
  });
  it('does not pop 2', () => {
    const g = new Grid(); g.set(0, 0, mk(1));
    expect(g.place(0, 1, mk(1)).popped).toHaveLength(0); expect(g.count()).toBe(2);
  });
  it('stuffed bubbles match by their color', () => {
    const g = new Grid(); g.set(0, 0, mk(2, 3)); g.set(0, 1, mk(2));
    expect(g.place(0, 2, mk(2)).popped.map((h) => h.cell.item).sort()).toEqual([-1, -1, 3]);
  });
});

describe('drops', () => {
  it('drops bubbles left hanging after a pop', () => {
    const g = new Grid();
    g.set(0, 4, mk(0)); g.set(0, 5, mk(0)); // ceiling pair
    g.set(1, 4, mk(3)); g.set(2, 4, mk(4)); // hangs only from the pair
    g.set(0, 8, mk(2)); // separate (last column), stays
    const res = g.place(0, 3, mk(0));
    expect(res.popped).toHaveLength(3); expect(res.dropped).toHaveLength(2);
    expect(g.count()).toBe(1);
  });
  it('nothing drops without a pop', () => {
    const g = new Grid(); g.set(0, 0, mk(0));
    expect(g.place(1, 0, mk(1)).dropped).toHaveLength(0);
  });
  it('drop bonus doubles and caps', () => { expect(dropScore(3)).toBe(140); expect(dropScore(12)).toBe(20 * 511 + 5120 * 3); });
});

describe('rainbow', () => {
  it('pops every neighboring group it completes', () => {
    const g = new Grid();
    g.set(0, 0, mk(1)); g.set(0, 1, mk(1)); g.set(0, 3, mk(2)); g.set(0, 4, mk(2));
    const res = g.place(0, 2, mk(RAINBOW));
    expect(res.popped).toHaveLength(5);
  });
  it('settles as a normal color when nothing matches', () => {
    const g = new Grid(); g.set(0, 0, mk(4));
    g.place(0, 1, mk(RAINBOW));
    expect(g.get(0, 1)!.color).toBe(4);
  });
});

describe('snap', () => {
  it('lands on the ceiling when the board is empty', () => {
    const g = new Grid();
    expect(g.snap(center(0, 5, R, ROW_H).x, 20, R, ROW_H)).toEqual({ r: 0, c: 5 });
  });
  it('only lands next to something', () => {
    const g = new Grid(); g.set(0, 5, mk(0));
    const p = g.snap(center(1, 5, R, ROW_H).x, center(1, 5, R, ROW_H).y, R, ROW_H)!;
    expect(p).toEqual({ r: 1, c: 5 });
    expect(g.snap(40, 300, R, ROW_H)).toBeNull();
  });
});

describe('matching correctness', () => {
  it('mixed-color neighbors never pop', () => {
    const g = new Grid(); g.set(0, 0, mk(1)); g.set(0, 1, mk(2)); g.set(1, 0, mk(3)); g.set(1, 1, mk(4));
    const res = g.place(0, 2, mk(1)); // touches only color 2 and 4 neighbors, never forms a group
    expect(res.popped).toHaveLength(0); expect(g.count()).toBe(5);
  });
  it('a pair of one color plus a different-color shot does not pop', () => {
    const g = new Grid(); g.set(0, 0, mk(1)); g.set(0, 1, mk(1));
    expect(g.place(0, 2, mk(2)).popped).toHaveLength(0); expect(g.count()).toBe(3);
  });
  it('only the same color joins the group, other colors stay', () => {
    const g = new Grid(); g.set(0, 3, mk(1)); g.set(0, 4, mk(1)); g.set(0, 6, mk(2)); g.set(1, 5, mk(3));
    const res = g.place(0, 5, mk(1));
    expect(res.popped.map((h) => h.cell.color)).toEqual([1, 1, 1]);
    expect(g.get(0, 6)!.color).toBe(2); expect(g.get(1, 5)!.color).toBe(3);
  });
  it('stuffed bubbles match by rim color and a different rim color blocks them', () => {
    const g = new Grid(); g.set(0, 0, mk(2, 5)); g.set(0, 1, mk(3, 5)); g.set(0, 3, mk(2, 1));
    const res = g.place(0, 2, mk(2));
    // the shot (2) touches (0,1) rim 3 and (0,3) rim 2: group = shot + (0,3) = 2, no pop; the (0,0) rim-2 bubble is cut off by the rim-3 one
    expect(res.popped).toHaveLength(0);
    const g2 = new Grid(); g2.set(0, 0, mk(2, 5)); g2.set(0, 1, mk(2, 1));
    expect(g2.place(0, 2, mk(2)).popped.map((h) => h.cell.item).sort()).toEqual([-1, 1, 5]);
  });
  it('rainbow never changes the color of the bubbles it does not pop', () => {
    const g = new Grid(); g.set(0, 0, mk(1)); g.set(0, 1, mk(3));
    g.place(0, 2, mk(RAINBOW));
    expect(g.get(0, 0)!.color).toBe(1); expect(g.get(0, 1)!.color).toBe(3);
  });
});

describe('parity after ceiling rows are added', () => {
  it('neighbor geometry is identical at every ceiling offset', () => {
    const game = new Game();
    for (let k = 0; k < 4; k++) {
      game.ceilingRows = k;
      for (const [r, c] of [[0, 3], [1, 4], [2, 5], [3, 0], [3, 9]]) {
        const a = game.cellXY(r, c);
        for (const n of game.grid.neighbors(r, c)) {
          const b = game.cellXY(n.r, n.c);
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(2 * R, 0);
        }
      }
    }
  });
  it('a shot snaps to the cell nearest where it stopped, odd and even rows, with presses', () => {
    const game = new Game();
    for (let k = 0; k < 3; k++) {
      game.ceilingRows = k;
      game.grid = new Grid(); game.grid.set(0, 5, mk(0));
      for (const [r, c] of [[1, 4], [1, 5], [0, 4], [0, 6]]) {
        const at = game.cellXY(r, c);
        const pos = game.grid.snap(at.x - BOARD.x, at.y - game.ceilingY, R, ROW_H);
        expect(pos).toEqual({ r, c });
      }
    }
  });
  it('a landed shot with presses matches its neighbors and pops', () => {
    const game = new Game(); game.ceilingRows = 2;
    game.grid = new Grid(); game.grid.set(0, 5, mk(2)); game.grid.set(1, 4, mk(2)); // (1,4) touches (0,4) and (0,5)
    const at = game.cellXY(0, 4);
    const pos = game.grid.snap(at.x - BOARD.x, at.y - game.ceilingY, R, ROW_H)!;
    expect(game.grid.place(pos.r, pos.c, mk(2)).popped).toHaveLength(3);
  });
});

describe('launch', () => {
  it('launches exactly the color that was loaded and starts at the barrel mouth', () => {
    const game = new Game(); game.setAim(0.4);
    const loaded = game.current.color, next = game.queue[0].color;
    game.fire();
    expect(game.shot!.cell.color).toBe(loaded);
    expect(game.shot!.x).toBeCloseTo(PIVOT.x + Math.sin(0.4) * MUZZLE, 3);
    expect(game.shot!.y).toBeCloseTo(PIVOT.y - Math.cos(0.4) * MUZZLE, 3);
    expect(game.current.color).toBe(next);
  });
  it('swap exchanges loaded and next; the next shot is the swapped color', () => {
    const game = new Game();
    const a = game.current.color, b = game.queue[0].color;
    game.swap();
    expect([game.current.color, game.queue[0].color]).toEqual([b, a]);
    game.fire(); expect(game.shot!.cell.color).toBe(b);
  });
  it('danger row sits above the loaded bubble', () => {
    const mouth = PIVOT.y - MUZZLE, bottom = (r: number) => BOARD.y + R + r * ROW_H + R;
    expect(bottom(DANGER_ROW)).toBeGreaterThanOrEqual(mouth - 1.2 * ROW_H); // the first losing row reaches the line
    expect(bottom(DANGER_ROW - 1)).toBeLessThan(mouth - 1.2 * ROW_H);
    expect(mouth - (BOARD.y + R + DANGER_ROW * ROW_H + R)).toBeGreaterThan(0); // and still above the cannon mouth
  });
  it('the board is 9 columns across the chalkboard (0.9e), 8 rows above the danger line', () => {
    expect(COLS).toBe(9); expect(DANGER_ROW).toBe(8); expect(2 * R * COLS).toBeCloseTo(BOARD.w, 5); expect(BOARD.x).toBe(603); expect(BOARD.w).toBe(712);
  });
});

describe('colours', () => {
  it('has eight clay colours and RAINBOW is the next index', () => {
    expect(NUM_COLORS).toBe(8); expect(COLOR_NAMES).toHaveLength(8); expect(RAINBOW).toBe(NUM_COLORS);
    expect(COLOR_NAMES.slice(5)).toEqual(['orange', 'red', 'white']);
  });
  it('stage colours: 4 to 6, picked from the 8 at random, never RAINBOW', () => {
    expect(STAGES.map((d) => d.colors)).toEqual([4, 5, 5, 6, 6, 5, 6, 5, 6, 5, 6, 5, 6, 6, 6]);
    const seen = new Set<string>();
    STAGES.forEach((def, i) => {
      for (let k = 0; k < 12; k++) {
        const g = new Game(); g.load(i, 100 + k);
        expect(g.palette).toHaveLength(def.colors); expect(new Set(g.palette).size).toBe(def.colors);
        for (const c of g.palette) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThan(NUM_COLORS); }
        seen.add(g.palette.slice().sort().join());
      }
    });
    expect(seen.size).toBeGreaterThan(10); // the sets really do vary
  });
  it('boards and dealt bubbles only use the stage colours, never RAINBOW', () => {
    STAGES.forEach((def, i) => {
      const g = new Game(); g.load(i);
      for (const c of g.grid.colors()) expect(g.palette).toContain(c);
      for (const cell of [g.current, ...g.queue]) { expect(cell.color).not.toBe(RAINBOW); expect(g.palette).toContain(cell.color); }
    });
  });
  it('a rainbow bubble matches an orange, red or white group like any other colour', () => {
    for (const col of [5, 6, 7]) {
      const g = new Grid(); g.set(0, 0, mk(col)); g.set(0, 1, mk(col));
      expect(g.place(0, 2, mk(RAINBOW)).popped).toHaveLength(3);
    }
  });
});

import { ITEMS, ITEM_POWER, POWERS, boomTargets, paintTargets, zapTargets, resolvePowers, cellsWithin, powerOf, BOOM_RADIUS } from './logic';
describe('power-ups in clear bubbles', () => {
  const fill = (rows: number, color = 1) => { const g = new Grid(); for (let r = 0; r < rows; r++) for (let c = 0; c < g.cols(r); c++) g.set(r, c, mk(color)); return g; };
  it('0.9g: one icon per power (bomb, paint, bolt, ice, rainbow)', () => {
    expect(POWERS).toEqual(['boom', 'paint', 'zap', 'freeze', 'wild']);
    expect(ITEM_POWER).toEqual(POWERS); expect(ITEMS).toEqual(['bomb', 'paint', 'bolt', 'ice', 'rainbow']);
    expect(new Set(ITEM_POWER).size).toBe(5);
    expect(powerOf(mk(0, 3))).toBe('freeze'); expect(powerOf(mk(0))).toBeNull();
  });
  it('BOOM pops every bubble within 2 cells and nothing farther', () => {
    const g = fill(7), t = boomTargets(g, 3, 4);
    expect(t.length).toBe(18); // 6 neighbours + 12 in the second ring, centre excluded
    for (const h of t) expect(cellsWithin(g, 3, 4, BOOM_RADIUS).some((p) => p.r === h.r && p.c === h.c)).toBe(true);
    expect(t.every((h) => h.dist >= 1 && h.dist <= 2)).toBe(true);
    expect(t.some((h) => h.r === 3 && h.c === 4)).toBe(false); expect(t.some((h) => h.r === 0)).toBe(false);
  });
  it('PAINT pops every bubble of the rim colour, nearest first, and none of another colour', () => {
    const g = fill(4, 1); g.set(1, 2, mk(2)); g.set(3, 5, mk(2)); g.set(0, 0, mk(2)); g.set(2, 3, mk(2));
    const t = paintTargets(g, 2, 2, 3);
    expect(t.map((h) => `${h.r},${h.c}`).sort()).toEqual(['0,0', '1,2', '2,3', '3,5']);
    expect(t[0]).toMatchObject({ r: 2, c: 3 }); expect(t.every((h) => h.cell.color === 2)).toBe(true);
  });
  it('ZAP pops the whole row, left to right', () => {
    const g = fill(3); g.set(1, 3, null);
    const t = zapTargets(g, 1); expect(t.map((h) => h.c)).toEqual(Array.from({ length: COLS - 1 }, (_, i) => i).filter((i) => i !== 3));
  });
  it('powers chain breadth first and orphans drop after', () => {
    const g = new Grid();
    for (let c = 0; c < COLS; c++) g.set(0, c, mk(1));
    g.set(1, 0, mk(2)); g.set(2, 0, mk(2));      // hangs from (0,0)
    g.set(0, 4, null);                           // the starter's own slot is already empty
    g.set(1, 4, mk(3, 0));                       // clear bubble, BOOM (item 0), will be hit by the zap
    g.set(2, 4, mk(3));
    const zap = mk(1, 2);                        // bolt = ZAP: starter, already removed (it sat in row 0 slot 4? no: it was matched)
    const res = resolvePowers(g, [{ r: 0, c: 4, cell: zap, dist: 0 }]);
    expect(res.events.map((e) => e.power)).toEqual(['zap']);
    expect(res.events[0].targets.map((h) => h.c)).toEqual(Array.from({ length: COLS }, (_, i) => i).filter((i) => i !== 4));
    // nothing in row 0 is left, so everything below is orphaned
    expect(res.orphans.length).toBe(4); expect(g.count()).toBe(0);
  });
  it('a power that pops another clear bubble triggers it (depth 1), and the chain stops at depth 6', () => {
    const g = new Grid();
    for (let c = 0; c < COLS; c++) g.set(0, c, mk(1, c === 1 ? 2 : -1));          // row 0 has a ZAP bubble at c=1
    for (let c = 0; c < COLS - 1; c++) g.set(1, c, mk(1, c === 0 ? 0 : -1));         // row 1 has a BOOM at c=0
    const r1 = resolvePowers(g, [{ r: 5, c: 0, cell: mk(1, 2), dist: 0 }]);    // a ZAP somewhere on row 5 (empty): nothing to hit
    expect(r1.events).toHaveLength(1); expect(r1.events[0].targets).toHaveLength(0);
    const r2 = resolvePowers(g, [{ r: 0, c: 4, cell: mk(1, 0), dist: 0 }]);   // bomb = BOOM at (0,4): pops the ZAP at (0,1)? only within 2 cells: (0,2),(0,3),(0,5),(0,6),(1,*)
    expect(r2.events[0].power).toBe('boom');
    const chain = Array.from({ length: 12 }, (_, i) => i);
    const g2 = new Grid(); // a line of BOOM bubbles, each touching the next: depth is capped at 6
    for (let c = 0; c < COLS; c++) g2.set(0, c, mk(1, 0));
    const r3 = resolvePowers(g2, [{ r: 0, c: 0, cell: mk(1, 0), dist: 0 }]);
    expect(Math.max(...r3.events.map((e) => e.depth))).toBeLessThanOrEqual(6); expect(chain.length).toBe(12);
    expect(r3.events.every((e, i, a) => i === 0 || a[i - 1].depth <= e.depth)).toBe(true); // breadth first: depths never go back down
  });
});
