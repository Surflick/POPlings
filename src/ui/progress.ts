// Build 0.9f: level progress and player settings, persisted in localStorage. Pure functions (a storage object is passed in), so tests can run them without a browser.

/** The two keys: progress (unlocks, best scores, stars) and settings (volumes, mute, tutorial seen). */
import { DIFFICULTIES, type Difficulty } from '../game';
export const PROGRESS_KEY = 'poplings.progress', SETTINGS_KEY = 'poplings.settings';
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Stars for a cleared stage, from the stage's score (score resets at the start of every stage):
 *   1 star  = cleared,  2 stars = score >= STAR_SCORE[stage][0],  3 stars = score >= STAR_SCORE[stage][1].
 * The two numbers are the median and the 90th percentile of the greedy bot's winning scores (tools/sim.ts, STARS=1, 120 stages each, seed 21),
 * rounded to 500: a person who plays like the bot gets 2 stars half the time and 3 stars one time in ten.
 */
export const STAR_SCORE: [number, number][] = [[25500, 32500], [22000, 29000], [25000, 32500], [24500, 33000], [26500, 36500],
  [24500, 33500], [25000, 33000], [25500, 35000], [24500, 33500], [28000, 39500], [29000, 38000], [28000, 37000], [26500, 37000], [29000, 38000], [36000, 45500]]; // levels 6-15 (worlds): // 0.9g: re-measured with the row clock (BUILD-LOG 0.9g rules)
export function starsFor(stage: number, score: number): 1 | 2 | 3 {
  const t = STAR_SCORE[Math.min(stage, STAR_SCORE.length - 1)];
  return score >= t[1] ? 3 : score >= t[0] ? 2 : 1;
}

export interface Progress {
  /** Highest stage index that can be played (0 = only stage 1). Clearing stage i unlocks i + 1. */
  unlocked: number;
  /** Best score per stage (0 = never cleared). */
  best: number[];
  /** Best stars per stage (0 = never cleared). */
  stars: number[];
}
export const freshProgress = (n: number): Progress => ({ unlocked: 0, best: Array(n).fill(0), stars: Array(n).fill(0) });

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
function read(store: Store | null, key: string): any {
  try { const s = store?.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; }
}
function write(store: Store | null, key: string, v: unknown) { try { store?.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked: progress just is not kept */ } }

/** Read progress for `n` stages; anything missing, broken or out of range falls back to a fresh start. */
export function loadProgress(store: Store | null, n: number): Progress {
  const p = freshProgress(n), r = read(store, PROGRESS_KEY);
  if (!r || typeof r !== 'object') return p;
  p.unlocked = Math.round(num(r.unlocked, 0, n - 1, 0));
  for (let i = 0; i < n; i++) { p.best[i] = Math.round(num(r.best?.[i], 0, 1e9, 0)); p.stars[i] = Math.round(num(r.stars?.[i], 0, 3, 0)); }
  while (p.unlocked < n - 1 && p.best[p.unlocked] > 0) p.unlocked++; // beat the last level of an older, shorter game: the next one opens
  return p;
}
export const saveProgress = (store: Store | null, p: Progress) => write(store, PROGRESS_KEY, p);

/** A stage was cleared with `score`: best score and stars only go up; the next stage unlocks. Returns what changed (for the stage-clear panel). */
export function recordClear(p: Progress, stage: number, score: number) {
  const n = p.best.length, stars = starsFor(stage, score);
  const newBest = score > p.best[stage], unlockedNext = stage + 1 < n && p.unlocked < stage + 1;
  if (newBest) p.best[stage] = score;
  p.stars[stage] = Math.max(p.stars[stage], stars);
  if (unlockedNext) p.unlocked = stage + 1;
  return { stars, newBest, unlockedNext, best: p.best[stage] };
}
/** PLAY on the title screen continues here: the highest unlocked stage. */
export const continueStage = (p: Progress) => p.unlocked;
export const isUnlocked = (p: Progress, stage: number) => stage <= p.unlocked;

export interface Settings {
  /** Sound-effects volume 0..1. */
  sfx: number;
  /** Music volume 0..1. */
  music: number;
  /** Everything silent. */
  mute: boolean;
  /** The first-play tutorial has been seen (or skipped). "Replay tutorial" clears it. */
  tutorialDone: boolean;
  /** EASY / NORMAL / HARD (src/game.ts DIFF), picked on the level picker or in settings. */
  difficulty: Difficulty;
}
export const DEFAULT_SETTINGS: Settings = { sfx: 0.9, music: 0.7, mute: false, tutorialDone: false, difficulty: 'normal' };
export function loadSettings(store: Store | null): Settings {
  const r = read(store, SETTINGS_KEY), s = { ...DEFAULT_SETTINGS };
  if (!r || typeof r !== 'object') return s;
  s.sfx = num(r.sfx, 0, 1, s.sfx); s.music = num(r.music, 0, 1, s.music);
  s.mute = r.mute === true; s.tutorialDone = r.tutorialDone === true;
  if (DIFFICULTIES.includes(r.difficulty)) s.difficulty = r.difficulty;
  return s;
}
export const saveSettings = (store: Store | null, s: Settings) => write(store, SETTINGS_KEY, s);
