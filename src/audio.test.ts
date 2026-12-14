import { describe, it, expect } from 'vitest';
// @ts-ignore -- tests run in node; the project has no @types/node
import { readFileSync, existsSync } from 'node:fs';
import { audio, pickVariant } from './audio';
import { Game } from './game';
import { D_SOUND, BUILDUPS, RELIEF_DELAY, releaseSecs, type DKind } from './delivery';

describe('variant picking', () => {
  it('never repeats the last one and reaches every other one', () => {
    for (const n of [2, 3, 4]) for (let last = 0; last < n; last++) {
      const got = new Set(Array.from({ length: 200 }, (_, i) => pickVariant(n, last, i / 200)));
      expect(got.has(last)).toBe(false); expect(got.size).toBe(n - 1);
      for (const v of got) expect(v >= 0 && v < n).toBe(true);
    }
    expect(pickVariant(1, 0, 0.7)).toBe(0); expect(pickVariant(3, undefined, 0.999999)).toBe(2);
  });
});

describe('cutting a build-up', () => {
  it('play() never repeats a variant, and cut() stops the playing and scheduled sources of that name only', () => {
    const made: { stopped: boolean; buffer: any }[] = [];
    const node = () => ({ gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} });
    const a = audio as any;
    a.ctx = { currentTime: 0, createGain: node, createBufferSource: () => { const s = { stopped: false, buffer: null as any, playbackRate: { value: 1 }, connect() {}, start() {}, stop() { s.stopped = true; } }; made.push(s); return s; } };
    a.sfxBus = {}; a.buffers.set('fizz_retch', [{ duration: 2, id: 0 }, { duration: 2, id: 1 }, { duration: 2, id: 2 }]); a.buffers.set('fizz_vomit', [{ duration: 1 }]);
    for (let i = 0; i < 30; i++) audio.play('fizz_retch', { delay: i % 2 });
    for (let i = 1; i < made.length; i++) expect(made[i].buffer).not.toBe(made[i - 1].buffer);
    audio.play('fizz_vomit'); audio.cut('fizz_retch');
    expect(made.slice(0, 30).every((s) => s.stopped)).toBe(true); expect(made[30].stopped).toBe(false);
    a.ctx = null; a.buffers.clear(); a.voices = [];
  });
});

/** Run one performance and note when each sound was asked for (seconds since the clip started). */
function perform(kind: DKind, fireAt = Infinity) {
  const g = new Game(); g.load(0, 5); g.delivery!.kind = kind; g.sfx = [];
  const d = g.delivery!, dt = 1 / 60, log: { name: string; t: number; delay: number }[] = [];
  let t = 0, released = Infinity, fired = false;
  for (let i = 0; i < 180; i++) {
    if (!fired && t >= fireAt) { fired = true; g.setAim(0); g.fire(); } else g.update(dt);
    t += dt; if (d.released && released === Infinity) released = t;
    for (const s of g.sfx.splice(0)) log.push({ name: s.name, t, delay: s.delay ?? 0 });
    if (released < Infinity && t > released + 0.2) break;
  }
  return { log: log.filter((s) => s.name.startsWith('fizz_') || s.name === 'stop_buildup'), released, at: (n: string) => log.filter((s) => s.name === n) };
}

describe('delivery sound events', () => {
  for (const kind of ['barf', 'barf2', 'bigbarf', 'poop', 'poop2'] as DKind[]) {
    it(`${kind}: build-up with the clip, cut and replaced by the release sound exactly at the release`, () => {
      const s = D_SOUND[kind], r = perform(kind), up = r.at(s.name), out = r.at(s.release!);
      expect(BUILDUPS).toContain(s.name);
      expect(up.length).toBe(1); expect(up[0].t).toBeLessThan(0.05); expect(up[0].delay).toBe(0);
      expect(out.length).toBe(1); expect(out[0].t).toBeCloseTo(r.released, 5); expect(out[0].delay).toBe(0);
      expect(Math.abs(r.released - releaseSecs(kind))).toBeLessThan(0.08);
      expect(r.at('stop_buildup')[0].t).toBeCloseTo(r.released, 5);
      expect(r.log.findIndex((x) => x.name === 'stop_buildup')).toBeLessThan(r.log.findIndex((x) => x.name === s.release));
      if (s.after) { expect(r.at(s.after)[0].delay).toBe(RELIEF_DELAY); expect(r.at(s.after)[0].t).toBeCloseTo(r.released, 5); }
    });
  }
  it('vomit is retch -> vomit, egg is strain -> plop -> relief, hiccup unchanged', () => {
    expect([D_SOUND.bigbarf.name, D_SOUND.bigbarf.release, D_SOUND.bigbarf.after]).toEqual(['fizz_retch', 'fizz_vomit', undefined]);
    expect([D_SOUND.poop.name, D_SOUND.poop.release, D_SOUND.poop.after]).toEqual(['fizz_strain', 'fizz_plop', 'fizz_relief']);
    expect(D_SOUND.hiccup).toEqual({ name: 'fizz_hiccup', peak: 1.2 });
  });
  it('firing early cuts the build-up and plays the release at once, without the relief sigh', () => {
    const r = perform('poop', 0.5);
    expect(r.at('stop_buildup')[0].t).toBeCloseTo(r.released, 5); expect(r.released).toBeLessThan(0.6);
    expect(r.at('fizz_plop')[0].t).toBeCloseTo(r.released, 5); expect(r.at('fizz_relief').length).toBe(0);
  });
});

describe('audio manifest', () => {
  it('lists files that exist, with one duration each, and the variant counts of audio v2', () => {
    const m = JSON.parse(readFileSync('public/audio/manifest.json', 'utf8'));
    for (const e of Object.values<any>(m)) { expect(e.durations.length).toBe(e.files.length); for (const f of e.files) expect(existsSync(`public/audio/${f}`)).toBe(true); }
    expect(['fizz_retch', 'fizz_vomit', 'fizz_strain', 'fizz_plop', 'fizz_relief'].map((n) => m[n].files.length)).toEqual([3, 4, 3, 4, 2]);
  });
});
