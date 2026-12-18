// Game state and timing. Uses the pure rules in logic.ts; render.ts only reads this.
import { Grid, mk, COLS, MAX_ROWS, RAINBOW, COLOR_NAMES, NUM_COLORS, ITEMS, JUNK, center, shotScore, dealColor, resolvePowers, powerOf, POWER_TEXT, FREEZE_SHOTS, FREEZE_SECS, WILD_SHOTS, chamAt, type Cell, type Result, type Hit, type Power, type PowerEvent } from './logic';
import { LAYOUT } from './layout';
import { growOf, startSize, filmedBall, Delivery, DCLIPS, D_SOUND, chooseKind, newBall, planLegs, stepBall, releaseSecs, RELIEF_DELAY, type DKind, type DBall, type DEvents } from './delivery';
import { LAYOUTS, buildLayout, pickColors, pickLayout } from './layouts';

// Screen positions all come from LAYOUT (layout.ts). Re-exported here under the old names.
export const { W, H, R } = LAYOUT;
export const ROW_H = LAYOUT.ROW_H; // rows are exactly one hex step apart
export const BOARD = LAYOUT.board;
export const MUZZLE = LAYOUT.muzzle;
export const PIVOT = LAYOUT.pivot;
// first row whose bottom edge reaches the danger line (1.2 rows above the barrel mouth): a bubble settling here loses the stage. 0.9e (9 columns, R 39.56): 8 (rows 0..7 fit; was 11)
export const DANGER_ROW = Math.ceil((LAYOUT.dangerY - BOARD.y - 2 * R) / ROW_H);
export const MAX_AIM = (78 * Math.PI) / 180;
export const SHOT_SPEED = 1750;
export const LAUNCH_HOLD = 0.16; // the launch bulge takes this long to travel from the cannon's base to its mouth
export { COLOR_NAMES, NUM_COLORS, ITEMS, JUNK };
/** The small wet splat (assets/clips/popv_paint / popv_ooze.webp, tinted to the ball colour in render.ts): only used for pops beyond the goo cap. */
export type PopStyle = 'paint' | 'ooze';
/** The small splat is drawn so its body is about 2.4x the ball's diameter (the clip's ball is 114 atlas px, its splat body about 1.7x that, so the clip is scaled 1.3x the ball-to-bubble mapping). */
export const POP_STYLE_SCALE = 1.3;
/** 0.9g: a popped bubble bursts into hard-edged clay goo pieces moved by code (src/goo.ts, drawn in render.ts). `GooKind` = the pop's look: the core piece type
 *  (splat / sag / crown) for a normal pop, or the role 'glitter' / 'ring'. */
export type GooKind = string;
export const GOO_CAP = 400; // 0.9g: every pop gets goo (goo.ts caps the PIECES alive instead, GOO.MAX); the small splat fallback below only past this
export const GOO_STAGGER = 0.035; // seconds between neighbours of a chain, from the hit bubble outward
export const GOO_JITTER = 0.09; // 0.9f: each pop after the first waits a further random 0..90 ms, so a chain ripples instead of firing in lockstep
export const GOO_ROT = (8 * Math.PI) / 180, GOO_SIZE: [number, number] = [0.9, 1.1]; // 0.9f: per pop a random tilt of up to +-8 degrees and size 0.9..1.1
export const GOO_GLITTER_FRENZY = 0.3; // chance that a Frenzy pop plays the glitter clip
/** The look pool by role (0.9g: normal = the core piece type of src/goo.ts, with pick weights).
 *  normal: name -> pick weight (any pop); glitter: 6+ chains and Frenzy; ring: clear bubbles, the x3 rise and the stage's last ball. */
export const GOO_POOL: { normal: Record<string, number>; glitter: string[]; ring: string[] } = { normal: { splat: 2, sag: 1.2, crown: 0.7 }, glitter: ['glitter'], ring: ['ring'] };
/** 0.9g: seconds a pop record stays in `pops` after it starts (its pieces live on in goo.ts until they leave the screen); used to keep neighbours' looks apart. */
export const GOO_DUR: Record<GooKind, number> = { splat: 0.7, sag: 0.7, crown: 0.7, glitter: 0.7, ring: 0.7 };
/** One pop's look: which clip, mirrored or not, tilt (radians) and size factor. */
export interface GooLook { goo: GooKind; flip: boolean; rot: number; size: number }
export const POWER_ZOOM = 0.28, POWER_ZOOM_QUICK = 0.18; // 0.9g: seconds the power icon takes to burst out of its bubble toward the viewer before the effect fires (QUICK: a power already seen this stage)
/** 0.9g: the first time each power fires in a save file, its caption stays up this much longer (not blocking play). */
export const POWER_FIRST_HOLD = 1.8;
const SEEN_KEY = 'poplings.powersSeen'; // powers this save has already seen fire (localStorage; absent in tests -> always "first")
const seenPowers = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')); } catch { return new Set(); } };
const markSeen = (p: string) => { try { const s = seenPowers(); s.add(p); localStorage.setItem(SEEN_KEY, JSON.stringify([...s])); } catch { /* no storage */ } };
/** Sound per power when it fires (existing sounds; see BUILD-LOG 0.9g for the ones we would like instead). */
const POWER_SOUND: Record<Power, { name: string; rate?: number; volume?: number }> = {
  boom: { name: 'frenzy_blast', rate: 0.85 }, paint: { name: 'ball_splat_land', rate: 0.8 }, zap: { name: 'scn_zap', volume: 1 }, freeze: { name: 'pop_glitter', rate: 1.45 }, wild: { name: 'combo_up', rate: 1.5 },
};
export const FLING_CHANCE = 1 / 3, FLING_SCALE = 0.45; // a popped solid ball flings out a small item this often, at this fraction of the item sprite's usual size

// Colour indices: 0 pink, 1 yellow, 2 teal, 3 purple, 4 lime, 5 orange, 6 red, 7 white.
// Each stage starts with START_ROWS rows from a hand-designed layout (layouts.ts) and `colors` colours picked at random from the 8 (stage 1: 4, stages 2-3: 5, stages 4-5: 6).
// There is no shot budget: the only way to lose is a bubble crossing the danger line.
export const START_ROWS = 4; // 0.9e: 4 (was 5). Only 8 rows fit above the danger line on the 9-column board; 5 start rows left the greedy bot 3 rows of room (stage 1 won 53%)

// ==== 0.9g STAGE RULES: every tuning number of rows, colours and the chameleon ball lives in this block ==========================================
/** How new rows arrive. 'timer' (0.9g): when the row clock runs out (seconds, faster as the stage goes on). 'shots' (up to 0.9f): every `pressEvery` counted shots. */
export const ROW_MODE: 'timer' | 'shots' = 'timer';
/** The last this-many seconds of the row clock are shouted: DROP IN n grows, turns red and punches once per second with a tick; row 0 trembles in the last second. */
export const ROW_WARN_SECS = 3;
/** CHAMELEON ball: seconds it shows each colour, the cross-fade at the end of each, never in a stage's first CHAM_SAFE_DEALS deals, at least CHAM_GAP deals between two. */
export const CHAM_STEP = 0.7, CHAM_FADE = 0.22, CHAM_SAFE_DEALS = 6, CHAM_GAP = 8;
export interface StageDef {
  /** rows still to come after the starting rows; the stage is won when the reserve is empty and the board is clear */
  reserve: number;
  /** colours at the start (the start layout's slots) */
  colors: 4 | 5 | 6;
  /** chance per new bubble of being a clear (power-up) bubble */
  stuffed: number;
  /** 'shots' mode only: a new row every this many counted shots (hit or miss) */
  pressEvery: number;
  /** 'timer' mode: seconds on the row clock for the first push -> the last push of the reserve, straight line by rows already pushed. The second number is the floor. */
  rowSecs: [number, number];
  /** a colour not yet in the palette joins when this fraction of the reserve has been pushed (it rides in on that row); -1 = never */
  newColorAt: number;
  /** chance per dealt ball of a CHAMELEON ball (after the first CHAM_SAFE_DEALS deals, CHAM_GAP apart) */
  cham: number;
}
/** Difficulty (chosen on the level picker or in settings, src/ui/progress.ts): scales each stage's rules. NORMAL is the tuned game. */
export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard'];
export const DIFF: Record<Difficulty, { secs: number; reserve: number; press: number; cham: number; stuffed: number; newColor: boolean; colors: number }> = {
  easy: { secs: 1.8, reserve: -3, press: 3, cham: 0, stuffed: 1.8, newColor: false, colors: -1 },   // one colour fewer, much more time per row, fewer rows, no chameleons, no colour joining, more power-ups
  normal: { secs: 1, reserve: 0, press: 0, cham: 1, stuffed: 1, newColor: true, colors: 0 },
  hard: { secs: 0.75, reserve: 2, press: -1, cham: 1.6, stuffed: 0.75, newColor: true, colors: 0 },
};
export function stageDef(stage: number, d: Difficulty = 'normal'): StageDef {
  const b = STAGES[stage % STAGES.length], k = DIFF[d];
  return { ...b, colors: Math.max(4, b.colors + k.colors) as StageDef['colors'], reserve: Math.max(4, b.reserve + k.reserve), pressEvery: Math.max(3, b.pressEvery + k.press), rowSecs: [b.rowSecs[0] * k.secs, b.rowSecs[1] * k.secs], cham: b.cham * k.cham, stuffed: Math.min(0.3, b.stuffed * k.stuffed), newColorAt: k.newColor ? b.newColorAt : -1 };
}
export const STAGES: StageDef[] = [ // 0.9g tuning (tools/sim.ts, greedy bot at 1.6..2.2 s a shot): see BUILD-LOG 0.9g (rules)
  { reserve: 12, colors: 4, stuffed: 0.093, pressEvery: 5, rowSecs: [16, 10], newColorAt: 0.6, cham: 0.06 },
  { reserve: 11, colors: 5, stuffed: 0.1, pressEvery: 6, rowSecs: [15, 9.5], newColorAt: 0.75, cham: 0.05 },
  { reserve: 13, colors: 5, stuffed: 0.11, pressEvery: 5, rowSecs: [13, 8.5], newColorAt: 0.4, cham: 0.05 },
  { reserve: 12, colors: 6, stuffed: 0.12, pressEvery: 6, rowSecs: [15, 9], newColorAt: 0.8, cham: 0.05 },
  { reserve: 14, colors: 6, stuffed: 0.124, pressEvery: 6, rowSecs: [12, 7.5], newColorAt: 0.4, cham: 0.05 },
  // levels 6-15 (worlds.ts): easier and harder ones take turns, the Arcade boss is the longest
  { reserve: 12, colors: 5, stuffed: 0.12, pressEvery: 5, rowSecs: [13, 8.5], newColorAt: 0.5, cham: 0.06 },
  { reserve: 13, colors: 6, stuffed: 0.124, pressEvery: 6, rowSecs: [14, 8.5], newColorAt: 0.6, cham: 0.05 },
  { reserve: 14, colors: 5, stuffed: 0.12, pressEvery: 5, rowSecs: [12.5, 8], newColorAt: 0.4, cham: 0.06 },
  { reserve: 13, colors: 6, stuffed: 0.124, pressEvery: 6, rowSecs: [13, 8], newColorAt: 0.5, cham: 0.05 },
  { reserve: 15, colors: 5, stuffed: 0.13, pressEvery: 5, rowSecs: [12, 8], newColorAt: 0.5, cham: 0.06 },
  { reserve: 14, colors: 6, stuffed: 0.13, pressEvery: 6, rowSecs: [13, 8], newColorAt: 0.5, cham: 0.06 },
  { reserve: 15, colors: 5, stuffed: 0.13, pressEvery: 5, rowSecs: [12, 7.5], newColorAt: 0.4, cham: 0.06 },
  { reserve: 14, colors: 6, stuffed: 0.135, pressEvery: 6, rowSecs: [12.5, 7.5], newColorAt: 0.5, cham: 0.06 },
  { reserve: 15, colors: 6, stuffed: 0.135, pressEvery: 6, rowSecs: [12.5, 7.5], newColorAt: 0.4, cham: 0.06 },
  { reserve: 18, colors: 6, stuffed: 0.14, pressEvery: 6, rowSecs: [12.5, 7.5], newColorAt: 0.4, cham: 0.06 },
];
/** Clay colour of each ball colour for clay text (NEW COLOUR! is drawn in the new colour). */
export const COLOR_TEXT = ['#ff8fc8', '#ffe14a', '#4fe0d0', '#c08aff', '#a8f070', '#ffa04a', '#ff5a4a', '#ffffff'];
export const MISS_PRESS = 3; // shots mode: this many misses in a row also push a new row early (and reset the shot counter)
/** Timer mode: misses in a row that push a row early (and restart the row clock); 0 = off (rows come only on the clock, or at once when the board is cleared). */
export const TIMER_MISS_PRESS = 0;
// ==== end of the 0.9g stage rules block ===========================================================================================================

// `stuffed` = chance per bubble of being a clear (power-up) bubble (0.9e: raised x1.24 with 9 columns so a row of 8.5 bubbles carries as many as a row of 10.5 did); CLEAR_GUARANTEE rows in a row without one force one into the next row.
export const CLEAR_GUARANTEE = 2;
export const FRENZY_SHOTS = 5, FRENZY_SCALE = 1.15; // free rainbow shots per Frenzy; pops are drawn this much larger during it
export const GAUGE_MAX_GAIN = 0.35; // most the Frenzy gauge can fill from a single shot
export const CLEAR_BONUS = 2000; // score for clearing the whole board (a new row is pushed in at once while rows remain in reserve)

function rng(seed: number) { // mulberry32: same seed, same board
  return () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** `hold`: seconds the ball is still travelling up inside the barrel (the cannon's launch bulge); it leaves the mouth when it reaches 0. */
export interface Shot { x: number; y: number; vx: number; vy: number; cell: Cell; bounces: number; hold: number; kind?: 'normal' | 'frenzy' | 'wild' }
/** t < 0: the bubble is still there (drawn as itself) until its pop starts. `goo` picks the tall goo clip (`flip` mirrors it, `rot` tilts it, `scale` includes its random size);
 *  without it `style`/`rot` pick the small splat. */
export interface PopFx { x: number; y: number; cell: Cell; t: number; scale: number; goo?: GooKind; flip?: boolean; style?: PopStyle; rot?: number }
export interface Faller { x: number; y: number; vx: number; vy: number; rot: number; vr: number; cell: Cell; wait?: number }
/** A small item flung out of a popped ball: arcs up, spins, falls off the bottom with gravity, fading. */
export interface Escapee { x: number; y: number; vx: number; vy: number; rot: number; vr: number; item: number; t: number; scale?: number }
/** A power-up's item sprite flying from its bubble to the board centre (t < 0 = waiting its turn). */
export interface ZoomFx {
  x: number; y: number; item: number; power: Power; t: number;
  /** 0.9g: the bubble's colour; seconds of the burst before the effect fires; how long the show draws (word + marks); how long the caption stays (longer the first time ever). */
  color: number; zoom: number; life: number; hold: number; first: boolean; quick: boolean;
  /** Each target: where it was, its colour, and its delay after the effect fires (the travelling flash / shockwave rings / paint wave). */
  hits: { x: number; y: number; d: number; color: number }[];
}
/** A sound request for audio.ts (main.ts drains this). `x` = screen x for panning, `rate` = pitch multiplier, `delay` in seconds. */
export interface Sfx { name: string; delay?: number; volume?: number; rate?: number; x?: number; group?: string; offset?: number }
/** Build 0.9d, draw-only effects of a delivery: a drip falling off a ball (t < 0: waiting, `follow` = sticks to the delivered ball until it drops), a tinted goo puddle under a landed ball (fades over PUDDLE_LIFE), and the small splat at Fizz's mouth. `color` = ball colour index (RAINBOW included). */
export interface Drip { x: number; y: number; vx: number; vy: number; t: number; life: number; size: number; color: number; follow?: boolean }
export interface Puddle { x: number; y: number; t: number; color: number; w: number }
export interface Burst { x: number; y: number; t: number; color: number; scale: number; rot: number }
export const PUDDLE_LIFE = 2;
export interface TextFx { x: number; y: number; str: string; t: number; life: number; size: number; color: string; punch: boolean }
const rnd = (a: number, b: number) => a + Math.random() * (b - a); // visual-only randomness: never touches the seeded stage stream

export class Game {
  grid = new Grid();
  stage = 0;
  /** 0.9f: 'menu' = title / level picker / settings over an empty board (src/ui/menu.ts): the clock runs (characters and scene idle), nothing else does. */
  state: 'play' | 'win' | 'lose' | 'paused' | 'menu' = 'play';
  ceilingRows = 0;
  aim = 0;
  maxAim = MAX_AIM; // narrowed at load time if the cannon clip covers a smaller arc
  muzzle = MUZZLE; // distance from the pivot to the cannon mouth, in px (fallback when no per-frame mouth table is loaded)
  /** Where the loaded ball sits for a given aim (the bore, on the barrel's own axis). render.ts installs the measured version; shots and the aim guide start here. */
  seatFn: ((aim: number) => { x: number; y: number }) | null = null;
  seatAt(aim: number = this.aim) { return this.seatFn ? this.seatFn(aim) : { x: PIVOT.x + Math.sin(aim) * this.muzzle, y: PIVOT.y - Math.cos(aim) * this.muzzle }; }
  current: Cell = mk(0);
  queue: Cell[] = [];
  shot: Shot | null = null;
  reserve = 0; // rows still to be pushed in
  score = 0;
  mult = 1;
  multUp = 9; // seconds since the multiplier last rose (render-only punch of the xN text)
  gauge = 0;
  frenzy = 0; // free rainbow shots left
  missStreak = 0;
  /** 0.9g: which rule pushes rows (ROW_MODE; a test may switch one game). */
  mode: 'timer' | 'shots' = ROW_MODE;
  difficulty: Difficulty = 'normal';
  /** This stage's rules at the chosen difficulty. */
  get def(): StageDef { return stageDef(this.stage, this.difficulty); }
  /** Misses in a row that push a row early (0 = never): MISS_PRESS in shots mode, TIMER_MISS_PRESS in timer mode. */
  get missPress() { return this.mode === 'shots' ? MISS_PRESS : TIMER_MISS_PRESS; }
  /** 0.9g timer mode: seconds left on the row clock; at 0 a row is owed (pushDue). Stops while paused, on the menus, in the tutorial (`hold`), during a power show (`lock`) and while FREEZE runs (`freezeT`). */
  rowClock = 0;
  freezeT = 0; // seconds of FREEZE left: the row clock is stopped
  hold = false; // set by main.ts while the tutorial runs: the row clock waits
  shotsFired = 0; // counted shots this stage (the SHOTS sign in timer mode)
  sinceTick = 9; // seconds since the last warning tick (3, 2, 1): render punches DROP IN on it
  private lastTick = 99;
  /** 0.9g: the colour that joined the palette mid-stage (-1 = none yet) and seconds since it did (the NEW COLOUR! moment). */
  newColor = -1; sinceNewColor = 9;
  private dealtN = 0; private lastCham = -99; // balls dealt this stage, and when the last chameleon was dealt
  shotsSincePush = 0; // counted shots (Frenzy shots are free and do not count) since the last row was pushed in
  pushDue = false; // a row is owed; it arrives once nothing is in flight or resolving
  dealt: number[] = []; // colours dealt recently, for the 3-in-a-row cap
  dry = 0; // shots in a row that popped nothing (the dealer's mercy counts these; unlike missStreak it is not reset by a miss-press)
  palette: number[] = []; // this stage's colours, picked at random at load; slot A of the start layout is palette[0]
  layoutIdx = -1; // which start layout this stage used (kept across load() so the next stage never repeats it)
  missPushed = false; // this shot's miss already pushed a row early and reset the counter, so it is not counted again
  recoilMul = 1; // 2 for a Frenzy shot
  pressOff = 0; // px: after a press the board eases down from this offset to 0 (draw-only)
  slide: 'fire' | 'swap' = 'fire'; sinceSlide = 9; // next-bubble slide into the cannon
  clearBonus = 0;
  time = 0;
  hitstop = 0;
  shake = 0;
  // timers that drive Pop and Fizz (seconds since the event)
  sinceFire = 9; sinceCheer = 9; sinceMiss = 9; sinceDrop = 9; sinceAimMove = 9; sinceInput = 0; sincePress = 9;
  pops: PopFx[] = []; fallers: Faller[] = []; escapees: Escapee[] = []; zooms: ZoomFx[] = []; texts: TextFx[] = [];
  powerCount: Partial<Record<Power, number>> = {}; // 0.9g: powers fired this stage (a repeat gets the quick show)
  gooRecent: GooKind[] = []; // the last few goo clips played (newest last): the next pop avoids the newest
  wild = 0; // the next this-many shots are rainbow balls (WILD power)
  // Build 0.9d: Fizz delivers the next ball (delivery.ts). `delivery` = his clip (null when idle), `dball` = the next ball once it is out (flying or on the ground spot), until it is loaded.
  delivery: Delivery | null = null; dball: DBall | null = null; wantDelivery = false; dhist: DKind[] = [];
  slideFrom: { x: number; y: number; s: number } = { x: LAYOUT.next.x, y: LAYOUT.next.y, s: LAYOUT.next.scale }; // where the loaded ball started its slide into the barrel
  drips: Drip[] = []; puddles: Puddle[] = []; bursts: Burst[] = [];
  sinceFreeze = 9; // seconds since a FREEZE power bumped the shot counter (render-only bounce)
  lock = 0; // seconds a power-up show is still running: no new shot, no row push, no win/lose until it is over
  sched: { t: number; fn: () => void }[] = []; // things that happen a moment from now (power effects); they wait out hit-stop
  private rowsSinceClear = 0; private wasDanger = false; private wasWarn = 99;
  /** Gameplay cues for the scene patches (render drains this): miss, missStreak2, missStreak3, push, drop4, mult2, mult3, multiplierReset, pop5, frenzyOn, frenzyOff, dangerOn, dangerOff, stageClear. */
  cues: string[] = [];
  /** Sound requests (main.ts drains this into audio.ts). */
  sfx: Sfx[] = [];
  say(name: string, o: Omit<Sfx, 'name'> = {}) { this.sfx.push({ name, ...o }); if (this.sfx.length > 300) this.sfx.shift(); }
  get rainbowLoaded() { return this.frenzy > 0 || this.wild > 0; }
  rand: () => number = Math.random; // the stage's seeded stream after load()

  constructor() { this.load(0); }

  /** 0.9f: the title / level screens: an empty board behind the menus, nothing in flight. `load()` starts a stage again. */
  toMenu() {
    this.state = 'menu'; this.grid = new Grid(); this.shot = null; this.delivery = null; this.dball = null; this.sched = []; this.lock = 0; this.frenzy = 0; this.wild = 0;
    this.pops = []; this.fallers = []; this.escapees = []; this.zooms = []; this.texts = []; this.drips = []; this.puddles = []; this.bursts = [];
    this.shake = 0; this.hitstop = 0; this.mult = 1; this.gauge = 0; this.score = 0;
    if (this.wasDanger) { this.wasDanger = false; this.cues.push('dangerOff'); this.say('danger_off'); }
  }

  /** Start a stage. `seed` picks the colours, the layout and the whole stream of rows and balls (random unless a test passes one). */
  load(stage: number, seed: number = Math.floor(Math.random() * 2 ** 31)) {
    this.stage = stage % STAGES.length;
    const def = this.def;
    this.rand = rng(seed);
    this.palette = pickColors([0, 1, 2, 3, 4, 5, 6, 7], def.colors, this.rand);
    this.layoutIdx = pickLayout(def.colors, this.layoutIdx, this.rand);
    this.grid = buildLayout(LAYOUTS[this.layoutIdx], this.palette, this.rand); // START_ROWS rows, flip 0
    Object.assign(this, { state: 'play', ceilingRows: 0, shot: null, reserve: def.reserve, mult: 1, gauge: 0, frenzy: 0, wild: 0, sinceFreeze: 9, lock: 0, sched: [], rowsSinceClear: 0, wasDanger: false, wasWarn: 99, missStreak: 0, hitstop: 0, shake: 0, shotsSincePush: 0, pushDue: false, pressOff: 0, sinceSlide: 9, clearBonus: 0, recoilMul: 1, dealt: [], dry: 0 });
    Object.assign(this, { rowClock: 0, freezeT: 0, shotsFired: 0, sinceTick: 9, lastTick: 99, newColor: -1, sinceNewColor: 9, dealtN: 0, lastCham: -99 });
    this.rowClock = this.rowInterval();
    this.score = 0; // 0.9f: every stage scores on its own (best score and stars per stage, src/ui/progress.ts); was reset only at stage 1
    this.pops = []; this.fallers = []; this.escapees = []; this.zooms = []; this.texts = []; this.cues = []; this.sfx = []; this.powerCount = {};
    this.say('stop_buildup'); // a restart may interrupt a delivery
    this.current = this.deal(); this.queue = [this.deal()];
    this.delivery = null; this.dball = null; this.wantDelivery = false; this.drips = []; this.puddles = []; this.bursts = [];
    this.startDelivery(); // the first queued ball is delivered at stage start
  }

  /** A fresh row of bubbles for the top: the stage colours, clumped a little, but never a group of 3+ of one colour (counting the rows already there). */
  private makeRow(cols: number, joins = -1): Cell[] {
    const def = this.def, pal = this.palette, row: Cell[] = [];
    // a scratch board as it will look once the row is in: the new row on top, the old rows one lower (Grid.pushRow has already flipped the parity)
    const t = new Grid(); t.flip = this.grid.flip; t.cells = [Array<Cell | null>(COLS).fill(null), ...this.grid.cells.slice(0, MAX_ROWS - 1)];
    for (let c = 0; c < cols; c++) {
      const near = t.neighbors(0, c).map((n) => t.get(n.r, n.c)).filter((x): x is Cell => !!x);
      const first = near.length && this.rand() < 0.35 ? near[Math.floor(this.rand() * near.length)].color : pal[Math.floor(this.rand() * pal.length)];
      const order = [first, ...pal.filter((x) => x !== first).sort(() => this.rand() - 0.5)];
      let color = order[order.length - 1];
      for (const k of order) { t.cells[0][c] = mk(k); const n = t.group(0, c, k).length; t.cells[0][c] = null; if (n < 3) { color = k; break; } }
      const cell = mk(color, this.rand() < def.stuffed ? Math.floor(this.rand() * ITEMS.length) : -1);
      t.cells[0][c] = cell; row.push(cell);
    }
    if (joins >= 0) { const o = Math.floor(this.rand() * (cols - 6)); for (let c = o; c < cols; c += 3) row[c].color = joins; } // 0.9g: the new colour rides in 3 times, 3 apart (singles: never a group of 3)
    if (row.some((cell) => cell.item >= 0)) this.rowsSinceClear = 0;
    else if (++this.rowsSinceClear > CLEAR_GUARANTEE) { row[Math.floor(this.rand() * cols)].item = Math.floor(this.rand() * ITEMS.length); this.rowsSinceClear = 0; } // never more than 2 plain rows in a row
    return row;
  }

  /** Fair deal (logic.ts dealColor): uniform over the colours still on the board; a little mercy only after 4 shots in a row without a pop. */
  private deal(): Cell {
    const color = dealColor(this.grid, this.rand, { dry: this.dry, recent: this.dealt });
    this.dealt.push(color); if (this.dealt.length > 8) this.dealt.shift();
    const n = this.dealtN++, cell = mk(color);
    // 0.9g: now and then a CHAMELEON ball (never among the first CHAM_SAFE_DEALS of a stage, at least CHAM_GAP deals apart). Its colour then cycles (updateCham).
    if (n >= CHAM_SAFE_DEALS && n - this.lastCham >= CHAM_GAP && this.rand() < this.def.cham) { this.lastCham = n; cell.cham = this.rand() * 10; }
    return cell;
  }

  /** 0.9g: the colours a chameleon ball cycles through: the colours on the board (so it never shows a useless one), else the palette. */
  get chamCycle() { const c = this.grid.colors(); return c.length ? c : this.palette.slice(); }
  /** 0.9g: what a chameleon ball shows right now (`from` -> `to` cross-fade by `k`; `shown` = the colour it is if fired now). */
  chamLook(cell: Cell) { return chamAt(this.chamCycle, this.time + (cell.cham ?? 0), CHAM_STEP, CHAM_FADE); }
  /** Keep the colour of the chameleon balls in hand equal to what they show, so the aim guide, Fizz's goo and swap all see the live colour. */
  private updateCham() { for (const cell of [this.current, ...this.queue]) if (cell.cham !== undefined) cell.color = this.chamLook(cell).shown; }

  /** 0.9g timer mode: seconds on the row clock for the next push, from rowSecs[0] (first push) down to rowSecs[1] (last push, the floor). */
  rowInterval() {
    const d = this.def, pushed = d.reserve - this.reserve, k = Math.min(1, Math.max(0, pushed / Math.max(1, d.reserve - 1)));
    return d.rowSecs[0] + (d.rowSecs[1] - d.rowSecs[0]) * k;
  }
  /** Whole seconds shown on DROP IN (timer mode). */
  get dropIn() { return Math.max(1, Math.ceil(this.rowClock - 1e-6)); }

  /** Board-space → screen-space center of a cell, including ceiling presses. */
  cellXY(r: number, c: number) {
    const p = center(r, c, R, ROW_H, this.grid.flip);
    return { x: BOARD.x + p.x, y: BOARD.y + p.y + this.ceilingRows * ROW_H };
  }
  get ceilingY() { return BOARD.y + this.ceilingRows * ROW_H; }
  /** Any bubble within LAYOUT.dangerNear rows of the danger line: both characters panic and stay panicking. */
  get danger() { return this.grid.count() > 0 && this.grid.lowestRow() + this.ceilingRows >= DANGER_ROW - LAYOUT.dangerNear; }
  /** Counted shots left before the next row is pushed in (1 = the next shot is the last before it). */
  get shotsToPush() { return this.def.pressEvery - this.shotsSincePush; } // 'shots' mode only
  /** True while pops are still bursting or bubbles are still falling; presses wait for this to clear. */
  get resolving() { return this.pops.some((p) => p.t < 0.25) || this.fallers.length > 0 || this.lock > 0 || this.sched.length > 0; }

  setAim(a: number) {
    const next = Math.max(-this.maxAim, Math.min(this.maxAim, a));
    if (Math.abs(next - this.aim) > 0.002) this.sinceAimMove = 0;
    this.aim = next; this.sinceInput = 0;
  }
  aimAt(x: number, y: number) { this.setAim(Math.atan2(x - PIVOT.x, PIVOT.y - Math.min(y, PIVOT.y - 20))); }

  swap() {
    if (this.state !== 'play' || this.rainbowLoaded) return;
    this.ensureBall(); // swapping before Fizz has released the ball jumps his clip to the release: the ball is out at once
    this.say('swap');
    [this.current, this.queue[0]] = [this.queue[0], this.current];
    this.sinceInput = 0; this.slide = 'swap'; this.sinceSlide = 0;
  }

  fire() {
    if (this.state !== 'play' || this.shot || this.lock > 0) return;
    this.recoilMul = this.frenzy > 0 ? 2 : 1;
    const kind = this.frenzy > 0 ? 'frenzy' : this.wild > 0 ? 'wild' : 'normal';
    if (kind === 'normal' && this.current.cham !== undefined) { this.current.color = this.chamLook(this.current).shown; delete this.current.cham; } // 0.9g: a chameleon becomes the colour it shows right now, a plain ball
    const cell = kind !== 'normal' ? mk(RAINBOW) : this.current;
    this.shotsFired++;
    const seat = this.seatAt();
    this.shot = { x: seat.x, y: seat.y, vx: Math.sin(this.aim) * SHOT_SPEED, vy: -Math.cos(this.aim) * SHOT_SPEED, cell, bounces: 0, hold: LAUNCH_HOLD, kind };
    this.say('launch', { x: seat.x });
    if (kind === 'normal') {
      this.ensureBall(); // fired before the release frame: the ball pops out at once, then it is flung into the barrel from wherever it is
      const b = this.dball!, nx = LAYOUT.next;
      this.slideFrom = { x: b.x, y: b.y, s: nx.scale * growOf(b.t) }; this.dball = null;
      this.drips.push({ x: b.x, y: b.y + 6, vx: 25, vy: 40, t: -0.03, life: 0.55, size: 7, color: this.queue[0].color }); // the load trails one drip
      if (this.delivery && !this.delivery.done) { this.delivery.jump(); this.wantDelivery = true; } else this.startDelivery(); // the next ball: a new performance (after the running one is finished fast)
      this.current = this.queue.shift()!; this.queue.push(this.deal());
      this.slide = 'fire'; this.sinceSlide = -LAUNCH_HOLD; // the next bubble slides up into the cannon mouth once the shot has left it
      this.say('load', { delay: LAUNCH_HOLD + 0.1 });
    }
    this.sinceFire = 0; this.sinceInput = 0;
  }

  /** True if a bubble centered at screen (x,y) would stop here. */
  blocked(x: number, y: number) {
    if (y - R <= this.ceilingY) return true;
    const row = Math.round((y - this.ceilingY - R) / ROW_H);
    for (let r = Math.max(0, row - 1); r <= row + 1; r++) {
      for (let c = 0; c < this.grid.cols(r); c++) {
        if (!this.grid.get(r, c)) continue;
        const p = this.cellXY(r, c);
        if ((p.x - x) ** 2 + (p.y - y) ** 2 < (1.75 * R) ** 2) return true;
      }
    }
    return false;
  }

  /** Points along the aim path, for the dotted guide. */
  aimPath(maxBounces: number) {
    const pts: { x: number; y: number }[] = [];
    const seat = this.seatAt();
    let x = seat.x, y = seat.y, dx = Math.sin(this.aim), dy = -Math.cos(this.aim), bounces = 0;
    for (let i = 0; i < 700; i++) {
      x += dx * 4; y += dy * 4;
      if (x < BOARD.x + R) { x = BOARD.x + R; dx = -dx; bounces++; }
      if (x > BOARD.x + BOARD.w - R) { x = BOARD.x + BOARD.w - R; dx = -dx; bounces++; }
      if (bounces > maxBounces || this.blocked(x, y)) break;
      if (i % 8 === 7) pts.push({ x, y });
    }
    return pts;
  }

  update(dt: number) {
    if (this.state === 'paused') return;
    if (this.state === 'menu') { // title / levels: the clocks run so Pop, Fizz and the scene idle; no shots, rows or deliveries
      this.time += dt; this.sinceInput = 0;
      for (const k of ['sinceFire', 'sinceCheer', 'sinceMiss', 'sinceDrop', 'sinceAimMove', 'sincePress', 'sinceSlide'] as const) this[k] += dt;
      this.updateFx(dt); return;
    }
    this.time += dt;
    if (this.hitstop > 0) { this.hitstop -= dt; return; }
    this.lock = Math.max(0, this.lock - dt); this.sinceFreeze += dt; this.sinceTick += dt; this.sinceNewColor += dt;
    this.updateCham();
    if (this.mode === 'timer' && this.state === 'play' && this.reserve > 0 && !this.hold && this.lock <= 0) { // 0.9g: the row clock (stopped by pause, menus, tutorial, power shows, FREEZE)
      if (this.freezeT > 0) this.freezeT = Math.max(0, this.freezeT - dt);
      else if (!this.pushDue) {
        this.rowClock -= dt;
        const tick = Math.ceil(this.rowClock - 1e-6);
        if (tick !== this.lastTick && tick >= 1 && tick <= ROW_WARN_SECS) { this.sinceTick = 0; this.say('row_warn', { rate: [1.26, 1.12, 1][tick - 1] ?? 1 }); } // 3, 2, 1: a tick each, rising
        this.lastTick = tick;
        if (this.rowClock <= 0) { this.rowClock = 0; this.pushDue = true; } // owed: it arrives once nothing is in flight or resolving
      }
    }
    for (const s of this.sched) s.t -= dt;
    const due = this.sched.filter((s) => s.t <= 0); this.sched = this.sched.filter((s) => s.t > 0);
    for (const s of due) s.fn();
    const danger = this.danger;
    if (danger !== this.wasDanger) { this.wasDanger = danger; this.cues.push(danger ? 'dangerOn' : 'dangerOff'); this.say(danger ? 'danger_on' : 'danger_off'); }
    this.multUp += dt;
    for (const k of ['sinceFire', 'sinceCheer', 'sinceMiss', 'sinceDrop', 'sinceAimMove', 'sinceInput', 'sincePress', 'sinceSlide'] as const) this[k] += dt;
    this.shake = Math.max(0, this.shake - dt * 30);
    this.pressOff = Math.max(0, this.pressOff - (this.pressOff * 12 + 40) * dt);
    this.grid.each((_r, _c, cell) => { cell.bumpT += dt; });
    if (this.shot) {
      const s = this.shot;
      if (s.hold > 0) { // still inside the barrel: it leaves along wherever the cannon points when it reaches the mouth
        s.hold -= dt;
        const seat = this.seatAt(); s.x = seat.x; s.y = seat.y;
        s.vx = Math.sin(this.aim) * SHOT_SPEED; s.vy = -Math.cos(this.aim) * SHOT_SPEED;
      } else this.moveShot(dt);
    }
    this.updateFx(dt);
    this.updateDelivery(dt);
    if (this.pushDue && this.state === 'play' && !this.shot && !this.resolving) this.pushRow();
    if (this.mode === 'shots') {
      const warn = this.state === 'play' && this.reserve > 0 && this.shotsToPush <= 2 ? this.shotsToPush : 99;
      if (warn !== this.wasWarn) { if (warn <= 2) this.say('row_warn'); this.wasWarn = warn; }
    }
  }

  /** Push a new row of bubbles in at the top; everything shifts down one row. Only called when nothing is in flight or resolving. */
  pushRow() {
    this.pushDue = false;
    if (this.reserve <= 0) return;
    const def = this.def, joins = this.newColor < 0 && def.newColorAt >= 0 && def.reserve - this.reserve >= Math.round(def.newColorAt * def.reserve) ? this.pickNewColor() : -1;
    if (joins >= 0) this.palette = [...this.palette, joins]; // a new array: render.ts (gooWatchPalette) keys its decoded pop art on g.palette, the single source of truth
    this.reserve--; this.grid.pushRow((cols) => this.makeRow(cols, joins));
    this.rowClock = this.rowInterval(); this.lastTick = 99; // the clock starts over, a little shorter each row
    if (joins >= 0) this.announceColor(joins);
    this.shake = Math.max(this.shake, 10); this.sincePress = 0; this.pressOff = ROW_H; this.cues.push('push'); this.say('row_push');
    this.fixColors();
    if (this.grid.lowestRow() + this.ceilingRows >= DANGER_ROW) this.state = 'lose';
  }

  /** 0.9g: a colour not yet in the palette, at random from the stage's seeded stream. */
  private pickNewColor() { const free = [0, 1, 2, 3, 4, 5, 6, 7].filter((c) => !this.palette.includes(c)); return free.length ? free[Math.floor(this.rand() * free.length)] : -1; }
  /** 0.9g: NEW COLOUR! in clay text in the new colour (render.ts adds a bouncing ball of it), a sparkle and a cheer. */
  private announceColor(c: number) {
    this.newColor = c; this.sinceNewColor = 0; this.sinceCheer = 0;
    this.texts.push({ x: LAYOUT.frenzyBanner.x, y: LAYOUT.newColour.y, str: 'NEW COLOUR!', t: 0, life: 2.2, size: LAYOUT.newColour.size, color: COLOR_TEXT[c] ?? '#ffffff', punch: true });
    this.say('new_colour'); this.say('pop_glitter'); this.say('combo_up', { rate: 1.41, delay: 0.12 }); // 'new_colour' is not in the sound set yet (silent until it is): glitter + a high combo clunk stand in
  }

  /** Never keep a loaded or queued colour that has left the board. */
  private fixColors() {
    const colors = this.grid.colors();
    const fix = (cell: Cell) => (cell.cham === undefined && colors.length && !colors.includes(cell.color) ? this.deal() : cell); // a chameleon re-picks from the board's colours by itself
    this.current = fix(this.current); this.queue = this.queue.map(fix);
  }

  /** Start Frenzy: hit-stop, big shake, banner, cheer. */
  startFrenzy() {
    this.frenzy = FRENZY_SHOTS; this.gauge = 1; this.say('frenzy_start');
    if (this.delivery && !this.delivery.started) this.delivery.kind = 'bigbarf'; // during Frenzy Fizz always does the big barf
    this.hitstop = Math.max(this.hitstop, 0.15); this.shake = Math.max(this.shake, 26); this.sinceCheer = 0; this.cues.push('frenzyOn');
    this.texts.push({ x: LAYOUT.frenzyBanner.x, y: LAYOUT.frenzyBanner.y, str: 'FRENZY!', t: 0, life: 1.5, size: LAYOUT.frenzyBanner.size, color: '#ffe14a', punch: true });
  }

  private moveShot(dt: number) {
    const s = this.shot!;
    let left = Math.hypot(s.vx, s.vy) * dt;
    while (left > 0) {
      const step = Math.min(6, left); left -= step;
      const sp = Math.hypot(s.vx, s.vy);
      s.x += (s.vx / sp) * step; s.y += (s.vy / sp) * step;
      if (s.x < BOARD.x + R) { s.x = BOARD.x + R; s.vx = -s.vx; s.bounces++; this.say('bounce', { x: s.x }); }
      if (s.x > BOARD.x + BOARD.w - R) { s.x = BOARD.x + BOARD.w - R; s.vx = -s.vx; s.bounces++; this.say('bounce', { x: s.x }); }
      if (this.blocked(s.x, s.y)) { this.land(s); return; }
    }
  }

  private land(s: Shot) {
    this.shot = null;
    const pos = this.grid.snap(s.x - BOARD.x, s.y - this.ceilingY, R, ROW_H);
    if (!pos) return; // nowhere legal (should not happen); the shot is simply lost
    const at = this.cellXY(pos.r, pos.c);
    const wasFrenzy = s.kind === 'frenzy' || (s.kind === undefined && s.cell.color === RAINBOW), wasWild = s.kind === 'wild';
    const res = this.grid.place(pos.r, pos.c, s.cell, { blast: wasFrenzy }); // a Frenzy rainbow also blasts the cells around it
    // jelly ripple: nudge everything nearby away from the impact
    this.grid.each((r, c, cell) => {
      const p = this.cellXY(r, c), d = Math.hypot(p.x - at.x, p.y - at.y);
      if (d < 150) { cell.bumpT = -d / 900; cell.bumpX = d ? ((p.x - at.x) / d) * (1 - d / 150) : 0; cell.bumpY = d ? ((p.y - at.y) / d) * (1 - d / 150) : -1; }
    });
    this.resolve(res, at, wasFrenzy);
    if (wasWild) this.wild = Math.max(0, this.wild - 1);
    if (wasFrenzy) {
      this.say('frenzy_blast', { x: at.x });
      this.frenzy--; this.gauge = this.frenzy / FRENZY_SHOTS;
      if (this.frenzy === 0) this.cues.push('frenzyOff'), this.wasDanger && this.cues.push('dangerOn'), this.say('frenzy_end'), this.texts.push({ x: LAYOUT.frenzyBanner.x, y: LAYOUT.frenzyBanner.y, str: 'FRENZY OVER', t: 0, life: 1.1, size: 92, color: '#ffffff', punch: false });
    }
    this.afterShot(wasFrenzy);
  }

  /** Add a pop for a bubble that goes away, `delay` seconds from now: the goo clip of `look` (mirror, tilt and size included), or the small wet splat when GOO_CAP clips are already running. */
  private addPop(h: Hit, delay: number, scale: number, look: GooLook) {
    const p = this.cellXY(h.r, h.c), live = this.pops.reduce((k, x) => k + (x.goo && x.t < GOO_DUR[x.goo] ? 1 : 0), 0);
    if (live < GOO_CAP) this.pops.push({ x: p.x, y: p.y, cell: h.cell, t: -delay, scale: scale * look.size, goo: look.goo, flip: look.flip, rot: look.rot });
    else this.pops.push({ x: p.x, y: p.y, cell: h.cell, t: -delay, scale: scale * rnd(0.9, 1.25), style: Math.random() < 0.5 ? 'paint' : 'ooze', rot: Math.random() * Math.PI * 2 });
    return p;
  }

  /**
   * 0.9f: the look of a popped bubble. Role: ring for clear (item) bubbles and `big` moments; glitter for the chain's glitter slot or 30% of Frenzy pops; else a normal clip,
   * weighted (GOO_POOL), never the clip that played last (the previous pop in this chain, or the last pop of the previous shot) and never a clip already playing on a
   * neighbouring bubble (within 2.3 R). If the normal clips are all taken, a glitter clip may stand in; if everything is taken, the clip with the fewest such neighbours.
   * Then a random mirror (opposite to a same-clip neighbour's), a tilt of up to +-8 degrees (at least 6 degrees away from a same-clip neighbour's) and a size of 0.9..1.1.
   */
  private pickLook(h: Hit, o: { big?: boolean; glitter?: boolean; frenzy?: boolean }): GooLook {
    const at = this.cellXY(h.r, h.c), prev = this.gooRecent[this.gooRecent.length - 1];
    const near = this.pops.filter((q) => q.goo && q.t < GOO_DUR[q.goo] && Math.hypot(q.x - at.x, q.y - at.y) < 2.3 * R);
    const taken = new Set(near.map((q) => q.goo!));
    const weighted = (c: [string, number][]) => { let s = 0; for (const [, w] of c) s += w; let u = Math.random() * s; for (const [k, w] of c) { if ((u -= w) <= 0) return k; } return c[c.length - 1][0]; };
    const free = (k: string) => k !== prev && !taken.has(k);
    let goo: string;
    const role = h.cell.item >= 0 || o.big ? GOO_POOL.ring : o.glitter || (o.frenzy && Math.random() < GOO_GLITTER_FRENZY) ? GOO_POOL.glitter : null;
    if (role && role.length) goo = weighted((role.filter(free).length ? role.filter(free) : role).map((k) => [k, 1]));
    else {
      const normal = Object.entries(GOO_POOL.normal).filter(([, w]) => w > 0), extra = GOO_POOL.glitter.map((k): [string, number] => [k, 0.6]);
      let cand = normal.filter(([k]) => free(k));
      if (!cand.length) cand = extra.filter(([k]) => free(k));
      if (!cand.length) { // everything is taken: the clip with the fewest neighbours wearing it (still not the one that just played, if there is a choice)
        const all = [...normal, ...extra], pool = all.filter(([k]) => k !== prev).length ? all.filter(([k]) => k !== prev) : all;
        const cnt = (k: string) => near.filter((q) => q.goo === k).length, best = Math.min(...pool.map(([k]) => cnt(k)));
        cand = pool.filter(([k]) => cnt(k) === best);
      }
      goo = weighted(cand.length ? cand : [['crown', 1]]);
    }
    const same = near.filter((q) => q.goo === goo);
    const flip = same.length ? same.filter((q) => q.flip).length * 2 < same.length : Math.random() < 0.5; // opposite to most same-clip neighbours
    let rot = rnd(-GOO_ROT, GOO_ROT);
    for (const q of same) if (Math.abs((q.rot ?? 0) - rot) < GOO_ROT * 0.75) rot = (q.rot ?? 0) > 0 ? rnd(-GOO_ROT, -GOO_ROT * 0.25) : rnd(GOO_ROT * 0.25, GOO_ROT);
    this.gooRecent.push(goo); if (this.gooRecent.length > 4) this.gooRecent.shift();
    return { goo, flip, rot, size: rnd(GOO_SIZE[0], GOO_SIZE[1]) };
  }

  private resolve(res: Result, at: { x: number; y: number }, wasFrenzy: boolean) {
    const n = res.popped.length + res.dropped.length;
    if (n === 0) {
      if (this.mult > 1) { this.cues.push('multiplierReset'); this.say('combo_reset'); }
      this.mult = Math.max(1, this.mult - 1);
      this.dry++; this.sinceMiss = 0; this.cues.push('miss'); this.say('stick', { x: at.x });
      if (++this.missStreak === 2) this.cues.push('missStreak2');
      if (this.missStreak === MISS_PRESS) this.cues.push('missStreak3'); // the scene reacts to a third miss in a row in both modes
      if (this.missPress > 0 && this.missStreak >= this.missPress) { this.missStreak = 0; if (this.reserve > 0) { this.pushDue = true; this.shotsSincePush = 0; this.missPushed = true; } } // early row, and the shot counter starts over
      return;
    }
    this.missStreak = 0; this.dry = 0;
    const scale = wasFrenzy ? FRENZY_SCALE : 1;
    // clear bubbles that were matched or dropped trigger their power; the powers pop more bubbles (breadth first, logic.ts)
    const starters = [...res.popped, ...res.dropped].filter((h) => powerOf(h.cell));
    const pw = resolvePowers(this.grid, starters);
    const extraPopped = pw.events.reduce((k, e) => k + e.targets.length, 0), orphans = pw.orphans.length;
    const poppedAll = res.popped.length + extraPopped, droppedAll = res.dropped.length + orphans;
    const chain = res.popped.slice().sort((x, y) => x.dist - y.dist); // pops run outward from the bubble the shot hit
    const multRise = this.mult < 5 && this.mult + 1 >= 3; // this shot takes the multiplier to x3 or more: the hit bubble gets the ring
    const finalClear = this.grid.count() === 0 && this.reserve === 0; // the last ball of the stage: the last pop is a ring
    const ringFirst = multRise, glitterAt = chain.length >= 6 ? (ringFirst ? 1 : 0) : -1; // chains of 6+: one glitter burst, on the first bubble that is not the ring
    let items = 0, delay = 0, flung = 0, glitterSaid = false, last = 0;
    const step = Math.min(GOO_STAGGER, 0.9 / Math.max(1, chain.length));
    chain.forEach((h, i) => {
      delay = i === 0 ? 0 : i * step + rnd(0, GOO_JITTER); last = Math.max(last, delay); // 0.9f: outward from the hit bubble, each a random 0..90 ms later: a ripple
      const clear = h.cell.item >= 0, lastRing = finalClear && pw.events.length === 0 && i === chain.length - 1, big = (i === 0 && ringFirst) || lastRing;
      if (lastRing && i > 0) { delay = last + step; last = delay; } // the stage's last ball rings after every other pop
      const look = this.pickLook(h, { big, glitter: i === glitterAt, frenzy: wasFrenzy }), kind = look.goo;
      const p = this.addPop(h, delay, scale, look);
      this.say(clear ? 'pop_sprinkle' : 'pop_wet', { delay, x: p.x, rate: 1 + Math.min(0.5, i * 0.03), group: 'pop' });
      if (GOO_POOL.glitter.includes(kind) && !glitterSaid) { glitterSaid = true; this.say('pop_glitter', { delay, x: p.x }); }
      if (clear) items++;
      else if (flung < 8 && Math.random() < FLING_CHANCE) { flung++; this.fling(p.x, p.y, delay); }
    });
    if (res.dropped.length) this.say('drop_fall', { delay: 0.1 });
    res.dropped.forEach((h, i) => {
      const p = this.cellXY(h.r, h.c), d = i * 0.03;
      this.fallers.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 260, vy: -80 - Math.random() * 200, rot: 0, vr: (Math.random() - 0.5) * 8, cell: h.cell, wait: d });
      if (h.cell.item >= 0) items++;
    });
    // power show: one item sprite after another zooms to the board centre, then its effect fires, then the orphans drop
    let T = last + 0.12;
    pw.events.forEach((ev, k) => { T = this.playPower(ev, T, scale, finalClear && k === pw.events.length - 1); });
    items += pw.events.reduce((k, e) => k + e.targets.filter((t) => t.cell.item >= 0).length, 0);
    if (pw.events.length) {
      pw.orphans.forEach((h, i) => {
        const p = this.cellXY(h.r, h.c), d = T + i * 0.03;
        this.fallers.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 260, vy: -80 - Math.random() * 200, rot: 0, vr: (Math.random() - 0.5) * 8, cell: h.cell, wait: d });
        });
      if (orphans) this.say('drop_fall', { delay: T });
      this.lock = Math.max(this.lock, T + (orphans ? 0.4 : 0.1));
    }
    const gained = shotScore(poppedAll, droppedAll, this.mult, items);
    this.score += gained;
    this.texts.push({ x: at.x, y: at.y, str: `+${gained.toLocaleString()}`, t: -(pw.events.length ? T : 0), life: n >= 8 ? 1.3 : 0.95, size: Math.min(96, 30 + (poppedAll + droppedAll) * 5), color: poppedAll + droppedAll >= 8 ? '#ffe14a' : '#ffffff', punch: false });
    if (this.frenzy === 0) {
      this.gauge = Math.min(1, this.gauge + Math.min(GAUGE_MAX_GAIN, 0.07 + 0.012 * poppedAll + 0.02 * droppedAll)); // one huge drop can no longer fill the whole gauge
      if (this.gauge >= 1) this.startFrenzy();
    }
    if (this.mult < 5) { this.cues.push(this.mult + 1 >= 3 ? 'mult3' : 'mult2'); this.say('combo_up', { rate: [1, 1, 1.12, 1.26, 1.41][this.mult] }); this.multUp = 0; } // x2..x5 rise in pitch (one sound, pitched in code)
    this.mult = Math.min(5, this.mult + 1);
    if (poppedAll >= 5) this.cues.push('pop5');
    if (droppedAll >= 4) this.cues.push('drop4');
    if (poppedAll + droppedAll >= 5) this.sinceCheer = 0;
    if (droppedAll >= 3) this.sinceDrop = 0;
    if (poppedAll >= 5 || droppedAll >= 4) { this.shake = Math.max(this.shake, 8 + Math.min(8, (poppedAll + droppedAll) * 0.5)); this.hitstop = Math.max(this.hitstop, 0.06); }
  }

  /** A small item sprite flung out of a popped solid ball: arcs up, spins, falls off the bottom, fading. Purely visual. */
  private fling(x: number, y: number, delay: number) {
    this.escapees.push({ x, y, vx: (x < W / 2 ? -1 : 1) * (200 + Math.random() * 260), vy: -520 - Math.random() * 300, rot: 0, vr: (Math.random() - 0.5) * 12, item: Math.floor(Math.random() * JUNK.length), t: -delay, scale: FLING_SCALE });
    this.say('item_free', { delay, x, volume: 0.6 });
  }

  /**
   * One power's show starting `T` seconds from now: the item sprite zooms to the board centre (POWER_ZOOM s), then the effect fires: its targets pop in a quick wave,
   * text, shake, hit-stop. Returns when the next event may start.
   */
  private playPower(ev: PowerEvent, T: number, scale: number, lastRing = false): number {
    // 0.9g: the icon bursts out of its bubble toward the viewer (zoom), then its word + caption land and the targets are hit in sequence (flash along the row,
    // shockwave rings, paint wave; drawn by powerfx.ts from `hits`). A power already seen this stage gets the quick version.
    const quick = (this.powerCount[ev.power] ?? 0) > 0, first = !seenPowers().has(ev.power);
    this.powerCount[ev.power] = (this.powerCount[ev.power] ?? 0) + 1; if (first) markSeen(ev.power);
    const zoom = quick ? POWER_ZOOM_QUICK : POWER_ZOOM, fire = T + zoom, from = this.cellXY(ev.at.r, ev.at.c);
    const n = ev.targets.length, step = ev.power === 'zap' ? Math.min(0.06, 0.5 / Math.max(1, n)) : Math.min(0.045, 0.5 / Math.max(1, n)), RING = 0.09;
    const delayOf = (h: Hit, i: number) => (ev.power === 'boom' ? Math.max(0, h.dist - 1) * RING : i * step);
    const hits = ev.targets.map((h, i) => { const p = this.cellXY(h.r, h.c); return { x: p.x, y: p.y, d: delayOf(h, i), color: h.cell.color }; });
    const span = hits.reduce((m, h) => Math.max(m, h.d), 0), life = zoom + span + (quick ? 0.5 : 0.7);
    this.zooms.push({ x: from.x, y: from.y, item: ev.item, power: ev.power, t: -T, color: ev.color, zoom, life, hold: life + (first ? POWER_FIRST_HOLD : 0), first, quick, hits });
    this.say('item_free', { delay: T, x: from.x });
    const snd = POWER_SOUND[ev.power]; this.say(snd.name, { delay: fire, x: from.x, rate: snd.rate, volume: snd.volume });
    ev.targets.forEach((h, i) => {
      const d = fire + delayOf(h, i);
      const p = this.addPop(h, d, scale, this.pickLook(h, { big: lastRing && i === n - 1, glitter: ev.power === 'boom' && h.dist === 0 && h.cell.item < 0 }));
      this.say(h.cell.item >= 0 ? 'pop_sprinkle' : 'pop_wet', { delay: d, x: p.x, rate: 1 + Math.min(0.5, i * 0.025), group: 'pop' });
    });
    this.sched.push({ t: fire, fn: () => this.powerJolt(ev.power, from, hits, span) });
    const last = fire + span;
    const afterEffect = () => {
      if (ev.power === 'boom') { this.shake = Math.max(this.shake, 34); this.hitstop = Math.max(this.hitstop, 0.08); }
      else if (ev.power === 'paint') this.shake = Math.max(this.shake, 14);
      else if (ev.power === 'zap') this.shake = Math.max(this.shake, 12);
      else if (ev.power === 'freeze') {
        if (this.grid.count() > 0) this.pushDue = false;
        if (this.mode === 'timer') { this.freezeT += FREEZE_SECS; this.rowClock = Math.max(this.rowClock, 1); } // 0.9g: the row clock stops for FREEZE_SECS (stacks); DROP IN turns into FROZEN n
        else this.shotsSincePush -= FREEZE_SHOTS; // shots mode: the next row push is 4 shots further away; the SHOTS counter jumps up
        this.sinceFreeze = 0;
      }
      else if (ev.power === 'wild') this.wild += WILD_SHOTS;
    };
    this.sched.push({ t: fire, fn: afterEffect });
    this.sinceCheer = 0;
    return last + (quick ? 0.22 : 0.3);
  }

  /** 0.9g: the bubbles that survive a power still feel it: BOOM knocks the next rings outward as the shockwave passes, ZAP jolts the rows above and below as the flash runs by. */
  private powerJolt(power: Power, at: { x: number; y: number }, hits: { x: number; y: number; d: number }[], span: number) {
    const D = 2 * R;
    if (power === 'boom') this.grid.each((r, c, cell) => {
      const p = this.cellXY(r, c), dx = p.x - at.x, dy = p.y - at.y, d = Math.hypot(dx, dy);
      if (d < D * 5.2 && d > 0) { cell.bumpT = -Math.max(0, d / D - 1) * 0.09; const k = 2.4 * (1 - d / (D * 5.6)); cell.bumpX = (dx / d) * k; cell.bumpY = (dy / d) * k; }
    });
    else if (power === 'zap' && hits.length) {
      const x0 = hits[0].x, x1 = hits[hits.length - 1].x, y = hits[0].y;
      this.grid.each((r, c, cell) => {
        const p = this.cellXY(r, c); if (Math.abs(p.y - y) > D * 1.2 || Math.abs(p.y - y) < D * 0.3) return;
        cell.bumpT = -(x1 > x0 ? Math.min(1, Math.max(0, (p.x - x0) / (x1 - x0))) * span : 0); cell.bumpX = 0; cell.bumpY = Math.sign(p.y - y) * 1.6;
      });
    }
  }

  private afterShot(wasFrenzy: boolean) {
    this.fixColors();
    if (this.missPushed) this.missPushed = false;
    else if (this.mode === 'shots' && !wasFrenzy && this.reserve > 0 && ++this.shotsSincePush >= this.def.pressEvery) { this.shotsSincePush = 0; this.pushDue = true; }
    if (this.lock > 0) this.sched.push({ t: this.lock + 0.05, fn: () => this.checkEnd() }); else this.checkEnd(); // a power show finishes before the stage can end
  }

  private checkEnd() {
    if (this.state !== 'play') return;
    if (this.grid.lowestRow() + this.ceilingRows >= DANGER_ROW) { this.state = 'lose'; this.say('lose'); this.say('sting_lose'); return; } // the only way to lose
    if (this.grid.count() === 0) {
      if (this.reserve > 0) { // cleared with rows still to come: the next row drops in at once, with a bonus
        this.pushDue = true; this.shotsSincePush = 0;
        this.clearBonus += CLEAR_BONUS; this.score += CLEAR_BONUS;
        this.texts.push({ x: LAYOUT.frenzyBanner.x, y: LAYOUT.frenzyBanner.y + 120, str: `CLEARED! +${CLEAR_BONUS.toLocaleString()}`, t: 0, life: 1.4, size: 72, color: '#9df27a', punch: true });
      } else { this.state = 'win'; this.clearBonus += CLEAR_BONUS; this.score += CLEAR_BONUS; this.cues.push('stageClear'); this.say('win'); this.say('sting_win'); }
    }
  }

  // ---- Build 0.9d: Fizz delivers the next ball
  /** Start a performance for the ball now at queue[0] (kind: chooseKind in delivery.ts; visual randomness only). */
  startDelivery() {
    this.wantDelivery = false;
    const kind = chooseKind(Math.random(), this.dhist, this.frenzy > 0);
    this.dhist.push(kind); if (this.dhist.length > 6) this.dhist.shift();
    this.delivery = new Delivery(kind); this.dball = null;
  }
  /** The colour index the delivered ball and its goo wear (rainbow while Frenzy or WILD is loaded). */
  get deliveryColor() { return this.rainbowLoaded ? RAINBOW : this.queue[0].color; }
  /** Make sure the next ball is out (jumping Fizz's clip to its release frame if needed): called when the player fires or swaps. */
  ensureBall() {
    if (this.dball) return;
    if (this.wantDelivery || !this.delivery || this.delivery.done) this.startDelivery();
    const d = this.delivery!, was = d.started;
    const ev = d.jump(); this.applyDeliveryEvents(d, ev);
    if (!was && ev.start) this.sayDelivery(d, 0, true); // the whole performance was skipped: the sound starts at its climax
  }
  private mouthPos(kind: DKind) {
    const c = DCLIPS[kind], ch = LAYOUT.characters;
    return { x: ch.fizz.x + (c.mouth.x - c.foot.x) * ch.scale, y: ch.footY + (c.mouth.y - c.foot.y) * ch.scale };
  }
  private sayDelivery(d: Delivery, extra = 0, skipped = false) {
    const s = D_SOUND[d.kind], x = LAYOUT.characters.fizz.x;
    if (s.peak === undefined) { if (!skipped) this.say(s.name, { x, delay: extra }); return; } // build-up: starts with the clip (releaseBall cuts it)
    if (skipped) { this.say(s.name, { x, offset: Math.max(0, s.peak - 0.2) }); return; }
    const delay = releaseSecs(d.kind) - s.peak + extra; // the sound's climax meets the release frame
    this.say(s.name, delay >= 0 ? { delay, x } : { offset: -delay, x });
  }
  private applyDeliveryEvents(d: Delivery, ev: DEvents) {
    if (ev.release) this.releaseBall(d);
  }
  private releaseBall(d: Delivery) {
    const s = D_SOUND[d.kind], fx = LAYOUT.characters.fizz.x;
    if (s.release) { this.say('stop_buildup'); this.say(s.release, { x: fx }); if (s.after && !d.fast) this.say(s.after, { x: fx, delay: RELIEF_DELAY }); }
    const m = this.mouthPos(d.kind), spot = { x: LAYOUT.next.x, y: LAYOUT.next.y }, col = this.deliveryColor;
    const r = (R + 1) * LAYOUT.next.scale; this.dball = newBall(m, planLegs(d.kind, m, spot), r, startSize(d.kind, LAYOUT.characters.scale, r)); // 0.9g: starts at the filmed ball's size
    if (!filmedBall(d.kind)) this.bursts.push({ x: m.x, y: m.y, t: 0, color: col, scale: d.kind === 'bigbarf' ? 0.85 : 0.6, rot: Math.random() * 6.28 }); // 0.9g clips show their own goo
    this.drips.push({ x: m.x, y: m.y, vx: -20, vy: 0, t: -0.05, life: 0.5, size: 8, color: col, follow: true }, { x: m.x, y: m.y, vx: 15, vy: 0, t: -0.16, life: 0.45, size: 6, color: col, follow: true });
  }
  private updateDelivery(dt: number) {
    if (this.state !== 'play') return;
    const d = this.delivery;
    if (d) {
      const ev = d.step(dt);
      if (ev.start) this.sayDelivery(d);
      this.applyDeliveryEvents(d, ev);
      if (d.done && this.delivery === d) { this.delivery = null; if (this.wantDelivery) this.startDelivery(); }
    }
    const b = this.dball;
    if (b) {
      const n = stepBall(b, dt);
      for (let i = 0; i < n; i++) { // touchdown: wet squash (render), a puddle that fades, the splat sound (full on the last landing)
        const col = this.deliveryColor, r = b.r;
        this.puddles.push({ x: b.x, y: b.y + r * 0.95, t: 0, color: col, w: r * (b.landed ? 3.4 : 2.6) }); // on the pavement under the ball (its visible bottom is 0.977 r below the centre)
        this.say('ball_splat_land', { x: b.x, volume: b.landed ? 0.9 : 0.5 });
      }
    }
  }

  private updateFx(dt: number) {
    for (const k of this.drips) {
      if (k.t < 0 && k.follow && this.dball) { k.x = this.dball.x; k.y = this.dball.y + 8; }
      k.t += dt; if (k.t < 0) continue; k.vy += 2200 * dt; k.x += k.vx * dt; k.y += k.vy * dt;
    }
    this.drips = this.drips.filter((k) => k.t < k.life);
    for (const p of this.puddles) p.t += dt;
    this.puddles = this.puddles.filter((p) => p.t < PUDDLE_LIFE);
    for (const b of this.bursts) b.t += dt;
    this.bursts = this.bursts.filter((b) => b.t < 0.4);
    for (const p of this.pops) p.t += dt;
    this.pops = this.pops.filter((p) => p.t < (p.goo ? GOO_DUR[p.goo] : 1.2));
    for (const z of this.zooms) z.t += dt;
    this.zooms = this.zooms.filter((z) => z.t < z.hold);
    for (const f of this.fallers) { if (f.wait && f.wait > 0) { f.wait -= dt; continue; } f.vy += 2300 * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.rot += f.vr * dt; }
    this.fallers = this.fallers.filter((f) => f.y < H + 80);
    for (const e of this.escapees) { e.t += dt; if (e.t < 0) continue; e.vy += 1300 * dt; e.x += e.vx * dt; e.y += e.vy * dt; e.rot += e.vr * dt; }
    this.escapees = this.escapees.filter((e) => e.y < H + 120 && e.x > -120 && e.x < W + 120 && e.t < 2.4);
    for (const t of this.texts) t.t += dt;
    this.texts = this.texts.filter((t) => t.t < t.life);
  }
}
