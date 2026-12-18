import { describe, it, expect } from 'vitest';
import { STAR_SCORE, starsFor, loadProgress, saveProgress, recordClear, continueStage, isUnlocked, freshProgress, loadSettings, saveSettings, DEFAULT_SETTINGS, PROGRESS_KEY, SETTINGS_KEY, type Store } from './progress';
import { STAGES, Game } from '../game';

const mem = (): Store & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; };
const N = STAGES.length;

describe('stars', () => {
  it('has thresholds for every stage, 2-star below 3-star', () => {
    expect(STAR_SCORE.length).toBe(N);
    for (const [a, b] of STAR_SCORE) expect(a).toBeLessThan(b);
  });
  it('1 star for a clear, 2 at the first threshold, 3 at the second', () => {
    const [a, b] = STAR_SCORE[2];
    expect(starsFor(2, 0)).toBe(1); expect(starsFor(2, a - 1)).toBe(1);
    expect(starsFor(2, a)).toBe(2); expect(starsFor(2, b - 1)).toBe(2);
    expect(starsFor(2, b)).toBe(3); expect(starsFor(2, 1e7)).toBe(3);
  });
});

describe('progress', () => {
  it('starts with only stage 1 unlocked', () => {
    const p = loadProgress(mem(), N);
    expect(p.unlocked).toBe(0); expect(continueStage(p)).toBe(0);
    expect(isUnlocked(p, 0)).toBe(true); expect(isUnlocked(p, 1)).toBe(false);
    expect(p.best).toEqual(Array(N).fill(0)); expect(p.stars).toEqual(Array(N).fill(0));
  });
  it('clearing a stage unlocks the next one, once', () => {
    const p = freshProgress(N);
    const r = recordClear(p, 0, 10);
    expect(r.unlockedNext).toBe(true); expect(p.unlocked).toBe(1); expect(continueStage(p)).toBe(1);
    expect(recordClear(p, 0, 5).unlockedNext).toBe(false); expect(p.unlocked).toBe(1);
    recordClear(p, 1, 5); expect(p.unlocked).toBe(2);
  });
  it('replaying an old stage never locks a later one', () => {
    const p = freshProgress(N); for (let s = 0; s < 3; s++) recordClear(p, s, 1);
    recordClear(p, 0, 1); expect(p.unlocked).toBe(3);
  });
  it('the last stage unlocks nothing past the end', () => {
    const p = freshProgress(N); p.unlocked = N - 1;
    expect(recordClear(p, N - 1, 1).unlockedNext).toBe(false); expect(p.unlocked).toBe(N - 1);
  });
  it('best score and stars only go up', () => {
    const p = freshProgress(N), [, b] = STAR_SCORE[0];
    expect(recordClear(p, 0, b).stars).toBe(3); expect(p.best[0]).toBe(b); expect(p.stars[0]).toBe(3);
    const r = recordClear(p, 0, 100);
    expect(r.newBest).toBe(false); expect(r.stars).toBe(1); expect(p.best[0]).toBe(b); expect(p.stars[0]).toBe(3);
    expect(recordClear(p, 0, b + 1).newBest).toBe(true); expect(p.best[0]).toBe(b + 1);
  });
  it('persists through storage', () => {
    const st = mem(), p = freshProgress(N);
    recordClear(p, 0, STAR_SCORE[0][0]); recordClear(p, 1, 3); saveProgress(st, p);
    expect(st.m.has(PROGRESS_KEY)).toBe(true);
    expect(loadProgress(st, N)).toEqual(p);
  });
  it('survives broken or hostile storage', () => {
    const st = mem(); st.setItem(PROGRESS_KEY, '{not json');
    expect(loadProgress(st, N)).toEqual(freshProgress(N));
    st.setItem(PROGRESS_KEY, JSON.stringify({ unlocked: 99, best: [-5, 'x'], stars: [7] }));
    const p = loadProgress(st, N);
    expect(p.unlocked).toBe(N - 1); expect(p.best[0]).toBe(0); expect(p.best[1]).toBe(0); expect(p.stars[0]).toBe(3);
    expect(loadProgress(null, N)).toEqual(freshProgress(N));
    const boom: Store = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadProgress(boom, N)).toEqual(freshProgress(N)); expect(() => saveProgress(boom, freshProgress(N))).not.toThrow();
  });
});

describe('settings', () => {
  it('defaults when nothing is stored', () => {
    expect(loadSettings(mem())).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.tutorialDone).toBe(false);
  });
  it('round-trips volumes, mute, the tutorial flag and the difficulty', () => {
    const st = mem(), s = { sfx: 0.25, music: 0, mute: true, tutorialDone: true, difficulty: 'hard' as const };
    saveSettings(st, s); expect(st.m.has(SETTINGS_KEY)).toBe(true);
    expect(loadSettings(st)).toEqual(s);
  });
  it('clamps bad values', () => {
    const st = mem(); st.setItem(SETTINGS_KEY, JSON.stringify({ sfx: 4, music: -1, mute: 'yes', tutorialDone: 1, difficulty: 'insane' }));
    expect(loadSettings(st)).toEqual({ sfx: 1, music: 0, mute: false, tutorialDone: false, difficulty: 'normal' });
  });
});

describe('menu state of the game (Game.toMenu)', () => {
  it('empties the board, runs the clock, takes no shots; load() plays again with a fresh score', () => {
    const g = new Game(); g.load(2, 5); g.score = 1234;
    g.toMenu();
    expect(g.state).toBe('menu'); expect(g.grid.count()).toBe(0); expect(g.score).toBe(0); expect(g.delivery).toBeNull();
    const t = g.time; g.update(0.5); expect(g.time).toBeCloseTo(t + 0.5);
    g.fire(); expect(g.shot).toBeNull(); g.swap();
    g.load(1, 7); expect(g.state).toBe('play'); expect(g.grid.count()).toBeGreaterThan(0); expect(g.score).toBe(0);
  });
  it('every stage scores on its own', () => {
    const g = new Game(); g.load(0, 3); g.score = 999; g.load(1, 3); expect(g.score).toBe(0);
  });
  it('a save from the 5-level game that beat level 5 opens level 6', () => {
    const st = mem(); st.setItem(PROGRESS_KEY, JSON.stringify({ unlocked: 4, best: [1, 1, 1, 1, 30000], stars: [1, 1, 1, 1, 2] }));
    const p = loadProgress(st, N); expect(p.unlocked).toBe(5); expect(p.best[4]).toBe(30000); expect(p.best[5]).toBe(0);
  });
});
