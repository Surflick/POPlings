import { describe, it, expect } from 'vitest';
import realMeta from '../public/assets/patches/idlegag.json';
import { IdleGag, IDLE_AFTER, GAG_GAP, ARM_MAX, RATE_RANGE, allowed, syncRate, type GagMeta, type GagWorld } from './idlegag';

const meta = realMeta as unknown as GagMeta;
const DT = 1 / 60;
const calm = (o: Partial<GagWorld> = {}): GagWorld => ({ play: true, sinceInput: 0, danger: false, lock: false, delivering: false, frenzy: false, special: false, busy: false, rowRoom: 30, sincePress: 99, blocked: false, ...o });

/** Drive a gag with a world whose idle time grows; `onArm` stands in for render.ts (Pop and Fizz reach their rest pose). */
function run(gag: IdleGag, secs: number, world: (t: number, w: GagWorld) => GagWorld, onArm = () => gag.start()) {
  let idle = 0, t = 0; const phases: string[] = [];
  for (let i = 0; i < Math.round(secs / DT); i++) {
    t += DT; idle += DT;
    const w = world(t, calm({ sinceInput: idle }));
    if (w.sinceInput < idle) idle = w.sinceInput;
    gag.update(DT, w);
    if (gag.phase === 'armed') onArm();
    phases.push(gag.phase);
  }
  return phases;
}

describe('idle gag (the runaway ball)', () => {
  it('the built take: two disjoint layers, ball tiles for every non-white colour, inside the take', () => {
    const { pop, right } = meta.layers;
    expect(pop.x + pop.w).toBeLessThanOrEqual(right.x); // Pop's layer ends left of Fizz's: they never paint the same pixels
    for (const L of [pop, right]) { expect(L.first).toBeGreaterThanOrEqual(0); expect(L.last).toBeLessThan(meta.frames); expect(L.y + L.h).toBeLessThanOrEqual(1080); }
    expect(meta.ball.first).toBeGreaterThanOrEqual(right.first); expect(meta.ball.last).toBeLessThanOrEqual(right.last);
    expect(meta.ball.at.length).toBe(meta.ball.last - meta.ball.first + 1);
    expect(meta.ball.colours.sort()).toEqual(['lime', 'orange', 'pink', 'purple', 'red', 'teal', 'yellow']);
    expect(meta.frames / meta.fps).toBeLessThan(6);
  });

  it(`plays after ${IDLE_AFTER} s without input, once, to the end`, () => {
    const gag = new IdleGag(meta);
    const ph = run(gag, IDLE_AFTER + 10, (_t, w) => w);
    const first = ph.indexOf('play');
    expect(first * DT).toBeGreaterThanOrEqual(IDLE_AFTER - 1e-6);
    expect(first * DT).toBeLessThan(IDLE_AFTER + 0.1);
    expect(ph.lastIndexOf('play') - first + 1).toBeCloseTo(gag.dur / DT, -1);
    expect(gag.plays).toBe(1);
  });

  it(`at most once every ${GAG_GAP} s`, () => {
    const gag = new IdleGag(meta);
    run(gag, GAG_GAP + IDLE_AFTER - 5, (_t, w) => w);
    expect(gag.plays).toBe(1);
    run(gag, 30, (_t, w) => w);
    expect(gag.plays).toBe(2);
  });

  it('any input cuts it straight back (frame -1, live sprites) and it counts as played', () => {
    const gag = new IdleGag(meta);
    run(gag, IDLE_AFTER + 1, (_t, w) => w);
    expect(gag.phase).toBe('play'); expect(gag.frame).toBeGreaterThanOrEqual(0);
    gag.update(DT, calm({ sinceInput: 0 }));
    expect(gag.phase).toBe('idle'); expect(gag.frame).toBe(-1); expect(gag.stopped).toBe(true);
    expect(gag.hides('pop')).toBe(false); expect(gag.hides('right')).toBe(false);
    expect(gag.cuts).toBe(1);
  });

  it('never during danger, a power-up show, a delivery, Frenzy / WILD, a special next ball, a menu, a shot, or a blocking scene patch', () => {
    for (const k of ['danger', 'lock', 'delivering', 'frenzy', 'special', 'busy', 'blocked'] as const) {
      const gag = new IdleGag(meta); run(gag, IDLE_AFTER + 10, (_t, w) => ({ ...w, [k]: true }));
      expect(gag.plays, k).toBe(0);
    }
    const g2 = new IdleGag(meta); run(g2, IDLE_AFTER + 10, (_t, w) => ({ ...w, play: false })); expect(g2.plays).toBe(0);
  });

  it('stops at once when danger / a show / a menu starts mid-take', () => {
    for (const k of ['danger', 'lock', 'blocked'] as const) {
      const gag = new IdleGag(meta);
      run(gag, IDLE_AFTER + 2, (t, w) => (t > IDLE_AFTER + 1 ? { ...w, [k]: true } : w));
      expect(gag.phase, k).toBe('idle'); expect(gag.cuts, k).toBe(1);
    }
  });

  it('only starts when the row clock has room for the whole take; a row pushed in mid-take cuts it', () => {
    const tight = new IdleGag(meta); run(tight, IDLE_AFTER + 10, (_t, w) => ({ ...w, rowRoom: tight.dur })); expect(tight.plays).toBe(0);
    const ok = new IdleGag(meta); run(ok, IDLE_AFTER + 1, (_t, w) => ({ ...w, rowRoom: ok.dur + 1.5 })); expect(ok.phase).toBe('play');
    const pushed = new IdleGag(meta);
    run(pushed, IDLE_AFTER + 2, (t, w) => ({ ...w, sincePress: t > IDLE_AFTER + 1 ? t - (IDLE_AFTER + 1) : 99 }));
    expect(pushed.cuts).toBe(1);
  });

  it('waits (armed) for the creatures, gives up after ARM_MAX', () => {
    const gag = new IdleGag(meta);
    const ph = run(gag, IDLE_AFTER + ARM_MAX + 1, (_t, w) => w, () => {});
    expect(ph.includes('armed')).toBe(true); expect(gag.plays).toBe(0); expect(gag.phase).toBe('idle');
  });

  it('hides each layer only inside its own frames; the ball tile only inside the ball frames', () => {
    const gag = new IdleGag(meta);
    run(gag, IDLE_AFTER + 0.01, (_t, w) => w);
    const seen = { pop: [] as number[], right: [] as number[] };
    while (gag.phase === 'play') { const f = gag.frame; if (gag.hides('pop')) seen.pop.push(f); if (gag.hides('right')) seen.right.push(f); gag.update(DT, calm({ sinceInput: 99 })); }
    expect(Math.min(...seen.pop)).toBe(meta.layers.pop.first); expect(Math.max(...seen.pop)).toBe(meta.layers.pop.last);
    expect(Math.min(...seen.right)).toBe(meta.layers.right.first); expect(Math.max(...seen.right)).toBe(meta.layers.right.last);
    const g2 = new IdleGag(meta); run(g2, IDLE_AFTER + 0.01, (_t, w) => w); const ball: number[] = [];
    while (g2.phase === 'play') { if (g2.hides('ball')) ball.push(g2.frame); g2.update(DT, calm({ sinceInput: 99 })); }
    expect(Math.min(...ball)).toBe(meta.ball.first); expect(Math.max(...ball)).toBe(meta.ball.last);
  });

  it('syncRate lines Pop\'s loop up with Fizz\'s inside the allowed rates', () => {
    for (let i = 0; i < 200; i++) {
      const pl = Math.random() * 4.25, fl = Math.random() * 9.04, s = syncRate(pl, 4.25, fl, 9.04);
      if (!s) continue;
      expect(s.rate).toBeGreaterThanOrEqual(RATE_RANGE[0]); expect(s.rate).toBeLessThanOrEqual(RATE_RANGE[1]);
      expect(s.at).toBeLessThanOrEqual(ARM_MAX);
      const k = Math.round((s.at * s.rate - pl) / 4.25); expect(Math.abs(pl + k * 4.25 - s.at * s.rate)).toBeLessThan(1e-6); // Pop lands on a loop end at `at`
    }
    let found = 0; for (let i = 0; i < 200; i++) if (syncRate(Math.random() * 4.25, 4.25, Math.random() * 9.04, 9.04)) found++;
    expect(found).toBeGreaterThan(190);
  });

  it('allowed() needs room on the row clock', () => {
    expect(allowed(calm({ rowRoom: 6 }), 5)).toBe(true);
    expect(allowed(calm({ rowRoom: 4 }), 5)).toBe(false);
    expect(allowed(calm({ rowRoom: Infinity }), 5)).toBe(true);
  });
});
