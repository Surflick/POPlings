import { describe, it, expect } from 'vitest';
// @ts-ignore (node types are not installed; tests run in node)
import { existsSync } from 'node:fs';
import { WORLDS } from './worlds';
import { STAGES } from './game';

describe('worlds', () => {
  it('has one world per level, each with its own picture on disk', () => {
    expect(WORLDS).toHaveLength(STAGES.length); expect(new Set(WORLDS.map((w) => w.bg)).size).toBe(WORLDS.length);
    for (const w of WORLDS) expect(existsSync(`public/${w.bg}`), w.bg).toBe(true);
  });
  it('names only use letters the clay alphabet has, and the ROWS tag stays on screen', () => {
    for (const w of WORLDS) { expect(w.name).toMatch(/^[A-Z ]+$/); expect(w.nailX).toBeGreaterThan(1720); expect(w.nailX).toBeLessThan(1862); }
  });
});
