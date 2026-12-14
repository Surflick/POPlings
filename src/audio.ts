// Sound engine (Web Audio). Everything here is optional: if public/audio/manifest.json or any file is missing or broken, the game runs silently and never throws.
//
// manifest.json: { "<logical name>": { files: string[], durations: number[], loop: boolean, plays_when?: string } }, files relative to /audio/.
// Mix (audio-brief-v1.md section 5): music about 60%, scene sounds about 70% of gameplay sounds and panned to where the patch is, at most 4 pops at once,
// pops staggered and rising in pitch (done by game.ts through `rate` and `delay`), music ducked by 30% for half a second on big stings.

export interface PlayOpts {
  /** Random pitch spread, +-fraction (default 0.08). Use 0 for sounds whose pitch carries meaning. */
  pitchJitter?: number;
  volume?: number;
  /** -1 (left) .. 1 (right). */
  pan?: number;
  /** Fixed pitch multiplier on top of the jitter. */
  rate?: number;
  /** Seconds from now. */
  delay?: number;
  /** Seconds to skip at the start of the file (the climax of a delivery sound meets its release frame). */
  offset?: number;
  /** Voices in the same group share a cap (MAX_GROUP). */
  group?: string;
}
interface Entry { files: string[]; durations?: number[]; loop?: boolean }

const MAX_GROUP = 4;           // never more than 4 pops at once
const MUSIC_VOL = 0.6, SFX_VOL = 0.9, SCENE_VOL = 0.7 * 0.9, XFADE = 0.04;
const KEY = 'poplings.sound';
/** Character mouth sounds: one at a time per name (a looping panic clip must not stack up). */
const NO_OVERLAP = new Set(['pop_cheer', 'pop_panic', 'pop_miss', 'pop_bored', 'pop_melt', 'fizz_cheer', 'fizz_panic', 'fizz_miss']);
const rand = Math.random;
/** Which of `n` variants to play: random, never the one played last time. `r` is uniform [0,1). */
export function pickVariant(n: number, last: number | undefined, r: number): number {
  if (n <= 1) return 0;
  if (last === undefined || last < 0 || last >= n) return Math.min(n - 1, Math.floor(r * n));
  const i = Math.min(n - 2, Math.floor(r * (n - 1)));
  return i >= last ? i + 1 : i;
}

/** The patch-performance -> sound table, in one place: `<zone>_<take>`. Scene sounds are quieter and panned by the patch's x on screen. */
export const SCENE_SOUND: Record<string, string> = {
  slime_ambient: 'scn_ooze_drip', slime_react: 'scn_ooze_wobble', slime_party: 'scn_ooze_wobble',
  tube_react: 'scn_tube_surge', tube_rude: 'scn_pipe_leak', tube_panic: 'scn_pipe_rattle', tube_party: 'scn_ooze_wobble',
  sprinkler_react: 'scn_geyser', sprinkler_party: 'scn_geyser', sprinkler_panic: 'scn_sputter', sprinkler_mischief: 'scn_hose_bulge',
  // 0.9g moon eye: the idles (blink, look) are silent; the gags and cued takes reuse the old moon sounds
  moon_wink: 'scn_moon_blink', moon_hangover: 'scn_moon_gross', moon_bug: 'scn_moon_panic', moon_doze: 'scn_moon_shock', moon_slot: 'scn_moon_slot', moon_judge: 'scn_moon_gross',
  windows_ambient: 'scn_window_blink', windows_panic: 'scn_window_blink', windows_party: 'scn_window_disco',
  mailbox_react: 'scn_mailbox_chomp', mailbox_rude: 'scn_mailbox_gag', mailbox_panic: 'scn_mailbox_chatter', mailbox_party: 'scn_mailbox_headbang', mailbox_mischief: 'scn_mailbox_chomp',
  gnomes_right_react: 'scn_gnome_jump', gnomes_left_rude: 'scn_gnome_moon', gnomes_right_rude: 'scn_gnome_burp', gnomes_right_mischief: 'scn_gnome_jump',
  gnomes_left_panic: 'scn_gnome_panic', gnomes_right_panic: 'scn_gnome_panic', gnomes_left_party: 'scn_gnome_party', gnomes_right_party: 'scn_gnome_party',
  transformer_panic: 'scn_zap', transformer_mischief: 'scn_zap',
};
/** Zones whose ambient idle is a continuous sound: the loop starts with the zone's first idle performance and keeps running (scn_sprinkler, scn_tube_idle). */
export const SCENE_LOOP: Record<string, string> = { sprinkler_ambient: 'scn_sprinkler', tube_ambient: 'scn_tube_idle' };
/** Sounds that make the music duck for half a second. */
const DUCKERS = new Set(['frenzy_start', 'lose', 'win', 'sting_win', 'sting_lose', 'sting_title']);

class Looper { // a looping buffer with a short equal-gain crossfade at the loop point (hides a click if the file's ends do not match)
  private timer = 0; private nextAt = 0; private live: { src: AudioBufferSourceNode; g: GainNode }[] = [];
  constructor(private ctx: AudioContext, private buf: AudioBuffer, private out: AudioNode) {}
  start() {
    this.nextAt = this.ctx.currentTime + 0.03; this.seg(true); this.timer = window.setInterval(() => this.tick(), 150);
  }
  private tick() { while (this.nextAt - this.ctx.currentTime < 0.5) this.seg(false); }
  private seg(first: boolean) {
    const c = this.ctx, b = this.buf, x = Math.min(XFADE, b.duration / 4), at = this.nextAt;
    const g = c.createGain(), src = c.createBufferSource(); src.buffer = b; src.connect(g); g.connect(this.out);
    g.gain.setValueAtTime(first ? 1 : 0, at); if (!first) g.gain.linearRampToValueAtTime(1, at + x);
    g.gain.setValueAtTime(1, at + b.duration - x); g.gain.linearRampToValueAtTime(0, at + b.duration);
    src.start(at); this.live.push({ src, g }); src.onended = () => { this.live = this.live.filter((l) => l.src !== src); };
    this.nextAt = at + b.duration - x;
  }
  stop() { clearInterval(this.timer); for (const l of this.live) { try { l.src.stop(); } catch { /* already stopped */ } } this.live = []; }
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private manifest: Record<string, Entry> | null = null;
  private raw = new Map<string, ArrayBuffer[]>();
  private buffers = new Map<string, AudioBuffer[]>();
  private master!: GainNode; private musicBus!: GainNode; private sfxBus!: GainNode;
  private layers: Record<string, { gain: GainNode; looper: Looper | null; level: number }> = {};
  private loops = new Map<string, { looper: Looper; gain: GainNode }>();
  private voices: { start: number; end: number; group: string; name: string; src?: AudioBufferSourceNode; g?: GainNode }[] = [];
  private last = new Map<string, number>();
  private duckUntil = 0; private pauseLevel = 1;
  muted: boolean;
  /** 0.9f: player volumes 0..1 (settings menu, src/ui/progress.ts); applied to the sfx and music buses. */
  sfxVol = 0.9; musicVol = 0.7;
  /** True once the manifest loaded and at least one sound decoded. */
  ready = false;

  constructor() {
    let m = false; try { m = localStorage.getItem(KEY) === 'off'; } catch { /* storage blocked */ }
    this.muted = m;
  }

  /** Fetch the manifest and the files it lists (raw bytes; decoding waits for the first click, when the AudioContext may start). Never throws. */
  async load(base = 'audio/') {
    try {
      const res = await fetch(base + 'manifest.json');
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return;
      const m = (await res.json()) as Record<string, Entry>;
      if (!m || typeof m !== 'object') return;
      this.manifest = m;
      await Promise.all(Object.entries(m).map(async ([name, e]) => {
        const files = Array.isArray(e?.files) ? e.files : [];
        const got = await Promise.all(files.map(async (f) => {
          try { const r = await fetch(base + f); if (!r.ok || (r.headers.get('content-type') ?? '').includes('html')) return null; return await r.arrayBuffer(); } catch { return null; }
        }));
        const ok = got.filter((b): b is ArrayBuffer => !!b);
        if (ok.length) this.raw.set(name, ok);
      }));
    } catch { /* silent */ }
  }

  has(name: string) { return this.raw.has(name) || this.buffers.has(name); }

  /** Call from the first click / key: starts the AudioContext, decodes what was fetched and starts the music. */
  async unlock() {
    if (this.ctx || !this.manifest) { if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {}); if (this.ctx || !this.manifest) return; }
    try {
      const ctx = new AudioContext(); this.ctx = ctx;
      this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : 1; this.master.connect(ctx.destination);
      this.musicBus = ctx.createGain(); this.musicBus.gain.value = MUSIC_VOL; this.musicBus.connect(this.master);
      this.sfxBus = ctx.createGain(); this.sfxBus.gain.value = this.sfxVol; this.sfxBus.connect(this.master);
      if (ctx.state === 'suspended') await ctx.resume();
      for (const [name, list] of this.raw) {
        const out: AudioBuffer[] = [];
        for (const b of list) { try { out.push(await ctx.decodeAudioData(b.slice(0))); } catch { /* not decodable: skipped */ } }
        if (out.length) this.buffers.set(name, out);
      }
      this.raw.clear(); this.ready = this.buffers.size > 0;
      for (const n of ['music_main', 'music_danger', 'music_frenzy']) {
        const b = this.buffers.get(n)?.[0]; if (!b) continue;
        const gain = ctx.createGain(); gain.gain.value = 0; gain.connect(this.musicBus);
        this.layers[n] = { gain, looper: null, level: 0 };
      }
      this.startLayer('music_main'); this.layers.music_main && (this.layers.music_main.gain.gain.value = 1, this.layers.music_main.level = 1);
    } catch { this.ctx = null; }
  }

  private startLayer(n: string) {
    const L = this.layers[n]; const b = this.buffers.get(n)?.[0]; if (!L || !b || !this.ctx) return;
    L.looper?.stop(); L.looper = new Looper(this.ctx, b, L.gain); L.looper.start();
  }

  /** Play a one-shot (a random variant of `name`, never the same one twice in a row). Silent if the sound does not exist. */
  play(name: string, o: PlayOpts = {}) {
    const ctx = this.ctx; if (!ctx || this.muted) return;
    const bufs = this.buffers.get(name); if (!bufs?.length) return;
    const now = ctx.currentTime, at = now + (o.delay ?? 0), pick = pickVariant(bufs.length, this.last.get(name), rand()), buf = bufs[pick];
    const rate = (o.rate ?? 1) * (1 + (rand() * 2 - 1) * (o.pitchJitter ?? 0.08)), dur = buf.duration / rate;
    this.voices = this.voices.filter((v) => v.end > now - 0.1);
    if (o.group && this.voices.filter((v) => v.group === o.group && v.start <= at && v.end > at).length >= MAX_GROUP) return; // at most 4 pops at once
    if (NO_OVERLAP.has(name) && this.voices.some((v) => v.name === name && v.end > at)) return;
    this.last.set(name, pick);
    const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
    const g = ctx.createGain(); g.gain.value = (o.volume ?? 1) * (name.startsWith('scn_') ? SCENE_VOL : SFX_VOL);
    this.voices.push({ start: at, end: at + dur, group: o.group ?? '', name, src, g });
    src.connect(g); let tail: AudioNode = g;
    if (o.pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, o.pan)); g.connect(p); tail = p; }
    tail.connect(this.sfxBus); src.start(at, Math.min(buf.duration - 0.05, Math.max(0, o.offset ?? 0)));
    if (DUCKERS.has(name)) this.duck(0.3, 0.5);
  }
  /** Cut every playing or scheduled one-shot of `name` (40 ms fade). */
  cut(name: string) {
    const ctx = this.ctx; if (!ctx) return; const t = ctx.currentTime;
    this.voices = this.voices.filter((v) => {
      if (v.name !== name) return true;
      try { if (v.g) { v.g.gain.setValueAtTime(v.g.gain.value, t); v.g.gain.linearRampToValueAtTime(0, t + 0.04); } v.src?.stop(t + 0.05); } catch { /* already stopped */ }
      return false;
    });
  }
  /** Pan from a screen x (0..1920). */
  panOf(x: number | undefined) { return x === undefined ? 0 : Math.max(-0.8, Math.min(0.8, (x / 960 - 1) * 0.8)); }

  /** Loop a sound until stop(name). */
  loop(name: string, volume = 1, pan = 0) {
    const ctx = this.ctx, b = this.buffers.get(name)?.[0]; if (!ctx || !b || this.loops.has(name)) return;
    const gain = ctx.createGain(); gain.gain.setValueAtTime(0, ctx.currentTime); gain.gain.linearRampToValueAtTime(volume * (name.startsWith('scn_') ? SCENE_VOL : SFX_VOL), ctx.currentTime + 0.25);
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; gain.connect(p); p.connect(this.sfxBus); } else gain.connect(this.sfxBus);
    const looper = new Looper(ctx, b, gain); looper.start(); this.loops.set(name, { looper, gain });
  }
  stop(name: string) {
    const l = this.loops.get(name), ctx = this.ctx; if (!l || !ctx) return; this.loops.delete(name);
    l.gain.gain.cancelScheduledValues(ctx.currentTime); l.gain.gain.setValueAtTime(l.gain.gain.value, ctx.currentTime); l.gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.3);
    window.setTimeout(() => l.looper.stop(), 400);
  }

  /** Quiet the music by `amount` (0.3 = 30%) for `secs`. */
  duck(amount: number, secs: number) { if (this.ctx) this.duckUntil = Math.max(this.duckUntil, this.ctx.currentTime + secs); this.duckAmount = amount; }
  private duckAmount = 0.3;

  /**
   * Call every frame: music layers follow the game. main always plays; danger fades in while in danger; frenzy replaces main during Frenzy;
   * the stage-end stingers play over a quieter bed; pause lowers everything.
   */
  setState(s: { danger: boolean; frenzy: boolean; state: string }, dt: number) {
    const ctx = this.ctx; if (!ctx) return;
    const play = s.state === 'play' || s.state === 'paused' || s.state === 'menu'; // 0.9f: the title and level screens keep the main music
    const want: Record<string, number> = { music_main: s.frenzy || !play ? (play ? 0 : 0.25) : 1, music_danger: s.danger && !s.frenzy && s.state === 'play' ? 1 : 0, music_frenzy: s.frenzy && play ? 1 : 0 };
    for (const [n, L] of Object.entries(this.layers)) {
      const to = want[n] ?? 0, was = L.level;
      if (to > 0.01 && was < 0.01 && n !== 'music_main') this.startLayer(n); // a layer restarts from its top each time it comes in
      L.level += (to - L.level) * Math.min(1, dt * 3.5);
      if (Math.abs(L.level - to) < 0.004) L.level = to;
      L.gain.gain.value = L.level;
    }
    if (!play) this.stop('danger_loop');
    const ducked = ctx.currentTime < this.duckUntil ? 1 - this.duckAmount : 1;
    this.pauseLevel += ((s.state === 'paused' ? 0.35 : 1) - this.pauseLevel) * Math.min(1, dt * 6);
    this.musicBus.gain.value = MUSIC_VOL * this.musicVol * ducked * this.pauseLevel;
  }

  setMuted(m: boolean) {
    this.muted = m; try { localStorage.setItem(KEY, m ? 'off' : 'on'); } catch { /* storage blocked */ }
    if (this.ctx) this.master.gain.value = m ? 0 : 1;
  }
  /** Player volumes from the settings menu (0..1 each). */
  setVolumes(sfx: number, music: number) {
    this.sfxVol = Math.max(0, Math.min(1, sfx)); this.musicVol = Math.max(0, Math.min(1, music));
    if (this.ctx) this.sfxBus.gain.value = this.sfxVol; // the music bus follows in setState every frame
  }
  toggleMute() { this.setMuted(!this.muted); return this.muted; }
}

export const audio = new AudioEngine();
