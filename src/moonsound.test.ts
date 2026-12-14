import { describe, it, expect } from 'vitest';
// @ts-ignore (node types are not installed; vitest runs in node)
import { readFileSync } from 'node:fs';
import { Patches, MOON_SOUNDS } from './patches';

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
describe('moon sounds', () => {
  const moon = json('public/assets/patches/patches.json').zones.moon, manifest = json('public/audio/manifest.json');
  it('every cue lands inside its take and names a real sound at a finite volume', () => {
    for (const [take, cues] of Object.entries(MOON_SOUNDS)) for (const c of cues) {
      expect(c.f, take).toBeLessThan(moon.perf[take].frames);
      expect(manifest[c.name] ?? manifest.sounds?.[c.name], c.name).toBeTruthy();
      expect(c.volume > 0 && c.volume <= 20, `${take} ${c.name} ${c.volume}`).toBe(true);
    }
  });
  it('each cue fires once, in order, and a second play fires them again', () => {
    for (const take of Object.keys(MOON_SOUNDS)) {
      const p = new Patches({ fps: 24, order: ['moon'], zones: { moon } }, () => 0.5), got: number[] = [];
      p.onMoonCue = (c) => got.push(c.f); p.moonIdle = p.moonGag = 1e9;
      for (let run = 0; run < 2; run++) {
        got.length = 0; p.zones.moon.cue(take);
        for (let i = 0; i < 400; i++) p.update(1 / 60);
        expect(got, take).toEqual(MOON_SOUNDS[take].map((c) => c.f));
      }
    }
  });
});
