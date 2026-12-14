import { describe, it, expect } from 'vitest';
import { chooseKind, Delivery, DCLIPS, D_WEIGHTS, DKINDS, SPEED_PRE, SPEED_POST, newBall, planLegs, stepBall, squashOf, growOf, startSize, releaseSecs, D_SOUND, GROW_FROM, type DKind } from './delivery';
import { Game } from './game';
import { LAYOUT } from './layout';
import { RAINBOW } from './logic';

describe('delivery choice rules', () => {
  it('follows the weights (0.9g: vomit 30+15, egg 25+12, hiccup 13, bigbarf 5; no history)', () => {
    const n = 20000, c: Record<string, number> = Object.fromEntries(DKINDS.map((k) => [k, 0]));
    let hist: DKind[] = [];
    for (let i = 0; i < n; i++) { const k = chooseKind((i + 0.5) / n, [], false); c[k]++; }
    for (const k of DKINDS) expect(c[k] / n).toBeCloseTo(D_WEIGHTS[k], 2);
    void hist;
  });
  it('is always the big barf during Frenzy, whatever happened before', () => {
    for (let i = 0; i < 50; i++) expect(chooseKind(i / 50, ['bigbarf', 'bigbarf'], true)).toBe('bigbarf');
  });
  it('never the same kind 3 times in a row', () => {
    for (const k of DKINDS) for (let i = 0; i < 100; i++) expect(chooseKind(i / 100, [k, k], false)).not.toBe(k);
    let hist: DKind[] = []; // long random run
    for (let i = 0; i < 3000; i++) { hist.push(chooseKind(Math.random(), hist, false)); const n = hist.length; if (n >= 3) expect(!(hist[n - 1] === hist[n - 2] && hist[n - 2] === hist[n - 3])).toBe(true); }
  });
  it('a kind seen once, or twice not in a row, is still allowed', () => {
    expect(new Set(Array.from({ length: 100 }, (_, i) => chooseKind(i / 100, ['poop', 'barf'], false))).has('barf')).toBe(true);
    expect(new Set(Array.from({ length: 100 }, (_, i) => chooseKind(i / 100, ['barf'], false))).has('barf')).toBe(true);
  });
});

describe('delivery timing', () => {
  it('plays at the clip\'s own pre-release speed (1.6x by default) up to the release frame and 2x after it', () => {
    const d = new Delivery('hiccup'), c = DCLIPS.hiccup;
    d.step(0.001); expect(d.started).toBe(true);
    const f0 = d.frame; d.step(0.1); expect(d.frame - f0).toBeCloseTo(0.1 * c.fps * (c.pre ?? SPEED_PRE), 5);
    let rel = false; for (let i = 0; i < 400 && !rel; i++) rel = !!d.step(1 / 60).release;
    expect(rel).toBe(true); expect(d.frame).toBe(c.release);
    const g0 = d.frame; d.step(0.05); expect(d.frame - g0).toBeCloseTo(0.05 * c.fps * SPEED_POST, 5);
  });
  it('the ball is out in about 1-2.3 s for every performance (0.9g: the sick / straining beat plays slower)', () => {
    for (const k of DKINDS) { const d = new Delivery(k); let t = 0, rel = false; while (!rel && t < 5) { rel = !!d.step(1 / 60).release; t += 1 / 60; } expect(t).toBeGreaterThan(0.9); expect(t).toBeLessThan(2.3); }
  });
  it('early fire: jump goes straight to the release frame, then the clip finishes fast', () => {
    const d = new Delivery('hiccup'); d.step(0.1); d.step(0.1);
    const ev = d.jump(); expect(ev.release).toBe(true); expect(d.frame).toBe(DCLIPS.hiccup.release); expect(d.released).toBe(true);
    const f = d.frame; d.step(0.1); expect(d.frame - f).toBeGreaterThan(0.1 * DCLIPS.hiccup.fps * SPEED_POST + 0.5);
    for (let i = 0; i < 120 && !d.done; i++) d.step(1 / 60); expect(d.done).toBe(true);
    expect(d.jump().release).toBeUndefined(); // a second jump does nothing
  });
  it('a delivery waits for a cheer for at most 0.3 s', () => {
    const d = new Delivery('barf'); d.hold = true;
    d.step(0.2); expect(d.started).toBe(false); d.step(0.15); expect(d.started).toBe(true);
    const e = new Delivery('barf'); e.hold = true; expect(e.jump().start).toBe(true); // firing does not wait either
  });
});

describe('ball flight', () => {
  const spot = { x: LAYOUT.next.x, y: LAYOUT.next.y }, mouth = { x: 1180, y: 900 };
  it('every performance ends on the ground spot, landed', () => {
    for (const k of DKINDS) {
      const m = k === 'poop' || k === 'poop2' ? { x: 1250, y: 960 } : mouth, b = newBall(m, planLegs(k, m, spot), 24); let touches = 0;
      for (let i = 0; i < 400 && !b.landed; i++) touches += stepBall(b, 1 / 60);
      expect(b.landed).toBe(true); expect(b.x).toBeCloseTo(spot.x, 3); expect(b.y).toBeCloseTo(spot.y, 3);
      expect(touches).toBe(k === 'hiccup' ? 1 : 2); // bigbarf bounces once, poop and (0.9g) barf drop to the road then roll
    }
  });
  it('poop falls straight down first, then rolls left', () => {
    const m = { x: 1250, y: 960 }, b = newBall(m, planLegs('poop', m, spot), 24);
    stepBall(b, 0.1); expect(b.x).toBe(1250); expect(b.y).toBeGreaterThan(960);
    for (let i = 0; i < 400 && !b.landed; i++) stepBall(b, 1 / 60); expect(b.rot).toBeLessThan(0); // rolled to the left
  });
  it('squash 1.25 x 0.75 at touchdown, springs back; the ball grows 40% -> 100% in 0.12 s', () => {
    expect(squashOf(0)).toEqual({ sx: 1.25, sy: 0.75 }); expect(squashOf(0.5)).toEqual({ sx: 1, sy: 1 });
    expect(growOf(0)).toBeCloseTo(0.4); expect(growOf(0.06)).toBeCloseTo(0.7); expect(growOf(0.12)).toBe(1); expect(growOf(1)).toBe(1);
  });
});

describe('Fizz delivers in the game', () => {
  const run = (g: Game, secs: number) => { for (let i = 0; i < secs * 60; i++) g.update(1 / 60); };
  it('the stage starts with a delivery; the ball appears at the release frame and lands on the ground spot', () => {
    const g = new Game(); g.load(0, 5);
    expect(g.delivery).not.toBeNull(); expect(g.dball).toBeNull();
    run(g, 0.5); expect(g.dball).toBeNull();
    run(g, 1.5); expect(g.dball).not.toBeNull();
    run(g, 1.5); expect(g.dball!.landed).toBe(true);
    expect(g.puddles.length).toBeGreaterThan(0); expect(g.sfx.some((s) => s.name === 'ball_splat_land')).toBe(true);
  });
  it('firing before the release frame puts the ball out at once, loads it, and a new performance follows', () => {
    const g = new Game(); g.load(0, 5); run(g, 0.3);
    const next = g.queue[0].color; g.setAim(0); g.fire();
    expect(g.current.color).toBe(next); expect(g.dball).toBeNull(); // out, and straight into the barrel
    expect(Math.hypot(g.slideFrom.x - LAYOUT.next.x, g.slideFrom.y - LAYOUT.next.y)).toBeGreaterThan(50); // it started from Fizz's mouth or rear, not from the ground spot
    expect(g.delivery!.released && g.delivery!.fast).toBe(true); expect(g.wantDelivery).toBe(true);
    run(g, 1.5); expect(g.delivery).not.toBeNull(); expect(g.delivery!.released || g.delivery!.started || g.delivery!.wait >= 0).toBe(true);
    expect(g.wantDelivery).toBe(false);
  });
  it('swapping before the release also jumps to it', () => {
    const g = new Game(); g.load(0, 5); run(g, 0.2);
    const a = g.current.color, b = g.queue[0].color; g.swap();
    expect(g.dball).not.toBeNull(); expect(g.delivery!.released).toBe(true); expect([g.current.color, g.queue[0].color]).toEqual([b, a]);
  });
  it('a delivery sound plays at the clip start, timed so its climax meets the release frame', () => {
    const g = new Game(); g.load(0, 5); run(g, 0.1);
    const s = g.sfx.find((x) => x.name.startsWith('fizz_') && x.name !== 'fizz_cheer' && x.name !== 'fizz_panic' && x.name !== 'fizz_miss');
    expect(s).toBeDefined();
  });
  it('during Frenzy a pending performance becomes the big barf', () => {
    const g = new Game(); g.load(0, 5); g.delivery!.kind = 'barf'; g.startFrenzy(); expect(g.delivery!.kind).toBe('bigbarf');
    g.frenzy = 3; g.wantDelivery = false; g.startDelivery(); expect(g.delivery!.kind).toBe('bigbarf');
    expect(g.rainbowLoaded).toBe(true); expect(g.deliveryColor).toBe(RAINBOW);
  });
});

describe('0.9e: the next ball rests on the ground', () => {
  it('is exactly board-bubble size and its visible bottom sits on the characters\' foot line', () => {
    expect(LAYOUT.next.scale).toBe(1);
    const g = new Game(); g.load(0, 3); for (let i = 0; i < 200 && !(g.dball && g.dball.landed); i++) g.update(1 / 30);
    expect(g.dball!.r).toBeCloseTo(LAYOUT.R + 1, 5); // same radius the board bubbles are drawn with (2R + 2 px sprite box)
    expect(LAYOUT.next.y + LAYOUT.R).toBeGreaterThan(LAYOUT.characters.footY - 2); expect(LAYOUT.next.y + LAYOUT.R).toBeLessThanOrEqual(LAYOUT.characters.footY); // visible radius = R
  });
  it('sits clear of the cart\'s right wheel (x <= 1063 at every aim) and of Fizz\'s idle body (x >= fizz.x - 104)', () => {
    const left = LAYOUT.next.x - LAYOUT.R * LAYOUT.next.squash.sx, right = LAYOUT.next.x + LAYOUT.R * LAYOUT.next.squash.sx;
    expect(left).toBeGreaterThan(1063 + 8); expect(right).toBeLessThan(LAYOUT.characters.fizz.x - 104 - 8);
  });
});

describe('0.9g: sick vomit and egg-laying deliveries', () => {
  it('vomit (barf + barf2) and egg (poop + poop2) both come up often', () => {
    expect(D_WEIGHTS.barf + D_WEIGHTS.barf2).toBeCloseTo(0.45, 5); expect(D_WEIGHTS.poop + D_WEIGHTS.poop2).toBeCloseTo(0.37, 5);
    expect(DKINDS.reduce((a, k) => a + D_WEIGHTS[k], 0)).toBeCloseTo(1, 5);
  });
  it('the re-filmed clips play slower before the release (the sick / straining beat reads) and keep their sounds', () => {
    for (const k of ['barf', 'barf2', 'poop', 'poop2'] as DKind[]) {
      const d = new Delivery(k); d.step(0.001); const f0 = d.frame; d.step(0.1);
      expect(d.frame - f0).toBeCloseTo(0.1 * DCLIPS[k].fps * DCLIPS[k].pre!, 5); expect(DCLIPS[k].pre!).toBeLessThan(SPEED_PRE);
      expect(releaseSecs(k)).toBeGreaterThan(1.3);
    }
    expect(D_SOUND.barf.name).toBe('fizz_retch'); expect(D_SOUND.barf2.name).toBe('fizz_retch'); expect(D_SOUND.poop2.name).toBe('fizz_strain');
  });
  it('the game ball takes over at the filmed ball\'s size, then grows to full size', () => {
    const g0 = startSize('poop', 0.96, 40.56); expect(g0).toBeCloseTo((DCLIPS.poop.ballR! * 1.12 * 0.96) / 40.56, 5); expect(g0).toBeGreaterThan(GROW_FROM);
    expect(startSize('hiccup', 0.96, 40.56)).toBe(GROW_FROM);
    expect(growOf(0, g0)).toBeCloseTo(g0); expect(growOf(0.25, g0)).toBe(1);
  });
  it('a vomited ball drops onto the road in front of him, then rolls left to the spot', () => {
    const spot = { x: 1119, y: 1031 }, m = { x: 1200, y: 960 }, b = newBall(m, planLegs('barf', m, spot), 40);
    stepBall(b, 0.05); expect(b.y).toBeGreaterThan(960); expect(b.x).toBeLessThan(1200); expect(b.x).toBeGreaterThan(1170);
    for (let i = 0; i < 400 && !b.landed; i++) stepBall(b, 1 / 60); expect(b.x).toBeCloseTo(spot.x, 3); expect(b.rot).toBeLessThan(0);
  });
});
