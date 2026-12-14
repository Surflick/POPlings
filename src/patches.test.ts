import { describe, it, expect } from 'vitest';
import { Zone, Patches, CUES, AMBIENT, GAGS, GAG_EVERY, DANGER_REPEAT, WAIT_MAX, MOON, type Perf, type PatchData } from './patches';
import realData from '../public/assets/patches/patches.json';

const perf = (frames: number): Perf => ({ file: 'x.webp', x: 0, y: 0, w: 10, h: 10, frames, cols: 4, fw: 10, fh: 10, fps: 24 });
const run = (z: Zone, secs: number, dt = 1 / 60) => { for (let t = 0; t < secs; t += dt) z.update(dt); };

Patches.disabled.clear(); // (0.9g: nothing is switched off any more; kept so a future switch-off does not break these tests)
describe('patch zone state machine', () => {
  it('is idle (plate visible) until cued, plays one performance to its end, then idles', () => {
    const z = new Zone('mailbox', { react: perf(24) });
    expect(z.frame()).toBeNull();
    z.cue('react'); expect(z.frame()!.f).toBe(0);
    run(z, 0.5); expect(z.frame()!.f).toBeGreaterThan(8);
    run(z, 0.6); expect(z.frame()).toBeNull();
  });
  it('never interrupts: a cue while busy is queued, only the latest is kept, and it plays after the current one', () => {
    const z = new Zone('moon', { react: perf(24), shock: perf(12), ambient: perf(48) });
    z.cue('ambient'); run(z, 0.2);
    z.cue('react'); z.cue('shock');
    expect(z.playing!.take).toBe('ambient'); expect(z.queued).toBe('shock');
    run(z, 1.6); expect(z.playing!.take).toBe('ambient'); // 2 s long, still going
    run(z, 0.5); expect(z.playing!.take).toBe('shock');
    run(z, 1); expect(z.playing).toBeNull();
  });
  it('ambient starts at random intervals within the configured range, and the sprinkler loops back to back', () => {
    const [lo, hi] = AMBIENT.slime.every!;
    const z = new Zone('slime', { ambient: perf(24) }, () => 0.5);
    let starts = 0, last = 0, gaps: number[] = [], time = 0, was = false;
    for (let i = 0; i < 60 * 80; i++) { z.update(1 / 60); time += 1 / 60; const on = !!z.playing; if (on && !was) { starts++; if (starts > 1) gaps.push(time - last); } if (!on && was) last = time; was = on; }
    expect(starts).toBeGreaterThan(4); for (const g of gaps) { expect(g).toBeGreaterThanOrEqual(lo - 0.1); expect(g).toBeLessThanOrEqual(hi + 0.1); }
    AMBIENT.testloop = { take: 'ambient', loop: true };
    const s = new Zone('testloop', { ambient: perf(24) }); s.update(1 / 60); expect(s.playing).not.toBeNull();
    run(s, 1.1); expect(s.playing).not.toBeNull(); delete AMBIENT.testloop;
  });
  it('a cue for a take the zone does not have is ignored', () => {
    const z = new Zone('moon', { ambient: perf(12) }); z.cue('nope'); expect(z.playing).toBeNull();
  });
  it('gameplay cues reach their zones', () => {
    const p = new Patches({ fps: 24, order: ['mailbox', 'slime'], zones: { mailbox: { mode: 'box', perf: { react: perf(24) } }, slime: { mode: 'motion', perf: { react: perf(24) } } } });
    p.cue('miss'); expect(p.zones.mailbox.playing).not.toBeNull(); expect(p.zones.slime.playing).toBeNull();
    p.cue('pop5'); expect(p.zones.slime.playing).not.toBeNull();
    expect(Object.keys(CUES).sort()).toEqual(['dangerOff', 'dangerOn', 'drop4', 'frenzyOff', 'frenzyOn', 'miss', 'missStreak2', 'missStreak3', 'mult2', 'mult3', 'multiplierReset', 'pop5', 'push', 'stageClear']);
  });
  it('multiplier cues: x2 pulses the tube (take E), x3 and up floods it (take B); a reset blows the drips bubble (take C)', () => {
    expect(CUES.mult2).toEqual([{ zone: 'tube', take: 'party' }]); expect(CUES.mult3).toEqual([{ zone: 'tube', take: 'react' }]); expect(CUES.multiplierReset).toEqual([{ zone: 'tube', take: 'rude' }]);
  });
  it('Frenzy start plays flood + moon slot machine + transformer sparks, then the party takes follow once (not on the moon)', () => {
    const z = (...t: string[]) => ({ mode: 'box' as const, perf: Object.fromEntries(t.map((k) => [k, perf(24)])) });
    const p = new Patches({ fps: 24, order: ['tube', 'moon', 'transformer', 'mailbox'], zones: { tube: z('react', 'party'), moon: z('slot', 'party'), transformer: z('mischief'), mailbox: z('party') } });
    p.cue('frenzyOn');
    expect(p.zones.tube.playing!.take).toBe('react'); expect(p.zones.moon.playing!.take).toBe('slot'); expect(p.zones.transformer.playing!.take).toBe('mischief'); expect(p.zones.mailbox.playing!.take).toBe('party');
    for (let t = 0; t < 1.2; t += 1 / 60) p.update(1 / 60); expect(p.zones.tube.playing!.take).toBe('party'); expect(p.zones.moon.playing).toBeNull();
    for (let t = 0; t < 1.2; t += 1 / 60) p.update(1 / 60); expect(p.zones.tube.playing).toBeNull();
  });
  it('two performances for one zone and cue: one is picked at random, never both', () => {
    const mk2 = (r: number) => new Patches({ fps: 24, order: ['mailbox'], zones: { mailbox: { mode: 'box', perf: { react: perf(24), rude: perf(24) } } } }, () => r);
    const a = mk2(0.1); a.cue('miss'); expect(a.zones.mailbox.playing!.take).toBe('react');
    const b = mk2(0.9); b.cue('miss'); expect(b.zones.mailbox.playing!.take).toBe('rude');
  });
  const zs = (...names: string[]) => Object.fromEntries(names.map((n) => [n, { mode: 'box' as const, perf: { panic: perf(12), party: perf(12), ambient: perf(12), rude: perf(12), react: perf(12), mischief: perf(12) } }]));
  const sim = (p: Patches, secs: number, onStart?: (z: string, t: string, now: number) => void) => { let now = 0; p.onStart = (z, t) => onStart?.(z, t, now); for (; now < secs; now += 1 / 30) p.update(1 / 30); };
  it('only tube, sprinkler and slime idle on their own', () => {
    expect(Object.keys(AMBIENT).sort()).toEqual(['slime', 'sprinkler', 'tube']);
  });
  it('no gnome / mailbox / window / lamp performance without a trigger over 60 simulated seconds', () => {
    const names = ['tube', 'sprinkler', 'slime', 'windows', 'door', 'bin', 'lamp', 'transformer', 'gnomes_left', 'gnomes_right', 'mailbox'];
    const p = new Patches({ fps: 24, order: names, zones: zs(...names) }, () => 0.5); // first rare gag is due at 100 s
    const seen = new Set<string>(); sim(p, 60, (z) => seen.add(z));
    for (const z of ['gnomes_left', 'gnomes_right', 'mailbox', 'windows', 'door', 'bin', 'lamp', 'transformer']) expect(seen.has(z)).toBe(false);
    expect(seen.has('tube') && seen.has('sprinkler')).toBe(true);
  });
  it('danger: panic once on 2-3 zones at entry, then 1-2 zones every 12-16 s while it lasts, none after leaving', () => {
    const names = ['mailbox', 'sprinkler', 'tube', 'gnomes_left', 'gnomes_right'];
    const mk = () => new Patches({ fps: 24, order: names, zones: zs(...names) }, Math.random);
    for (let trial = 0; trial < 20; trial++) {
      const p = mk(); const starts: number[] = []; let now = 0; p.onStart = (_z, t) => { if (t === 'panic') starts.push(now); };
      p.cue('dangerOn'); const first = starts.length; expect(first).toBeGreaterThanOrEqual(2); expect(first).toBeLessThanOrEqual(3);
      for (; now < 70; now += 1 / 30) p.update(1 / 30);
      const groups: number[] = []; for (const t of starts.slice(first)) if (!groups.length || t - groups[groups.length - 1] > 1) groups.push(t);
      expect(groups.length).toBeGreaterThanOrEqual(3); expect(groups.length).toBeLessThanOrEqual(5); // 70 s / 12-16 s
      const all = [0, ...groups]; for (let i = 1; i < all.length; i++) { expect(all[i] - all[i - 1]).toBeGreaterThanOrEqual(DANGER_REPEAT[0] - 0.6); expect(all[i] - all[i - 1]).toBeLessThanOrEqual(DANGER_REPEAT[1] + 1); }
      const per = (g: number) => starts.slice(first).filter((t) => t >= g && t < g + 1).length; for (const g of groups) { expect(per(g)).toBeGreaterThanOrEqual(1); expect(per(g)).toBeLessThanOrEqual(2); }
      p.cue('dangerOff'); for (const end = now + 2; now < end; now += 1 / 30) p.update(1 / 30); const n = starts.length; // a queued one may still finish for (const end = now + 60; now < end; now += 1 / 30) p.update(1 / 30); expect(starts.length).toBe(n);
    }
  });
  it('Frenzy party plays once at the start and once at the end, never looped', () => {
    const names = ['gnomes_left', 'mailbox', 'tube']; const p = new Patches({ fps: 24, order: names, zones: zs(...names) }, () => 0.5);
    const party: number[] = []; let now = 0; p.onStart = (_z, t) => { if (t === 'party') party.push(now); };
    p.cue('frenzyOn');
    for (; now < 30; now += 1 / 30) p.update(1 / 30); expect(party.length).toBe(3);
    p.cue('frenzyOff'); for (const end = now + 30; now < end; now += 1 / 30) p.update(1 / 30); expect(party.length).toBe(6);
  });
  it('rare idle gags fire only inside 70-130 s, only on quiet zones, never during danger', () => {
    expect(GAG_EVERY).toEqual([70, 130]);
    const mk = () => new Patches({ fps: 24, order: ['gnomes_left', 'gnomes_right'], zones: { gnomes_left: { mode: 'box', perf: { rude: perf(24) } }, gnomes_right: { mode: 'box', perf: { rude: perf(24) } } } }, () => 0.5);
    const p = mk(); expect(GAGS.length).toBe(5); expect(p.gagTimer).toBeCloseTo(100, 5);
    for (let t = 0; t < 99; t += 1 / 30) p.update(1 / 30); expect(p.zones.gnomes_left.playing || p.zones.gnomes_right.playing).toBeFalsy();
    for (let t = 0; t < 2; t += 1 / 30) p.update(1 / 30); expect(p.zones.gnomes_left.playing || p.zones.gnomes_right.playing).toBeTruthy();
    const d = mk(); d.cue('dangerOn'); let any = false; for (let t = 0; t < 400; t += 1 / 30) { d.update(1 / 30); if (d.pendingGag) any = true; } expect(any).toBe(false);
  });
  it('a linked gag starts all its zones together, waiting for a looping zone to finish its pass, and keeps them on the same source frame', () => {
    const z = (src: number, ...t: string[]) => ({ mode: 'box' as const, perf: Object.fromEntries(t.map((k) => [k, { ...perf(24), source: [src, src + 23] as [number, number] }])) });
    const p = new Patches({ fps: 24, order: ['gnomes_right', 'mailbox'], zones: { gnomes_right: z(8, 'mischief'), mailbox: z(14, 'react', 'mischief') } });
    p.zones.mailbox.cue('react'); for (let t = 0; t < 0.3; t += 1 / 60) p.update(1 / 60);
    expect(p.startGag(GAGS.find((g) => g.id === 'sling')!.perfs)).toBe(true);
    for (let t = 0; t < 0.6; t += 1 / 60) p.update(1 / 60);
    expect(p.zones.gnomes_right.playing).toBeNull(); expect(p.zones.mailbox.playing!.take).toBe('react'); // still waiting: the running performance is not cut off
    for (let t = 0; t < 0.2; t += 1 / 60) p.update(1 / 60);
    expect(p.zones.gnomes_right.playing!.take).toBe('mischief'); expect(p.zones.mailbox.playing!.take).toBe('mischief');
    // the mailbox take starts 6 source frames later (14 vs 8): it waits 6 frames, then both always show the same source frame
    expect(p.zones.mailbox.frame()).toBeNull();
    for (let t = 0; t < 0.5; t += 1 / 60) p.update(1 / 60);
    expect(8 + p.zones.gnomes_right.frame()!.f).toBe(14 + p.zones.mailbox.frame()!.f);
  });
  it('the hose gag is one patch (sprinkler/mischief); gnomes_left has no hose performance', () => {
    expect(GAGS.find((g) => g.id === 'hose')!.perfs).toEqual([{ zone: 'sprinkler', take: 'mischief' }]);
  });
  // 0.9f overlap rules
  const sz = (frames: number, ...t: string[]) => ({ mode: 'box' as const, perf: Object.fromEntries(t.map((k) => [k, { ...perf(frames), source: [0, frames - 1] as [number, number] }])) });
  const playing = (p: Patches) => Object.keys(p.zones).filter((n) => p.zones[n].frame());
  it('two overlapping performances of different takes never show at once (the later waits for the earlier)', () => {
    const p = new Patches({ fps: 24, order: ['gnomes_right', 'mailbox'], zones: { gnomes_right: sz(24, 'react'), mailbox: sz(24, 'react') }, conflicts: [['gnomes_right/react', 'mailbox/react']] });
    p.zones.gnomes_right.cue('react'); for (let t = 0; t < 0.25; t += 1 / 60) p.update(1 / 60);
    p.cue('miss'); // mailbox chomp while the gnomes jump
    let both = false, mailboxAt = -1;
    for (let t = 0; t < 3; t += 1 / 60) { p.update(1 / 60); if (playing(p).length > 1) both = true; if (mailboxAt < 0 && p.zones.mailbox.playing) mailboxAt = t; }
    expect(both).toBe(false); expect(mailboxAt).toBeGreaterThan(0.6); expect(mailboxAt).toBeLessThan(0.85); // when the 1 s jump ends
  });
  it('a cue blocked by a long overlapping performance waits at most WAIT_MAX, then is dropped (never painted over it)', () => {
    const p = new Patches({ fps: 24, order: ['mailbox', 'gnomes_right'], zones: { gnomes_right: sz(120, 'react'), mailbox: sz(24, 'react') }, conflicts: [['gnomes_right/react', 'mailbox/react']] });
    p.zones.gnomes_right.cue('react'); for (let t = 0; t < 0.2; t += 1 / 60) p.update(1 / 60); p.cue('miss');
    expect(p.zones.mailbox.queued).toBe('react');
    let played = false, droppedAt = -1;
    for (let t = 0; t < 6; t += 1 / 60) { p.update(1 / 60); if (p.zones.mailbox.playing) played = true; if (droppedAt < 0 && !p.zones.mailbox.queued) droppedAt = t; }
    expect(played).toBe(false); expect(droppedAt).toBeGreaterThan(WAIT_MAX - 0.05); expect(droppedAt).toBeLessThan(WAIT_MAX + 0.1);
  });
  it('the looping ambients (tube, sprinkler) run on one clock; one in the way fades out and comes back in step', () => {
    const p = new Patches({ fps: 24, order: ['tube', 'sprinkler'], zones: { tube: sz(48, 'ambient', 'react'), sprinkler: sz(48, 'ambient', 'react') },
      conflicts: [['tube/ambient', 'sprinkler/ambient'], ['tube/react', 'sprinkler/ambient'], ['tube/ambient', 'sprinkler/react']] }, () => 0.5);
    const inStep = () => { const a = p.zones.tube.frame(), b = p.zones.sprinkler.frame(); return !a || !b || a.f === b.f; };
    for (let t = 0; t < 1.3; t += 1 / 60) { p.update(1 / 60); expect(inStep()).toBe(true); }
    expect(p.zones.tube.playing && p.zones.sprinkler.playing).toBeTruthy();
    p.cue('mult3'); // tube flood (queued until the tube's own pass ends): the sprinkler loop is in the way and fades out
    while (p.zones.tube.playing?.take !== 'react') p.update(1 / 60);
    expect(p.zones.sprinkler.fading).toBe(true);
    for (let t = 0; t < 0.25; t += 1 / 60) p.update(1 / 60);
    expect(p.zones.sprinkler.playing).toBeNull(); // faded out, waits while the flood plays
    for (let t = 0; t < 2.2; t += 1 / 60) p.update(1 / 60);
    expect(p.zones.tube.playing!.take).toBe('ambient'); expect(p.zones.sprinkler.playing!.take).toBe('ambient');
    for (let t = 0; t < 3; t += 1 / 60) { p.update(1 / 60); expect(inStep()).toBe(true); }
  });
  it('a restart in the middle of the shared loop fades in over FADE frames, on the same frame as the other loop', () => {
    const src = (n: number): Perf => ({ ...perf(n), source: [0, n - 1] });
    const p = new Patches({ fps: 24, order: ['tube', 'sprinkler'], zones: { tube: { mode: 'box', perf: { ambient: src(48) } }, sprinkler: { mode: 'box', perf: { ambient: src(48), react: src(24) } } },
      conflicts: [['tube/ambient', 'sprinkler/react'], ['tube/ambient', 'sprinkler/ambient']] });
    for (let t = 0; t < 0.5; t += 1 / 60) p.update(1 / 60);
    p.zones.sprinkler.cue('react'); // queued until the sprinkler's pass ends (2 s); then the tube loop fades out under the geyser
    while (p.zones.sprinkler.playing?.take !== 'react') p.update(1 / 60);
    expect(p.zones.tube.fading).toBe(true);
    for (let t = 0; t < 0.3; t += 1 / 60) p.update(1 / 60);
    expect(p.zones.tube.playing).toBeNull();
    while (p.zones.sprinkler.playing?.take === 'react') p.update(1 / 60); p.update(1 / 60); // the 1 s geyser is over at ~3 s: the loop clock is half-way through a pass
    const fr = p.zones.tube.frame()!; expect(fr).not.toBeNull(); expect(fr.f).toBeGreaterThan(20); expect(fr.alpha).toBeLessThan(1);
    for (let t = 0; t < 0.3; t += 1 / 60) p.update(1 / 60);
    expect(p.zones.tube.frame()!.alpha).toBe(1);
    expect(p.zones.tube.frame()!.f).toBe(p.zones.sprinkler.frame()!.f);
  });
  it('with the real patches.json: over 20 simulated minutes of random cues and gags, two overlapping performances never show different pictures at once', () => {
    const data = realData as unknown as PatchData;
    expect(data.zones.gnomes_left.perf.mischief).toBeUndefined(); expect(data.zones.sprinkler.perf.mischief.frames).toBeGreaterThan(121);
    const conf = new Set(data.conflicts!.map(([a, b]) => `${a}|${b}`));
    expect(conf.has('sprinkler/mischief|gnomes_left/rude') || conf.has('gnomes_left/rude|sprinkler/mischief')).toBe(true);
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const p = new Patches(data, rnd); const cues = Object.keys(CUES); let bad = 0, hose = 0;
    p.onStart = (z, t) => { if (z === 'sprinkler' && t === 'mischief') hose++; };
    for (let i = 0; i < 60 * 60 * 20; i++) {
      if (rnd() < 1 / 90) p.cue(cues[Math.floor(rnd() * cues.length)]);
      if (rnd() < 1 / 3000) p.startGag(GAGS.find((g) => g.id === 'hose')!.perfs);
      p.update(1 / 60);
      const vis = p.order.filter((n) => p.zones[n].frame() && !p.zones[n].fading);
      for (let a = 0; a < vis.length; a++) for (let b = a + 1; b < vis.length; b++) {
        const A = p.zones[vis[a]], B = p.zones[vis[b]], ka = `${vis[a]}/${A.playing!.take}`, kb = `${vis[b]}/${B.playing!.take}`;
        if (!conf.has(`${ka}|${kb}`) && !conf.has(`${kb}|${ka}`)) continue;
        const sa = A.perf[A.playing!.take].source![0] + A.frame()!.f, sb = B.perf[B.playing!.take].source![0] + B.frame()!.f;
        if (A.playing!.take !== B.playing!.take || sa !== sb) bad++;
      }
    }
    expect(hose).toBeGreaterThan(2); expect(bad).toBe(0);
  });
  it('the onStart hook reports every performance start', () => {
    const p = new Patches({ fps: 24, order: ['moon'], zones: { moon: { mode: 'box', perf: { slot: perf(24) } } } }); const seen: string[] = [];
    p.onStart = (z, t) => seen.push(`${z}_${t}`); p.cue('frenzyOn'); expect(seen).toEqual(['moon_slot']);
  });
});

describe('0.9g eyeball moon', () => {
  const all = [...MOON.idle, ...MOON.gags, 'judge'];
  const mk = (r: () => number = Math.random, takes = all) => new Patches({ fps: 24, order: ['moon'], zones: { moon: { mode: 'box', perf: Object.fromEntries(takes.map((t) => [t, perf(24)])) } } }, r);
  it('the moon is switched on and is no panic / party zone', () => {
    expect(Patches.disabled.has('moon')).toBe(false);
    expect(CUES.stageClear.filter((e) => e.zone === 'moon')).toEqual([{ zone: 'moon', take: 'wink' }]);
    expect(CUES.frenzyOff.some((e) => e.zone === 'moon')).toBe(false);
  });
  it('idles: blink / look every 5-12 s after the last one ended, never twice in a row; a gag every 25-50 s in place of an idle, never twice in a row', () => {
    for (let trial = 0; trial < 10; trial++) {
      const p = mk(); const log: [number, string][] = []; let now = 0; p.onStart = (_z, t) => log.push([now, t]);
      let endAt = 0; let was = false;
      for (; now < 600; now += 1 / 30) {
        p.update(1 / 30); const on = !!p.zones.moon.playing;
        if (on && !was) { const gap = now - endAt; expect(gap).toBeGreaterThanOrEqual(MOON.IDLE_EVERY[0] - 0.1); expect(gap).toBeLessThanOrEqual(MOON.IDLE_EVERY[1] + 0.1); }
        if (!on && was) endAt = now; was = on;
      }
      const idles = log.filter(([, t]) => MOON.idle.includes(t)).map(([, t]) => t), gags = log.filter(([, t]) => MOON.gags.includes(t));
      for (let i = 1; i < idles.length; i++) expect(idles[i]).not.toBe(idles[i - 1]);
      for (let i = 1; i < gags.length; i++) { expect(gags[i][1]).not.toBe(gags[i - 1][1]); expect(gags[i][0] - gags[i - 1][0]).toBeGreaterThanOrEqual(MOON.GAG_EVERY[0] - 0.1); expect(gags[i][0] - gags[i - 1][0]).toBeLessThanOrEqual(MOON.GAG_EVERY[1] + MOON.IDLE_EVERY[1] + 1.1); }
      expect(gags.length).toBeGreaterThanOrEqual(8); expect(idles.length).toBeGreaterThan(gags.length);
      expect(log.some(([, t]) => t === 'judge')).toBe(false); // judge only on a cue
    }
  });
  it('cues: two misses -> judge, danger -> judge or bug, Frenzy -> slot, stage clear -> wink', () => {
    const one = (cue: string, r = 0.5) => { const p = mk(() => r); let s = ''; p.onStart = (_z, t) => { s = t; }; p.cue(cue); return s; };
    expect(one('missStreak2')).toBe('judge'); expect(one('frenzyOn')).toBe('slot'); expect(one('stageClear')).toBe('wink');
    expect(one('dangerOn', 0.1)).toBe('judge'); expect(one('dangerOn', 0.9)).toBe('bug');
  });
  it('takes that were not built are left out (only Sheet A)', () => {
    const p = mk(Math.random, ['blink', 'look', 'wink', 'hangover']); const seen = new Set<string>(); p.onStart = (_z, t) => seen.add(t);
    for (let t = 0; t < 300; t += 1 / 30) p.update(1 / 30);
    expect([...seen].sort()).toEqual(['blink', 'hangover', 'look', 'wink']);
  });
});
