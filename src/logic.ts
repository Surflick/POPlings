// Pure board rules: no drawing, no timing. Unit-tested in logic.test.ts.
/** Columns in a wide row. The only place this number lives; the board's pixel width in layout.ts is 2 * R * COLS. */
export const COLS = 9; // 0.9e: 9 columns (was 11), so the balls are about 22% bigger (R 39.6 on the 712 px chalkboard)
export const MAX_ROWS = 24;
/** Clay colours in index order. RAINBOW sits right after them, so adding a colour moves it automatically. */
export const COLOR_NAMES = ['pink', 'yellow', 'teal', 'purple', 'lime', 'orange', 'red', 'white'];
export const NUM_COLORS = COLOR_NAMES.length;
export const RAINBOW = NUM_COLORS;

/** Icons that sit inside clear (power-up) bubbles, one per power, in POWERS order (assets/item_<name>.png). 0.9g: one readable icon per power
 *  (bomb = BOOM, paint can = PAINT, bolt = ZAP, ice cube = FREEZE, rainbow = WILD); was 8 junk items mapped round-robin onto 5 powers. */
export const ITEMS = ['bomb', 'paint', 'bolt', 'ice', 'rainbow'];
/** Neighbourhood junk flung out of popped solid balls (purely visual, assets/item_<name>.png). */
export const JUNK = ['mailbox', 'flamingo', 'casserole', 'gnome', 'hose', 'grill', 'trash', 'slipper'];

export interface Cell {
  color: number; // 0..NUM_COLORS-1, or RAINBOW
  item: number; // -1 = plain clay ball, 0..4 = clear bubble holding that power icon (ITEMS)
  bumpT: number; // seconds since last nudge (render-only wobble)
  bumpX: number;
  bumpY: number;
  /** 0.9g: a CHAMELEON ball (only ever in hand: loaded or next, never on the board). Its colour cycles through the board's colours while it waits;
   *  the value is its clock offset in seconds. Firing fixes `color` to what it shows at that instant (Game.fire). Not the RAINBOW wild ball. */
  cham?: number;
}
export const mk = (color: number, item = -1): Cell => ({ color, item, bumpT: 9, bumpX: 0, bumpY: 0 });

export interface Pos { r: number; c: number }
export interface Hit extends Pos { cell: Cell; dist: number }
export interface Result { popped: Hit[]; dropped: Hit[] }

export const colsIn = (r: number) => (r % 2 === 0 ? COLS : COLS - 1);

/** Center of a cell relative to the board's top-left, for bubble radius R and row height rowH. */
export const center = (r: number, c: number, R: number, rowH: number, flip = 0) => ({
  x: R + c * 2 * R + ((r + flip) % 2 === 1 ? R : 0),
  y: R + r * rowH,
});

export class Grid {
  /** Row parity offset. Pushing a row in at the top flips it, so every bubble keeps its half-bubble offset while its row index goes up by one. */
  flip = 0;
  cells: (Cell | null)[][] = Array.from({ length: MAX_ROWS }, () => Array<Cell | null>(COLS).fill(null));

  /** Columns in row r: even-parity rows are the wide ones. */
  cols(r: number) { return (r + this.flip) % 2 === 0 ? COLS : COLS - 1; }
  inside(r: number, c: number) { return r >= 0 && r < MAX_ROWS && c >= 0 && c < this.cols(r); }

  /** Push a brand-new top row in and shift everything down one row. `make(cols)` returns the new row's cells. */
  pushRow(make: (cols: number) => (Cell | null)[]) {
    this.flip = 1 - this.flip;
    const row = Array<Cell | null>(COLS).fill(null), made = make(this.cols(0));
    made.forEach((cell, c) => { if (c < this.cols(0)) row[c] = cell; });
    this.cells.unshift(row); this.cells.pop();
  }
  get(r: number, c: number) { return this.inside(r, c) ? this.cells[r][c] : null; }
  set(r: number, c: number, cell: Cell | null) { this.cells[r][c] = cell; }

  neighbors(r: number, c: number): Pos[] {
    const d = (r + this.flip) % 2 === 0 ? -1 : 0; // even rows sit half a bubble left of odd rows
    return [
      { r, c: c - 1 }, { r, c: c + 1 },
      { r: r - 1, c: c + d }, { r: r - 1, c: c + d + 1 },
      { r: r + 1, c: c + d }, { r: r + 1, c: c + d + 1 },
    ].filter((p) => this.inside(p.r, p.c));
  }

  /** Connected cells of `color`, starting at (r,c) whatever its own color is. */
  group(r: number, c: number, color: number): Hit[] {
    const start = this.get(r, c);
    if (!start) return [];
    const seen = new Set<string>([`${r},${c}`]);
    const out: Hit[] = [{ r, c, cell: start, dist: 0 }];
    for (let i = 0; i < out.length; i++) {
      for (const n of this.neighbors(out[i].r, out[i].c)) {
        const k = `${n.r},${n.c}`;
        const cell = this.get(n.r, n.c);
        if (cell && cell.color === color && !seen.has(k)) {
          seen.add(k);
          out.push({ ...n, cell, dist: out[i].dist + 1 });
        }
      }
    }
    return out;
  }

  /** Every bubble that is no longer connected to the ceiling (row 0). */
  floating(): Hit[] {
    const seen = new Set<string>();
    const queue: Pos[] = [];
    for (let c = 0; c < this.cols(0); c++) if (this.cells[0][c]) { seen.add(`0,${c}`); queue.push({ r: 0, c }); }
    for (let i = 0; i < queue.length; i++) {
      for (const n of this.neighbors(queue[i].r, queue[i].c)) {
        const k = `${n.r},${n.c}`;
        if (this.get(n.r, n.c) && !seen.has(k)) { seen.add(k); queue.push(n); }
      }
    }
    const out: Hit[] = [];
    this.each((r, c, cell) => { if (!seen.has(`${r},${c}`)) out.push({ r, c, cell, dist: 0 }); });
    return out;
  }

  each(fn: (r: number, c: number, cell: Cell) => void) {
    for (let r = 0; r < MAX_ROWS; r++) for (let c = 0; c < this.cols(r); c++) { const cell = this.cells[r][c]; if (cell) fn(r, c, cell); }
  }
  count() { let n = 0; this.each(() => n++); return n; }
  colors() { const s = new Set<number>(); this.each((_r, _c, cell) => { if (cell.color !== RAINBOW) s.add(cell.color); }); return [...s].sort((a, b) => a - b); }
  lowestRow() { let low = -1; this.each((r) => { if (r > low) low = r; }); return low; }

  /** Put a bubble on the board and resolve it: matches of 3+ pop, then anything left hanging drops. */
  place(r: number, c: number, cell: Cell, opts: { blast?: boolean } = {}): Result {
    this.set(r, c, cell);
    const rainbow = cell.color === RAINBOW;
    let popped: Hit[] = [];
    if (cell.color === RAINBOW) {
      // A rainbow glob joins every neighboring color group that reaches 3 with it.
      const seen = new Set<string>();
      const colors = new Set(this.neighbors(r, c).map((n) => this.get(n.r, n.c)?.color).filter((x): x is number => x !== undefined && x !== RAINBOW));
      for (const col of colors) {
        const g = this.group(r, c, col);
        if (g.length >= 3) for (const h of g) { const k = `${h.r},${h.c}`; if (!seen.has(k)) { seen.add(k); popped.push(h); } }
      }
      if (popped.length === 0 && !opts.blast) cell.color = [...colors][0] ?? this.colors()[0] ?? 0; // no match: it settles as a normal color
    } else {
      const g = this.group(r, c, cell.color);
      if (g.length >= 3) popped = g;
    }
    if (opts.blast && rainbow) {
      // Frenzy blast: the rainbow glob also pops every bubble in the six cells around where it landed, and itself.
      const seen = new Set(popped.map((h) => `${h.r},${h.c}`));
      const add = (h: Hit) => { const k = `${h.r},${h.c}`; if (!seen.has(k)) { seen.add(k); popped.push(h); } };
      add({ r, c, cell, dist: 0 });
      for (const n of this.neighbors(r, c)) { const nc = this.get(n.r, n.c); if (nc) add({ ...n, cell: nc, dist: 1 }); }
    }
    for (const h of popped) this.set(h.r, h.c, null);
    const dropped = popped.length ? this.floating() : [];
    for (const h of dropped) this.set(h.r, h.c, null);
    return { popped, dropped };
  }

  /** Nearest free cell to a board-space point that touches the ceiling or another bubble. */
  snap(x: number, y: number, R: number, rowH: number): Pos | null {
    const approx = Math.round((y - R) / rowH);
    let best: Pos | null = null, bestD = Infinity;
    for (let r = Math.max(0, approx - 2); r <= Math.min(MAX_ROWS - 1, approx + 2); r++) {
      for (let c = 0; c < this.cols(r); c++) {
        if (this.cells[r][c]) continue;
        if (r !== 0 && !this.neighbors(r, c).some((n) => this.get(n.r, n.c))) continue;
        const p = center(r, c, R, rowH, this.flip);
        const d = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (d < bestD) { bestD = d; best = { r, c }; }
      }
    }
    return best;
  }
}

/** Drop bonus: 20, 40, 80… doubling per bubble in one drop, each capped at 5,120. */
export const dropScore = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Math.min(5120, 20 * 2 ** i); return s; };

/** Hard limits so one lucky shot cannot run away (an old Frenzy shot once scored 82,000). */
export const DROP_BONUS_CAP = 10000, SHOT_SCORE_CAP = 15000;
/** Score for one landed shot: 10 per popped bubble and the capped orphan-drop bonus, both times the multiplier, plus 100 per freed item. */
export const shotScore = (popped: number, dropped: number, mult: number, items = 0) =>
  Math.min(SHOT_SCORE_CAP, popped * 10 * mult + Math.min(DROP_BONUS_CAP, dropScore(dropped) * mult) + items * 100);

// ---- fair dealing ------------------------------------------------------------------------------------

/** Empty cells that a shot coming from below can reach: the empty space under the board, flooded through empty cells. */
export function openCells(grid: Grid): Set<string> {
  const seen = new Set<string>(), queue: Pos[] = [];
  const start = Math.min(MAX_ROWS - 1, grid.lowestRow() + 1);
  for (let c = 0; c < grid.cols(start); c++) { seen.add(`${start},${c}`); queue.push({ r: start, c }); }
  for (let i = 0; i < queue.length; i++) {
    for (const n of grid.neighbors(queue[i].r, queue[i].c)) {
      const k = `${n.r},${n.c}`;
      if (!grid.get(n.r, n.c) && !seen.has(k)) { seen.add(k); queue.push(n); }
    }
  }
  return seen;
}

/**
 * Same-colour groups of 2+ that touch an open empty cell, so one ball of that colour would pop them ("bottom-exposed").
 * Returns one entry per group (RAINBOW cells never count).
 */
export function exposedPairs(grid: Grid): { color: number; cells: Pos[] }[] {
  const open = openCells(grid), done = new Set<string>(), out: { color: number; cells: Pos[] }[] = [];
  grid.each((r, c, cell) => {
    if (cell.color === RAINBOW || done.has(`${r},${c}`)) return;
    const g = grid.group(r, c, cell.color);
    for (const h of g) done.add(`${h.r},${h.c}`);
    if (g.length < 2) return;
    if (g.some((h) => grid.neighbors(h.r, h.c).some((n) => !grid.get(n.r, n.c) && open.has(`${n.r},${n.c}`)))) out.push({ color: cell.color, cells: g.map(({ r: rr, c: cc }) => ({ r: rr, c: cc })) });
  });
  return out;
}

/** Shots in a row with no pop before the dealer shows a little mercy, and the chance that mercy ball matches a bottom-exposed pair. */
export const MERCY_AFTER = 4, MERCY_CHANCE = 0.5, MAX_SAME_IN_A_ROW = 3;

export interface DealOpts { dry: number; recent: number[] }

/**
 * Pick the colour of the next ball. Uniform among the colours still on the board: no looking at what the player needs.
 * Only exception: after MERCY_AFTER shots in a row without a pop, a 50% chance the ball matches a bottom-exposed pair.
 * Never more than MAX_SAME_IN_A_ROW of one colour in a row unless it is the only colour left.
 */
export function dealColor(grid: Grid, rand: () => number, o: DealOpts): number {
  const colors = grid.colors();
  if (!colors.length) return 0;
  const tail = o.recent.slice(-MAX_SAME_IN_A_ROW), banned = tail.length === MAX_SAME_IN_A_ROW && tail.every((x) => x === tail[0]) ? tail[0] : -1;
  const pool = colors.filter((c) => c !== banned), allowed = pool.length ? pool : colors;
  if (o.dry >= MERCY_AFTER && rand() < MERCY_CHANCE) {
    const wanted = [...new Set(exposedPairs(grid).map((p) => p.color))].filter((c) => allowed.includes(c));
    if (wanted.length) return wanted[Math.floor(rand() * wanted.length)];
  }
  return allowed[Math.floor(rand() * allowed.length)];
}

/**
 * 0.9g CHAMELEON ball colour at its clock `t` (seconds): it shows each colour of `cycle` for `step` s, the last `fade` s of each cross-fading into the next.
 * `from`/`to`/`k` (0..1) are for drawing; `shown` is the colour it counts as if fired now (it switches halfway through the fade).
 */
export function chamAt(cycle: number[], t: number, step: number, fade: number): { from: number; to: number; k: number; shown: number; i: number } {
  const n = cycle.length;
  if (!n) return { from: 0, to: 0, k: 0, shown: 0, i: 0 };
  const u = (((t / step) % n) + n) % n, i = Math.min(n - 1, Math.floor(u)), f = (u - i) * step; // seconds into this colour
  const k = f > step - fade ? Math.min(1, (f - (step - fade)) / fade) : 0;
  const from = cycle[i], to = cycle[(i + 1) % n];
  return { from, to, k, shown: k >= 0.5 ? to : from, i };
}

// ---- power-ups in clear bubbles ------------------------------------------------------------------------------------------------
// A clear (stuffed) bubble that is popped or dropped triggers the power of the item inside it.

export type Power = 'boom' | 'paint' | 'zap' | 'freeze' | 'wild';
export const POWERS: Power[] = ['boom', 'paint', 'zap', 'freeze', 'wild'];
/** THE mapping table: item icon -> power, one icon per power (0.9g): bomb BOOM, paint PAINT, bolt ZAP, ice FREEZE, rainbow WILD. */
export const ITEM_POWER: Power[] = ['boom', 'paint', 'zap', 'freeze', 'wild'];
export const POWER_TEXT: Record<Power, string> = { boom: 'BOOM!', paint: 'PAINT!', zap: 'ZAP!', freeze: 'FREEZE!', wild: 'WILD!' };
export const BOOM_RADIUS = 2, POWER_MAX_DEPTH = 6, FREEZE_SHOTS = 4, WILD_SHOTS = 3;
/** 0.9g: with the row timer (game.ts ROW_MODE 'timer') FREEZE stops the row clock for this many seconds (stacks); FREEZE_SHOTS is the old shot-mode meaning. */
export const FREEZE_SECS = 8;
export const powerOf = (cell: Cell): Power | null => (cell.item >= 0 ? ITEM_POWER[cell.item] ?? null : null);

/** Hex-grid distance (in cells) from (r,c) to every cell within `n` steps, empty or not. */
export function cellsWithin(grid: Grid, r: number, c: number, n: number): (Pos & { dist: number })[] {
  const seen = new Map<string, number>([[`${r},${c}`, 0]]);
  const out: (Pos & { dist: number })[] = [{ r, c, dist: 0 }];
  for (let i = 0; i < out.length; i++) {
    if (out[i].dist >= n) continue;
    for (const nb of grid.neighbors(out[i].r, out[i].c)) {
      const k = `${nb.r},${nb.c}`;
      if (!seen.has(k)) { seen.set(k, out[i].dist + 1); out.push({ ...nb, dist: out[i].dist + 1 }); }
    }
  }
  return out;
}

const hit = (grid: Grid, r: number, c: number, dist: number): Hit | null => { const cell = grid.get(r, c); return cell ? { r, c, cell, dist } : null; };
/** BOOM: every bubble within 2 cells of (r,c) (not counting (r,c) itself), nearest first. */
export function boomTargets(grid: Grid, r: number, c: number): Hit[] {
  return cellsWithin(grid, r, c, BOOM_RADIUS).filter((p) => p.dist > 0).map((p) => hit(grid, p.r, p.c, p.dist)).filter((h): h is Hit => !!h);
}
/** PAINT: every bubble of `color` on the board, as a wave outward from (r,c) (ties left to right). */
export function paintTargets(grid: Grid, color: number, r: number, c: number): Hit[] {
  const out: Hit[] = [], o = center(r, c, 1, Math.sqrt(3), grid.flip);
  grid.each((rr, cc, cell) => { if (cell.color === color && color !== RAINBOW) out.push({ r: rr, c: cc, cell, dist: 0 }); });
  const d = (h: Hit) => { const p = center(h.r, h.c, 1, Math.sqrt(3), grid.flip); return Math.hypot(p.x - o.x, p.y - o.y); };
  out.sort((a, b) => d(a) - d(b) || a.c - b.c);
  out.forEach((h, i) => { h.dist = i; });
  return out;
}
/** ZAP: the whole row r, left to right. */
export function zapTargets(grid: Grid, r: number): Hit[] {
  const out: Hit[] = [];
  for (let c = 0; c < grid.cols(r); c++) { const h = hit(grid, r, c, out.length); if (h) out.push(h); }
  return out;
}

export interface PowerEvent { power: Power; item: number; color: number; at: Pos; depth: number; targets: Hit[] }
/**
 * Resolve the powers of clear bubbles that were just popped or dropped (`starters`, already removed from the grid), breadth first.
 * Each event removes its targets from the grid; a target that is itself a clear bubble queues its own event one level deeper (max `maxDepth`).
 * freeze / wild events have no targets. Afterwards anything left hanging is returned as `orphans` (and removed).
 */
export function resolvePowers(grid: Grid, starters: Hit[], maxDepth = POWER_MAX_DEPTH): { events: PowerEvent[]; orphans: Hit[] } {
  const events: PowerEvent[] = [];
  const queue = starters.filter((h) => powerOf(h.cell)).map((h) => ({ h, depth: 0 }));
  for (let i = 0; i < queue.length; i++) {
    const { h, depth } = queue[i], power = powerOf(h.cell)!;
    let targets: Hit[] = [];
    if (power === 'boom') targets = boomTargets(grid, h.r, h.c);
    else if (power === 'paint') targets = paintTargets(grid, h.cell.color, h.r, h.c);
    else if (power === 'zap') targets = zapTargets(grid, h.r);
    for (const t of targets) { grid.set(t.r, t.c, null); if (powerOf(t.cell) && depth + 1 <= maxDepth) queue.push({ h: t, depth: depth + 1 }); }
    events.push({ power, item: h.cell.item, color: h.cell.color, at: { r: h.r, c: h.c }, depth, targets });
  }
  const orphans = events.some((e) => e.targets.length) ? grid.floating() : [];
  for (const o of orphans) grid.set(o.r, o.c, null);
  return { events, orphans };
}
