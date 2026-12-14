// Patch performances: the scene is ONE static picture (bg.jpg). Ambient motion is patches cut from full-scene video takes
// (tools/patches.py) laid back over it. Every performance starts and ends on the static picture, and a zone always plays its
// current performance to the end before another starts. No drawing here beyond blitting atlas frames.
//
// 0.9f - overlapping zones: patches.json lists `conflicts`, the pairs of performances (different zones) whose footprints paint the same pixels.
// Two of those never play at once unless they show the same take on the same source frame (then they paint identical pixels):
//  - performances cued together (one cue, a danger round, a Frenzy party, a linked gag) start source-aligned: each waits (source[0] - first) frames;
//  - the looping ambients (tube, sprinkler: both take A) run on one shared clock, so they always show the same source frame;
//  - a looping ambient in the way of anything else fades out over FADE frames (and comes back on the shared clock, fading in, once the way is clear);
//  - any other performance in the way: the newcomer waits (queued) up to WAIT_MAX seconds for it to end; if it is still in the way the newcomer is dropped.

/** source: [first, last] frame of the take the atlas was cut from (patches.py); used to start performances of one take in step. */
export interface Perf { file: string; x: number; y: number; w: number; h: number; frames: number; cols: number; fw: number; fh: number; fps: number; source?: [number, number] }
export interface PatchData { fps: number; order: string[]; zones: Record<string, { mode: 'box' | 'motion'; perf: Record<string, Perf> }>; conflicts?: [string, string][] }
export const FADE = 4; // frames: a looping ambient that is in the way fades out (or back in) over this many frames
export const WAIT_MAX = 2.5; // seconds a cued performance waits for an overlapping one to finish; then it is dropped (never painted over another)

/** Ambient idles with no gameplay trigger (0.9e): ONLY the tube (gentle), the sprinkler loop and the slime drip. Chimney smoke and clouds have no ambient take built, so nothing plays there.
 *  A zone picks `take` again a random `every` [min,max] seconds after the last one ended; `loop` plays back to back. Everything else in the scene moves only on a gameplay cue or a rare gag. */
export const AMBIENT: Record<string, { take: string; every?: [number, number]; loop?: boolean }> = {
  tube: { take: 'ambient', loop: true },
  sprinkler: { take: 'ambient', loop: true },
  slime: { take: 'ambient', every: [5, 14] },
};

type Entry = { zone: string; take: string };
const PARTY: Entry[] = [
  { zone: 'gnomes_left', take: 'party' }, { zone: 'gnomes_right', take: 'party' }, { zone: 'mailbox', take: 'party' }, { zone: 'windows', take: 'party' },
  { zone: 'sprinkler', take: 'party' }, { zone: 'slime', take: 'party' }, { zone: 'tube', take: 'party' },
]; // (0.9g: the moon is not in the party: it winks on stage clear and plays the slot machine on Frenzy, see MOON)
/**
 * Gameplay cues -> performances (0.9). Where several entries name the same zone, one of them is picked at random; one performance per zone at a time, always finishing.
 * Cues (set in game.ts): miss, missStreak2, missStreak3, push, drop4, mult2 (multiplier reached x2), mult3 (x3 or more), multiplierReset, pop5, frenzyOn, frenzyOff, dangerOn, dangerOff, stageClear.
 * Take names: ambient (A), react (B), rude (C), panic (D), party (E), neigh (F), mischief (G).
 */
export const CUES: Record<string, Entry[]> = {
  miss: [{ zone: 'mailbox', take: 'react' }, { zone: 'mailbox', take: 'rude' }], // chomp (B) or gag (C)
  missStreak2: [{ zone: 'moon', take: 'judge' }], // 0.9g: the moon's suspicious squint + eye roll
  missStreak3: [{ zone: 'gnomes_left', take: 'rude' }], // mooning
  mult2: [{ zone: 'tube', take: 'party' }], // tube pulse (E)
  mult3: [{ zone: 'tube', take: 'react' }], // flood of the dial face + squirt (B), x3 and up
  multiplierReset: [{ zone: 'tube', take: 'rude' }], // gauge drips blow a bubble (C)
  push: [
    { zone: 'gnomes_right', take: 'react' }, { zone: 'gnomes_right', take: 'panic' }, { zone: 'gnomes_left', take: 'panic' },
    { zone: 'windows', take: 'panic' }, { zone: 'lamp', take: 'mischief' },
  ],
  drop4: [{ zone: 'sprinkler', take: 'react' }], // geyser
  pop5: [{ zone: 'slime', take: 'react' }], // slime wobble
  frenzyOn: [{ zone: 'tube', take: 'react' }, { zone: 'moon', take: 'slot' }, { zone: 'transformer', take: 'mischief' }], // moon: slot-machine iris (0.9g)
  frenzyOff: [],
  dangerOn: [{ zone: 'moon', take: 'judge' }, { zone: 'moon', take: 'bug' }], // 0.9g: the moon judges you or gets a bug in the eye (one at random); the panic zones run separately (DANGER_PANIC)
  dangerOff: [],
  stageClear: [...PARTY, { zone: 'moon', take: 'wink' }], // the moon winks
};

/** Danger (0.9e): the panic performance plays ONCE on 2-3 random zones when danger starts, then on 1-2 random zones at most every DANGER_REPEAT seconds while it lasts; leaving danger stops the repeats.
 *  (The moon is not a panic zone: it has its own dangerOn cue in CUES, judge or bug.) */
export const DANGER_PANIC: Entry[] = [
  { zone: 'mailbox', take: 'panic' }, { zone: 'sprinkler', take: 'panic' }, { zone: 'tube', take: 'panic' }, { zone: 'gnomes_left', take: 'panic' }, { zone: 'gnomes_right', take: 'panic' },
];
export const DANGER_FIRST: [number, number] = [2, 3];
export const DANGER_AGAIN: [number, number] = [1, 2];
export const DANGER_REPEAT: [number, number] = [12, 16];
/** Frenzy party: PARTY plays once when Frenzy starts and once when it ends (not looped). */
/** Rare idle gags, one every GAG_EVERY seconds at random, never during danger. A gag is a group of performances that start together and count as one (a zone can only be in one performance at a time, so the group waits for all its zones). */
export const GAGS: { id: string; perfs: Entry[] }[] = [
  { id: 'moon', perfs: [{ zone: 'gnomes_left', take: 'rude' }] },
  { id: 'burp', perfs: [{ zone: 'gnomes_right', take: 'rude' }] },
  { id: 'neighbour', perfs: [{ zone: 'door', take: 'neigh' }, { zone: 'bin', take: 'neigh' }, { zone: 'chimney', take: 'neigh' }, { zone: 'clouds', take: 'neigh' }, { zone: 'lamp', take: 'neigh' }] },
  { id: 'hose', perfs: [{ zone: 'sprinkler', take: 'mischief' }] }, // 0.9f: one patch (gnomes, hose, sprinkler, spray); overlaps tube and gnomes_left, so they keep out
  { id: 'sling', perfs: [{ zone: 'gnomes_right', take: 'mischief' }, { zone: 'mailbox', take: 'mischief' }] },
];
export const GAG_EVERY: [number, number] = [70, 130]; // never while in danger

/** 0.9g the eyeball moon (tools/mooneye.py): its own little scheduler. While the moon zone is idle it plays an idle (blink / look-around) every
 *  IDLE_EVERY s, never the same one twice in a row; when its gag clock (GAG_EVERY s) has run out, the next idle slot plays a random gag instead,
 *  never the same gag twice in a row. Cues (CUES above) still reach it the normal way. Takes that were not built are simply left out. */
export const MOON = { idle: ['blink', 'look'], gags: ['wink', 'hangover', 'bug', 'doze', 'slot'], IDLE_EVERY: [5, 12] as [number, number], GAG_EVERY: [25, 50] as [number, number] };
/** Moon sounds, each on the frame (24 fps) where its move happens. `peak` is the loudness it should reach (dBFS); the source files differ a lot, so
 *  the volume is worked out from each file's own peak. Frames are read by the player, so a pause or a restart never leaves a late sound behind. */
export type MoonCue = { f: number; name: string; volume: number; rate?: number };
const PEAK: Record<string, number> = { scn_moon_blink: -20, scn_moon_gross: -18.7, scn_moon_panic: -0.1, scn_moon_shock: -16.4, scn_moon_slot: -22.6, scn_ooze_wobble: -4.4, scn_ooze_drip: -24.5, stick: -25, bounce: -23.7, swap: -3, ui_click: -32 };
const cue = (f: number, name: string, peak: number, rate = 1): MoonCue => ({ f, name, rate, volume: Math.round(100 * 10 ** ((peak - PEAK[name]) / 20) / (name.startsWith('scn_') ? 0.63 : 0.9)) / 100 });
export const MOON_SOUNDS: Record<string, MoonCue[]> = {
  wink: [cue(27, 'stick', -13, 0.8), cue(80, 'scn_moon_blink', -9), cue(81, 'scn_ooze_wobble', -12, 1.2), cue(88, 'stick', -13, 1.3)], // lids come half down, full wink, open
  hangover: [cue(27, 'scn_moon_gross', -9), cue(44, 'scn_ooze_wobble', -11, 0.6), cue(68, 'swap', -12, 0.7), cue(82, 'scn_moon_blink', -12, 0.8)], // veins, pupil swells, snaps small, recovers
  bug: [cue(8, 'scn_moon_panic', -8), cue(14, 'stick', -13, 1.3), cue(20, 'stick', -13, 1.5), cue(26, 'scn_ooze_drip', -10), cue(36, 'swap', -13, 1.2)], // smack, blinks, tear, opens
  doze: [cue(12, 'scn_ooze_wobble', -15, 0.55), cue(30, 'stick', -14, 0.7), cue(42, 'scn_moon_shock', -7), cue(56, 'bounce', -13, 1.2), cue(68, 'bounce', -13, 1.4), cue(74, 'bounce', -13, 1.3)], // droops, shuts, jolts, darts about
  slot: [cue(10, 'scn_moon_slot', -10), ...[19, 25, 32, 38, 44, 51, 57, 63, 70].map((f) => cue(f, 'ui_click', -13, 1.1)), cue(76, 'swap', -11, 0.7), cue(82, 'scn_ooze_wobble', -11, 1.3), cue(90, 'bounce', -10)], // spin with a tick per stop, double vision, settle
  judge: [cue(10, 'stick', -13, 0.8), cue(52, 'scn_moon_gross', -9, 0.8), cue(78, 'stick', -11, 0.7)], // lid slides, eye roll, disgusted stare
};
const LINK_TIMEOUT = 12; // a linked group gives up if some zone stays busy this long

/** One zone: idle (plate visible) -> playing one performance to its end -> idle. Cues that arrive while busy are queued, latest wins. */
export class Zone {
  /** t < 0: started but waiting |t| seconds to keep step with others of its group (plate still visible, the zone counts as busy).
   *  anchor: the clock time at which source frame 0 of the take would have shown (equal anchors and takes = identical pixels).
   *  fadeIn: started mid-loop on the shared clock. fadeOut: frames left of a fade-out (a looping ambient that is in the way). */
  playing: { take: string; t: number; anchor: number; at: number; fadeIn: number; fadeOut: number | null } | null = null;
  queued: string | null = null;
  queuedFor = 0;
  /** A linked performance is waiting for the other zones of its group: this zone starts nothing else meanwhile. */
  linkHold: string | null = null;
  nextAmbient: number;
  /** Called whenever a performance starts (sound hook). */
  onStart: ((take: string) => void) | null = null;
  /** May `take` start now? (Patches: the overlap rules; it may fade out a looping ambient in the way.) */
  gate: ((take: string, anchor: number) => boolean) | null = null;
  /** The shared clock (seconds) that keeps the looping ambients in step. */
  clock: () => number = () => 0;
  constructor(public name: string, public perf: Record<string, Perf>, public rand: () => number = Math.random) {
    const a = AMBIENT[name];
    this.nextAmbient = a ? (a.loop ? 0 : 1 + this.rand() * (a.every![1] - a.every![0]) + (a.every![0] - 1) * 0.3) : Infinity;
  }
  private src0(take: string) { return (this.perf[take].source?.[0] ?? 0) / this.perf[take].fps; }
  private anchorOf(take: string, t: number) { return this.clock() - t - this.src0(take); }
  private isLoop(take: string) { const a = AMBIENT[this.name]; return !!a?.loop && a.take === take; }
  /** Ask for a performance. Plays now if the zone is idle (after `delay` s, to keep step with its group), else replaces whatever is queued. Unknown takes are ignored. */
  cue(take: string, delay = 0) {
    if (!this.perf[take]) return;
    if (this.playing || this.linkHold || !this.allowed(take, -delay || 0)) { if (this.queued !== take) this.queuedFor = 0; this.queued = take; }
    else this.start(take, -delay || 0);
  }
  private allowed(take: string, t: number) { return !this.gate || this.gate(take, this.anchorOf(take, this.isLoop(take) ? this.phase(take) : t)); }
  /** Where the shared loop clock is in `take` (looping ambients start there). */
  private phase(take: string) { const p = this.perf[take], dur = p.frames / p.fps; return ((this.clock() % dur) + dur) % dur; }
  get idle() { return !this.playing && !this.queued; }
  /** Free for a rare gag: nothing queued, and at most an ambient idle running. */
  get free() { return !this.queued && !this.linkHold && (!this.playing || this.playing.take === AMBIENT[this.name]?.take); }
  /** Start a linked performance now (the group is ready); `delay` keeps it in step with the rest of the group. */
  startLinked(take: string, delay = 0) { this.linkHold = null; this.start(take, -delay || 0); }
  /** Fade out now (a looping ambient in the way of another zone). */
  fadeOut() { if (this.playing && this.playing.fadeOut === null) this.playing.fadeOut = FADE; }
  get fading() { return this.playing?.fadeOut != null; }
  private start(take: string, t: number) {
    this.playing = { take, t, anchor: this.anchorOf(take, t), at: this.clock(), fadeIn: 0, fadeOut: null };
    if (this.isLoop(take)) { // on the shared clock: a restart in the middle of the loop fades in
      const ph = this.phase(take);
      this.playing.t = ph; this.playing.anchor = this.anchorOf(take, ph); this.playing.fadeIn = ph * this.perf[take].fps >= 1 ? FADE : 0;
    }
    if (this.queued === take) this.queued = null;
    this.onStart?.(take);
  }
  update(dt: number) {
    const a = AMBIENT[this.name];
    if (this.playing) {
      const pl = this.playing, p = this.perf[pl.take];
      const was = pl.t; pl.t += dt;
      if (pl.fadeIn > 0 && was >= 0) pl.fadeIn = Math.max(0, pl.fadeIn - dt * p.fps);
      if (pl.fadeOut !== null) { pl.fadeOut -= dt * p.fps; if (pl.fadeOut > 0) return; this.playing = null; }
      else if (pl.t * p.fps + 1e-6 >= p.frames) {
        this.playing = null;
        if (!this.linkHold && !this.queued && a && pl.take === a.take && !a.loop) this.nextAmbient = a.every![0] + this.rand() * (a.every![1] - a.every![0]);
      } else return;
    }
    if (this.linkHold) return; // wait for the group
    if (this.queued) {
      this.queuedFor += dt; // (only while the zone itself is free: time spent waiting for an overlapping zone)
      if (this.allowed(this.queued, 0)) this.start(this.queued, 0);
      else if (this.queuedFor >= WAIT_MAX) this.queued = null;
      return;
    }
    if (a && this.perf[a.take]) {
      if (!a.loop) { this.nextAmbient -= dt; if (this.nextAmbient > 0) return; }
      if (this.allowed(a.take, 0)) this.start(a.take, 0);
    }
  }
  /** Current frame and its opacity, or null while idle (or waiting for its group). */
  frame(): { perf: Perf; file: string; f: number; alpha: number } | null {
    const pl = this.playing;
    if (!pl || pl.t < 0) return null;
    const p = this.perf[pl.take];
    const alpha = pl.fadeOut !== null ? Math.max(0, pl.fadeOut / FADE) : pl.fadeIn > 0 ? 1 - pl.fadeIn / FADE : 1;
    return { perf: p, file: p.file, f: Math.min(p.frames - 1, Math.floor(pl.t * p.fps + 1e-6)), alpha }; // (+1e-6: performances in step land on the same frame)
  }
}

export class Patches {
  zones: Record<string, Zone> = {};
  order: string[] = [];
  mode: Record<string, 'box' | 'motion'> = {};
  private img: Record<string, CanvasImageSource> = {};
  /** 0.9g perf: draws frame `f` of a patch file whose cell's top-left is at (x, y), kx / ky dest px per source px (render.ts -> frames.ts); used when no image was set. */
  drawFrame: ((ctx: CanvasRenderingContext2D, file: string, f: number, x: number, y: number, kx: number, ky: number) => boolean) | null = null;
  /** "zone/take" -> the performances of other zones that paint some of the same pixels (patches.json `conflicts`). */
  private conflict = new Map<string, Set<string>>();
  /** The shared clock (seconds of update time): keeps the looping ambients in step and orders the drawing. */
  now = 0;

  /** Sound hook: a performance of `zone` / `take` just started (x = the patch's centre on screen, for panning). */
  onStart: ((zone: string, take: string, x: number) => void) | null = null;
  gagTimer: number;
  /** Sound hook for MOON_SOUNDS: the playing moon take has reached a cue's frame. */
  onMoonCue: ((cue: MoonCue, x: number) => void) | null = null;
  private moonSeen: { playing: Zone['playing']; f: number } = { playing: null, f: -1 };
  /** Zones switched off (their assets stay on disk). (0.9c-0.9g the moon was off: its old takes split the iris; the 0.9g takes are filmed on the clean plate.) */
  static disabled = new Set<string>();
  /** The moon's scheduler (MOON): seconds to its next idle slot and to its next gag, and the last idle / gag it played. */
  moonIdle = 0; moonGag = 0; lastMoonIdle = ''; lastMoonGag = '';

  constructor(private data: PatchData | null, private rand: () => number = Math.random) {
    this.gagTimer = GAG_EVERY[0] + this.rand() * (GAG_EVERY[1] - GAG_EVERY[0]);
    this.moonIdle = this.between(MOON.IDLE_EVERY); this.moonGag = this.between(MOON.GAG_EVERY);
    if (!data) return;
    this.order = data.order.filter((z) => !Patches.disabled.has(z) && data.zones[z] && Object.keys(data.zones[z].perf).length);
    for (const [a, b] of data.conflicts ?? []) {
      if (!this.conflict.has(a)) this.conflict.set(a, new Set()); if (!this.conflict.has(b)) this.conflict.set(b, new Set());
      this.conflict.get(a)!.add(b); this.conflict.get(b)!.add(a);
    }
    for (const z of this.order) {
      const zone = new Zone(z, data.zones[z].perf, this.rand); this.zones[z] = zone; this.mode[z] = data.zones[z].mode;
      zone.onStart = (take) => {
        if (z === 'moon') { if (MOON.gags.includes(take)) this.lastMoonGag = take; else if (MOON.idle.includes(take)) this.lastMoonIdle = take; } // a cued gag counts too: never the same twice in a row
        const p = zone.perf[take]; this.onStart?.(z, take, p.x + p.w / 2);
      };
      zone.clock = () => this.now;
      zone.gate = (take, anchor) => this.gate(zone, take, anchor, false);
    }
  }
  files() { return this.order.flatMap((z) => Object.values(this.data!.zones[z].perf).map((p) => p.file)); }
  setImage(file: string, im: CanvasImageSource) { this.img[file] = im; }

  /** Do two performances of `take` show the same source frame? (Looping ambients: on the same clock, modulo the loop.) */
  private inStep(z: Zone, take: string, anchor: number, o: Zone) {
    const pl = o.playing!, p = o.perf[take], d = anchor - pl.anchor, eps = 1e-3; // group starts and the loop clock are exact
    if (AMBIENT[z.name]?.loop && AMBIENT[o.name]?.loop && AMBIENT[o.name].take === take) { const dur = p.frames / p.fps, m = ((d % dur) + dur) % dur; return m < eps || dur - m < eps; }
    return Math.abs(d) < eps;
  }
  /** The overlap rule (see the top of this file). May `zone` start `take` (source frame 0 at clock time `anchor`) now? Fades out looping ambients in the way unless `dry`. */
  private gate(zone: Zone, take: string, anchor: number, dry: boolean) {
    const mine = this.conflict.get(`${zone.name}/${take}`); if (!mine) return true;
    const meLoop = !!AMBIENT[zone.name]?.loop && AMBIENT[zone.name].take === take;
    const fade: Zone[] = [];
    for (const n of this.order) {
      const o = this.zones[n], pl = o.playing;
      if (o === zone || !pl || pl.fadeOut !== null || !mine.has(`${n}/${pl.take}`)) continue;
      if (pl.take === take && this.inStep(zone, take, anchor, o)) continue; // identical pixels
      if (AMBIENT[n]?.loop && AMBIENT[n].take === pl.take && !meLoop) { fade.push(o); continue; }
      return false;
    }
    if (!dry) for (const o of fade) o.fadeOut();
    return true;
  }
  /** Cue several performances as one group: those that can start now start source-aligned (each waits its take's source offset from the group's first frame). */
  private cueGroup(entries: Entry[]) {
    const base = new Map<string, number>();
    for (const e of entries) { const s = this.zones[e.zone].perf[e.take].source?.[0] ?? 0; base.set(e.take, Math.min(base.get(e.take) ?? Infinity, s)); }
    for (const e of entries) { const p = this.zones[e.zone].perf[e.take]; this.zones[e.zone].cue(e.take, ((p.source?.[0] ?? 0) - base.get(e.take)!) / p.fps); }
  }

  /** Fire a gameplay cue: one performance per zone (random among the takes the cue lists for it). */
  cue(name: string) {
    const byZone = new Map<string, string[]>();
    for (const c of CUES[name] ?? []) if (this.zones[c.zone]?.perf[c.take]) byZone.set(c.zone, [...(byZone.get(c.zone) ?? []), c.take]);
    this.cueGroup([...byZone].map(([zone, takes]) => ({ zone, take: takes[Math.floor(this.rand() * takes.length)] })));
    if (name === 'frenzyOn' || name === 'frenzyOff') this.cueGroup(PARTY.filter((e) => this.zones[e.zone]?.perf[e.take])); // party once (queued after a start reaction in the same zone)
    if (name === 'dangerOn') { this.inDanger = true; this.panic(DANGER_FIRST); this.dangerTimer = this.between(DANGER_REPEAT); }
    else if (name === 'dangerOff') this.inDanger = false;
  }
  inDanger = false; dangerTimer = 0;
  private between([lo, hi]: [number, number]) { return lo + this.rand() * (hi - lo); }
  /** The panic performance once on a random lo..hi of the (built) panic zones. */
  private panic(range: [number, number]) {
    const pool = DANGER_PANIC.filter((e) => this.zones[e.zone]?.perf[e.take]);
    for (let i = pool.length - 1; i > 0; i--) { const k = Math.floor(this.rand() * (i + 1)); [pool[i], pool[k]] = [pool[k], pool[i]]; }
    const n = Math.min(pool.length, range[0] + Math.floor(this.rand() * (range[1] - range[0] + 1)));
    this.cueGroup(pool.slice(0, n));
  }
  /** A linked group waiting for its zones: starts them all together once none is playing. */
  pendingGag: { perfs: Entry[]; wait: number } | null = null;
  /** Begin a linked group (all or nothing): its zones stop starting new things; when every one has finished its current performance (and no other
   *  overlapping performance is in the way) they all start together, source-aligned. */
  startGag(perfs: Entry[]) {
    const ok = perfs.filter((e) => this.zones[e.zone]?.perf[e.take]);
    if (!ok.length || this.pendingGag) return false; // entries whose performance was not built (nothing to show) are left out of the group
    for (const e of ok) this.zones[e.zone].linkHold = e.take;
    this.pendingGag = { perfs: ok, wait: 0 };
    return true;
  }
  update(dt: number) {
    this.now += dt;
    for (const z of this.order) this.zones[z].update(dt);
    const g = this.pendingGag;
    if (g) {
      g.wait += dt;
      const src = (e: Entry) => (this.zones[e.zone].perf[e.take].source?.[0] ?? 0) / this.zones[e.zone].perf[e.take].fps;
      const base = Math.min(...g.perfs.map(src));
      const anchor = this.now - base;
      if (g.perfs.every((e) => !this.zones[e.zone].playing) && g.perfs.every((e) => this.gate(this.zones[e.zone], e.take, anchor, true))) {
        for (const e of g.perfs) this.gate(this.zones[e.zone], e.take, anchor, false); // fade the looping ambients in the way
        for (const e of g.perfs) this.zones[e.zone].startLinked(e.take, src(e) - base);
        this.pendingGag = null;
      } else if (g.wait > LINK_TIMEOUT) { for (const e of g.perfs) this.zones[e.zone].linkHold = null; this.pendingGag = null; }
    }
    this.moonTick(dt);
    this.moonSoundTick();
    if (this.inDanger) { this.dangerTimer -= dt; if (this.dangerTimer <= 0) { this.panic(DANGER_AGAIN); this.dangerTimer = this.between(DANGER_REPEAT); } }
    this.gagTimer -= dt;
    if (this.gagTimer <= 0 && this.inDanger) this.gagTimer = 4; // no gags during danger
    else if (this.gagTimer <= 0 && !this.pendingGag) { // a rare idle gag, only when every zone it needs is quiet
      const ready = GAGS.filter((x) => x.perfs.some((e) => this.zones[e.zone]?.perf[e.take]) && x.perfs.every((e) => !this.zones[e.zone]?.perf[e.take] || this.zones[e.zone].free));
      if (ready.length) { const x = ready[Math.floor(this.rand() * ready.length)]; this.startGag(x.perfs); this.gagTimer = GAG_EVERY[0] + this.rand() * (GAG_EVERY[1] - GAG_EVERY[0]); }
      else this.gagTimer = 4;
    }
  }

  private moonSoundTick() {
    const z = this.zones.moon, pl = z?.playing; if (!pl) return;
    if (this.moonSeen.playing !== pl) this.moonSeen = { playing: pl, f: -1 };
    const fr = z.frame(); if (!fr) return;
    for (const c of MOON_SOUNDS[pl.take] ?? []) if (c.f > this.moonSeen.f && c.f <= fr.f) this.onMoonCue?.(c, fr.perf.x + fr.perf.w / 2);
    this.moonSeen.f = fr.f;
  }

  /** MOON: idle every IDLE_EVERY s while the moon is quiet (the clock only runs while it is idle, so a cue pushes the next idle back); a gag replaces the idle once its clock is out. */
  private moonTick(dt: number) {
    const z = this.zones.moon; if (!z) return;
    this.moonGag -= dt;
    if (!z.idle || z.linkHold) return;
    this.moonIdle -= dt; if (this.moonIdle > 0) return;
    const pick = (list: string[], last: string) => { const ok = list.filter((t) => z.perf[t]); const fresh = ok.length > 1 ? ok.filter((t) => t !== last) : ok; return fresh.length ? fresh[Math.floor(this.rand() * fresh.length)] : null; };
    const gag = this.moonGag <= 0 ? pick(MOON.gags, this.lastMoonGag) : null;
    const take = gag ?? pick(MOON.idle, this.lastMoonIdle);
    if (gag) { this.lastMoonGag = gag; this.moonGag = this.between(MOON.GAG_EVERY); } else if (take) this.lastMoonIdle = take;
    if (take) z.cue(take);
    this.moonIdle = this.between(MOON.IDLE_EVERY);
  }

  /** The playing zones in drawing order: ambients first (scene order), then the others by start time (overlapping ones only ever meet while
   *  an ambient fades out, or in step: identical pixels). */
  drawOrder() {
    const amb = (n: string) => this.zones[n].playing?.take === AMBIENT[n]?.take;
    const on = this.order.filter((n) => this.zones[n].playing);
    return [...on.filter(amb), ...on.filter((n) => !amb(n)).sort((a, b) => this.zones[a].playing!.at - this.zones[b].playing!.at)];
  }
  /** Draw every playing zone. All patches (the ooze too) sit under the bubbles, so drips hang behind the balls. */
  draw(ctx: CanvasRenderingContext2D) {
    for (const name of this.drawOrder()) {
      const fr = this.zones[name].frame(); if (!fr) continue;
      const p = fr.perf, im = this.img[p.file]; if (!im && !this.drawFrame) continue;
      const ga = ctx.globalAlpha; if (fr.alpha < 1) ctx.globalAlpha = ga * fr.alpha;
      if (im) ctx.drawImage(im, (fr.f % p.cols) * p.fw, Math.floor(fr.f / p.cols) * p.fh, p.fw, p.fh, p.x, p.y, p.w, p.h);
      else this.drawFrame!(ctx, p.file, fr.f, p.x, p.y, p.w / p.fw, p.h / p.fh);
      ctx.globalAlpha = ga;
    }
  }
}
