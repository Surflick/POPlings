// Build 0.9f: title screen, level picker, pause menu, settings, stage clear / fail panels and the first-play tutorial.
// Everything is drawn from the junkyard sign sprites cut by tools/uikit.py (public/assets/ui: a dark tin board on planks, cream tin plates, bottle caps,
// a padlock, clay stars and a clay arrow, the POPLINGS title sign) plus the game's own clay glyph text and clay balls. Nothing is a flat web widget:
// panels hang on chains and swing in, plates are bolted onto the chalkboard at a slight tilt, sliders are rows of clay beads.
import { Game, STAGES, W, H, DIFFICULTIES } from '../game';
import { LAYOUT } from '../layout';
import { WORLDS } from '../worlds';
import { audio } from '../audio';
import { text, textWidth, getImg, loadPic, wantWorld, softShadow, PAUSE_BTN, type Pic } from '../render';
import * as P from './progress';
import { powerCaption } from '../powerfx';
import { ITEM_POWER, POWER_TEXT } from '../logic';

type Screen = 'title' | 'levels' | 'settings' | 'none' | 'pause' | 'clear' | 'fail';
interface Btn { id: string; x: number; y: number; w: number; h: number; label: string; size?: number; plate?: number; tilt?: number; dim?: boolean; /** a choice not picked: greyed until hovered */ off?: boolean; /** room kept free at the plate's ends (default 110) */ pad?: number; /** not a button: no hover */ still?: boolean }
interface Anim { hover: number; press: number; wob: number }

const N = STAGES.length;
const ui: Record<string, Pic> = {};
const UI_SPRITES = ['title', 'panel', 'plate1', 'plate2', 'plate3', 'plate4', 'cap_red', 'cap_cream', 'cap_blue', 'padlock', 'star', 'star2', 'star_grey', 'arrow'];
export function loadUi(): Promise<void> {
  return Promise.all(UI_SPRITES.map((k) => loadPic(`assets/ui/${k}.png`).then((im) => { ui[k] = im; }, () => {}))).then(() => undefined); // 0.9g perf: ImageBitmaps (stay decoded)
}

// ---- drawing helpers
/** 9-slice: the sprite's corners keep their shape (scaled by `k`), edges and middle stretch. `ins` = [left, top, right, bottom] in sprite px. */
function nine(ctx: CanvasRenderingContext2D, im: Pic | undefined, ins: number[], x: number, y: number, w: number, h: number, k: number) {
  if (!im) return;
  const [l, t, r, b] = ins, sw = im.width, sh = im.height, L = l * k, T = t * k, Rr = r * k, B = b * k;
  const sx = [0, l, sw - r, sw], dx = [x, x + L, x + w - Rr, x + w], sy = [0, t, sh - b, sh], dy = [y, y + T, y + h - B, y + h];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const a = sx[i + 1] - sx[i], c = sy[j + 1] - sy[j], dw = dx[i + 1] - dx[i], dh = dy[j + 1] - dy[j];
    if (a > 0 && c > 0 && dw > 0 && dh > 0) ctx.drawImage(im, sx[i], sy[j], a, c, dx[i], dy[j], dw + 0.5, dh + 0.5); // +0.5: no hairline seams
  }
}
const PANEL_INS = [170, 330, 170, 150], PANEL_K = 0.7; // dark tin board on two planks; the chains and top bolts sit in the top band
const PLATE_INS = [80, 62, 80, 62];
/** Clay text shrunk to fit `maxW`. */
function fitText(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, maxW: number, fill: string, shadow: string, outline = 0) {
  const w = textWidth(s, size), sz = w > maxW ? size * (maxW / w) : size;
  text(ctx, s, x, y, sz, fill, shadow, 'center', outline);
}
const ease = (k: number) => 1 - (1 - k) ** 3;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

// ---- tutorial (first play, skippable, replayable from settings)
interface Step { lines: [string, string]; rect: [number, number, number, number]; capY: number; advance: 'fire' | 'swap' | 'click'; /** 0.9g: light up a board bubble instead of `rect` (falls back to `rect` when there is none) */ target?: 'clear' }
const DY = LAYOUT.dangerY, CH = LAYOUT.characters, TAG = LAYOUT.rowsTag;
export const TUTORIAL: Step[] = [
  { lines: ['AIM WITH THE MOUSE. CLICK TO SHOOT.', 'GO ON, SPLAT SOMETHING.'], rect: [800, 420, 320, 660], capY: 250, advance: 'fire' },
  { lines: ['MATCH 3+ OF A COLOUR AND THEY POP.', 'CLEAR BUBBLES HOLD FREE POWER-UPS.'], rect: [603, 61, 712, 330], capY: 560, advance: 'click' },
  { lines: ['POP A BUBBLE TO USE WHAT IS INSIDE.', 'BOMB BLASTS. BOLT ZAPS A ROW. ICE STOPS ROWS.'], rect: [603, 61, 712, 330], capY: 590, advance: 'click', target: 'clear' }, // 0.9g
  { lines: ['FIZZ BARFS UP YOUR NEXT BALL. GROSS.', 'RIGHT-CLICK OR S TO SWAP. NO REFUNDS.'], rect: [LAYOUT.next.x - 70, 800, CH.fizz.x - LAYOUT.next.x + 220, 280], capY: 560, advance: 'swap' },
  { lines: ['NEW ROWS DROP ON A CLOCK: WATCH THE TOP.', 'ROWS: HOW MANY ARE STILL COMING.'], rect: [1335, 280, TAG.nail.x - 1335 + 90, 200], capY: 640, advance: 'click' },
  { lines: ['BALLS CROSS THE DOTTED LINE...', '...AND YOU ARE TOAST, PAL.'], rect: [603, DY - 45, 712, 90], capY: 330, advance: 'click' },
  { lines: ['CHAIN POPS CRANK THE COMBO METER.', 'PEG IT FOR FRENZY. GO NUTS.'], rect: [190, 380, 320, 330], capY: 800, advance: 'click' },
];

export class Menu {
  screen: Screen = 'title';
  /** Where SETTINGS goes back to. */
  private back: Screen = 'title';
  private t = 0; private openT = 0; private endT = -1; private openedAt = 0;
  private anim = new Map<string, Anim>();
  private mx = -1; private my = -1;
  private drag: 'sfx' | 'music' | null = null;
  private result: { stars: number; newBest: boolean; best: number; score: number; stage: number } | null = null;
  private recorded = false; private starSnd = 0;
  tut: { step: number; t: number } | null = null;
  progress: P.Progress; settings: P.Settings;
  private store: P.Store | null;
  private dimLayer: HTMLCanvasElement | null = null;
  private dimKey = ''; // 0.9g perf: the lit rect the dim layer was built for

  constructor(private g: Game, store: P.Store | null = (() => { try { return localStorage; } catch { return null; } })()) {
    this.store = store;
    this.progress = P.loadProgress(store, N);
    try { if (new URLSearchParams(location.search).has('all')) this.progress.unlocked = N - 1; } catch { /* no page (tests) */ } // ?all = every level open, for showing the game around
    wantWorld(P.continueStage(this.progress));
    this.settings = P.loadSettings(store);
    this.applyAudio();
    g.toMenu();
  }
  private applyAudio() { audio.setVolumes(this.settings.sfx, this.settings.music); audio.setMuted(this.settings.mute); }
  private saveSettings() { P.saveSettings(this.store, this.settings); }

  // ---- flow
  private open(s: Screen) { this.screen = s; this.openT = 0; this.openedAt = performance.now(); this.starSnd = 0; this.anim.clear(); this.drag = null; }
  startStage(i: number) {
    this.g.difficulty = this.settings.difficulty; this.g.load(Math.max(0, Math.min(N - 1, i))); this.open('none'); this.recorded = false; this.endT = -1; this.result = null;
    if (!this.settings.tutorialDone) this.startTutorial();
    this.intro = this.tut ? 9 : 0;
  }
  /** Seconds since the level started: its name drops in over the lower board for a moment. */
  private intro = 9;
  startTutorial() { this.tut = { step: 0, t: 0 }; }
  private endTutorial() { this.tut = null; this.settings.tutorialDone = true; this.saveSettings(); }
  pause() { if (this.g.state !== 'play' || this.screen !== 'none') return; if (this.tut) this.endTutorial(); this.g.state = 'paused'; audio.play('pause', { pitchJitter: 0 }); this.open('pause'); }
  resume() { if (this.g.state === 'paused') this.g.state = 'play'; this.open('none'); }
  toTitle(levels = false) { this.tut = null; this.g.toMenu(); this.open(levels ? 'levels' : 'title'); }
  /** True while a menu or panel owns the mouse (the game gets no aim or shots). */
  get modal() { return this.screen !== 'none'; }

  update(dt: number) {
    this.t += dt; this.openT += dt; if (this.screen === 'none') this.intro += dt;
    if (this.tut) this.tut.t += dt;
    for (const a of this.anim.values()) { a.press = Math.max(0, a.press - dt); a.wob *= Math.exp(-dt * 5); }
    if (this.screen === 'clear' && this.result && this.starSnd < this.result.stars && this.openT > 0.45 + this.starSnd * 0.32) audio.play('combo_up', { pitchJitter: 0, rate: [1, 1.12, 1.26][this.starSnd++] }); // one clunk per star as it lands
    const g = this.g;
    if (this.screen === 'none' && (g.state === 'win' || g.state === 'lose')) {
      if (this.tut) this.endTutorial();
      if (!this.recorded) {
        this.recorded = true; this.endT = 0;
        if (g.state === 'win') { const r = P.recordClear(this.progress, g.stage, g.score); P.saveProgress(this.store, this.progress); this.result = { ...r, score: g.score, stage: g.stage }; }
        else this.result = { stars: 0, newBest: false, best: this.progress.best[g.stage], score: g.score, stage: g.stage };
      }
      this.endT += dt;
      if (this.endT > 1.5) this.open(g.state === 'win' ? 'clear' : 'fail'); // let Pop and Fizz celebrate / melt first
    }
  }

  // ---- buttons per screen (panel coordinates are final, settled positions)
  private panelBox(): { x: number; y: number; w: number; h: number } {
    const h = this.screen === 'settings' ? 960 : this.screen === 'clear' ? 960 : this.screen === 'fail' ? 830 : 880; // bottoms at y 760..890: Pop's and Fizz's heads stay in view below
    const w =this.screen === 'settings' || this.screen === 'clear' ? 700 : 640;
    return { x: 959 - w / 2, y: -70, w, h };
  }
  private buttons(): Btn[] {
    const s = this.screen, cx = 959;
    if (s === 'title') return [
      { id: 'play', x: cx, y: 510, w: 430, h: 124, label: 'PLAY', size: 62, plate: 0, tilt: -0.02 },
      { id: 'settings', x: cx, y: 650, w: 370, h: 100, label: 'SETTINGS', size: 46, plate: 2, tilt: -0.015 },
    ];
    if (s === 'levels') return [
      ...DIFFICULTIES.map((d, i) => { const on = this.settings.difficulty === d; return { id: `diff_${d}`, x: 772 + 187 * i, y: 712, w: on ? 196 : 178, h: on ? 88 : 78, label: d.toUpperCase(), size: on ? 38 : 32, plate: on ? 0 : 2, tilt: [0.03, -0.015, 0.025][i], off: !on, pad: 34 }; }),
      { id: 'back', x: 742, y: 822, w: 230, h: 84, label: 'BACK', size: 40, plate: 2, tilt: 0.03 },
    ];
    if (s === 'pause') return [
      { id: 'resume', x: cx, y: 335, w: 420, h: 98, label: 'RESUME', size: 48, plate: 0, tilt: -0.015 },
      { id: 'restart', x: cx, y: 440, w: 420, h: 98, label: 'RESTART LEVEL', size: 40, plate: 1, tilt: 0.02 },
      { id: 'settings', x: cx, y: 545, w: 420, h: 98, label: 'SETTINGS', size: 44, plate: 2, tilt: -0.01 },
      { id: 'menu', x: cx, y: 650, w: 420, h: 98, label: 'MAIN MENU', size: 44, plate: 3, tilt: 0.015 },
    ];
    if (s === 'settings') return [
      { id: 'difficulty', x: cx, y: 545, w: 500, h: 86, label: `DIFFICULTY: ${this.settings.difficulty.toUpperCase()}`, size: 36, plate: 0, tilt: -0.012 },
      { id: 'mute', x: cx, y: 636, w: 360, h: 86, label: this.settings.mute ? 'SOUND: MUTED' : 'SOUND: ON', size: 38, plate: 1, tilt: 0.015 },
      { id: 'tutorial', x: cx, y: 727, w: 460, h: 86, label: 'REPLAY TUTORIAL', size: 38, plate: 2, tilt: -0.015 },
      { id: 'back', x: cx, y: 818, w: 280, h: 86, label: 'BACK', size: 42, plate: 3, tilt: 0.02 },
    ];
    if (s === 'clear') {
      const last = (this.result?.stage ?? 0) >= N - 1;
      return [
        ...(last ? [] : [{ id: 'next', x: cx, y: 552, w: 430, h: 104, label: 'NEXT STAGE', size: 48, plate: 0, tilt: -0.015 }]),
        { id: 'levels', x: cx, y: last ? 580 : 654, w: 360, h: 90, label: 'LEVELS', size: 42, plate: 1, tilt: 0.02 },
        { id: 'replay', x: cx, y: last ? 680 : 748, w: 360, h: 90, label: 'REPLAY', size: 42, plate: 2, tilt: -0.02 },
      ];
    }
    if (s === 'fail') return [
      { id: 'retry', x: cx, y: 500, w: 420, h: 104, label: 'RETRY', size: 52, plate: 0, tilt: 0.015 },
      { id: 'levels', x: cx, y: 608, w: 360, h: 90, label: 'LEVELS', size: 42, plate: 3, tilt: -0.02 },
    ];
    return [];
  }
  /** The level picker's bottle caps, in a loop over the chalkboard (stage order). */
  private caps() { return Array.from({ length: N }, (_, i) => { const row = Math.floor(i / 5), k = i % 5; return { i, x: 697 + 131 * (row % 2 ? 4 - k : k), y: 285 + 158 * row + (k % 2 ? 14 : 0), r: 50 }; }); } // three rows of five, snaking
  private sliders() { return [{ id: 'sfx' as const, label: 'SOUND FX', y: 345 }, { id: 'music' as const, label: 'MUSIC', y: 450 }].map((s) => ({ ...s, x0: 790, x1: 1128 })); }
  private skipBtn(): Btn | null {
    if (!this.tut) return null;
    const st = TUTORIAL[this.tut.step];
    return { id: 'skip', x: 959 + 420, y: st.capY + 116, w: 200, h: 70, label: 'SKIP', size: 32, plate: 3, tilt: 0.04 };
  }
  private hit(b: Btn, x: number, y: number) { return Math.abs(x - b.x) < b.w / 2 && Math.abs(y - b.y) < b.h / 2; }
  private an(id: string) { let a = this.anim.get(id); if (!a) { a = { hover: 0, press: 0, wob: 0 }; this.anim.set(id, a); } return a; }
  private get settled() { return this.screen === 'title' || this.screen === 'levels' || this.openT > 0.4 || performance.now() - this.openedAt > 450; } // a panel takes clicks once it has (nearly) swung in; wall clock too, so a slow frame rate never locks it

  // ---- input (stage coordinates). Each returns true when the menu used the event.
  move(x: number, y: number) {
    this.mx = x; this.my = y;
    if (this.drag) this.setSlider(this.drag, x);
    return this.modal || (!!this.tut && TUTORIAL[this.tut.step].advance === 'click');
  }
  down(x: number, y: number, button: number): boolean {
    this.mx = x; this.my = y;
    if (this.modal) {
      if (button !== 0 || !this.settled) return true;
      const b = this.buttons().find((b) => this.hit(b, x, y));
      if (b) { this.click(b.id); return true; }
      if (this.screen === 'levels') { const c = this.caps().find((c) => (c.x - x) ** 2 + (c.y - y) ** 2 < c.r ** 2); if (c) this.pick(c.i); }
      if (this.screen === 'settings') for (const s of this.sliders()) if (Math.abs(y - s.y) < 30 && x > s.x0 - 30 && x < s.x1 + 30) { this.drag = s.id; this.setSlider(s.id, x); }
      return true;
    }
    if (this.tut) {
      const sk = this.skipBtn()!, st = TUTORIAL[this.tut.step];
      if (button === 0 && this.hit(sk, x, y)) { this.press('skip'); this.endTutorial(); return true; }
      if (st.advance === 'fire') return false; // the shot itself advances (main.ts calls tutorialDid)
      if (st.advance === 'swap' && button === 2) return false;
      if (button === 0 && this.tut.t > 0.35) { audio.play('ui_click', { pitchJitter: 0 }); this.nextStep(); }
      return true;
    }
    if (button === 0 && this.g.state === 'play' && Math.abs(x - PAUSE_BTN.x) < PAUSE_BTN.w / 2 && Math.abs(y - PAUSE_BTN.y) < PAUSE_BTN.h / 2) { audio.play('ui_click', { pitchJitter: 0 }); this.pause(); return true; }
    return false;
  }
  up() { if (this.drag) { this.drag = null; this.saveSettings(); audio.play('ui_click', { pitchJitter: 0 }); } }
  key(code: string): boolean {
    if (this.tut && (code === 'Escape' || code === 'Enter')) { if (code === 'Escape') this.endTutorial(); else this.nextStep(); return true; }
    if (code === 'Escape' || code === 'KeyP') {
      if (this.screen === 'none') { if (this.g.state === 'play') this.pause(); return true; }
      if (this.screen === 'pause') { this.click('resume'); return true; }
      if (this.screen === 'settings' || this.screen === 'levels') { this.click('back'); return true; }
      return true;
    }
    if (code === 'Space' || code === 'Enter') {
      const first = { title: 'play', clear: (this.result?.stage ?? 0) >= N - 1 ? 'replay' : 'next', fail: 'retry', pause: 'resume' }[this.screen as string];
      if (first && this.settled) { this.click(first); return true; }
      return this.modal;
    }
    return this.modal;
  }
  /** main.ts reports what the player did, so action steps of the tutorial advance on the real action. */
  tutorialDid(what: 'fire' | 'swap') { if (this.tut && TUTORIAL[this.tut.step].advance === what) this.nextStep(); }
  private nextStep() { if (!this.tut) return; if (this.tut.step + 1 >= TUTORIAL.length) this.endTutorial(); else this.tut = { step: this.tut.step + 1, t: 0 }; }
  private press(id: string) { const a = this.an(id); a.press = 0.14; a.wob = 1; audio.play('ui_click', { pitchJitter: 0 }); }
  private setSlider(id: 'sfx' | 'music', x: number) {
    const s = this.sliders()[0], v = Math.round(clamp01((x - s.x0) / (s.x1 - s.x0)) * 10) / 10;
    if (this.settings[id] !== v) { this.settings[id] = v; this.applyAudio(); if (id === 'sfx') audio.play('pop_wet', { pitchJitter: 0.05, volume: 0.8 }); }
  }
  private pick(i: number) {
    if (!P.isUnlocked(this.progress, i)) { const a = this.an(`cap${i}`); a.wob = 1; audio.play('combo_reset', { pitchJitter: 0 }); return; }
    this.press(`cap${i}`); this.startStage(i);
  }
  private click(id: string) {
    this.press(id);
    const g = this.g;
    switch (id) {
      case 'play': this.open('levels'); break;
      case 'difficulty': { const d = DIFFICULTIES; this.settings.difficulty = d[(d.indexOf(this.settings.difficulty) + 1) % d.length]; this.saveSettings(); break; }
      case 'diff_easy': case 'diff_normal': case 'diff_hard': this.settings.difficulty = id.slice(5) as P.Settings['difficulty']; this.saveSettings(); break;
      case 'levels': if (this.screen === 'title') this.open('levels'); else this.toTitle(true); break;
      case 'settings': this.back = this.screen; this.open('settings'); break;
      case 'back': if (this.screen === 'settings') this.open(this.back); else this.open('title'); break;
      case 'resume': this.resume(); break;
      case 'restart': this.startStage(g.stage); break;
      case 'menu': this.toTitle(); break;
      case 'mute': this.settings.mute = !this.settings.mute; this.applyAudio(); this.saveSettings(); break;
      case 'tutorial':
        this.settings.tutorialDone = false; this.saveSettings();
        if (this.back === 'pause') { this.resume(); this.startTutorial(); } else this.open('title'); // from the title: it runs on the next PLAY
        break;
      case 'next': this.startStage(g.stage + 1); break;
      case 'replay': case 'retry': this.startStage(g.stage); break;
    }
  }

  // ---- drawing (after render.draw, over the frame)
  draw(ctx: CanvasRenderingContext2D) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    const s = this.screen;
    if (s === 'title') this.drawTitle(ctx);
    else if (s === 'levels') this.drawLevels(ctx);
    else if (s !== 'none') this.drawPanel(ctx);
    if (this.tut && s === 'none') this.drawTutorial(ctx);
    if (s === 'none' && !this.tut && this.intro < 2.6 && this.g.state === 'play') { // the level's name swings in on a plate, holds, drops away
      const i = this.intro, y = 620 - 900 * Math.exp(-7 * i) * Math.cos(8 * i) + 700 * clamp01((i - 2.1) / 0.5) ** 2, w = WORLDS[this.g.stage];
      this.plate(ctx, { id: 'intro', x: 959, y, w: 640, h: 112, label: `${this.g.stage + 1}. ${w.name}`, size: 40, plate: 0, tilt: -0.015, still: true });
    }
    ctx.restore();
  }

  /** A cream tin plate with clay letters, bolted on at a tilt; hover = brighter, a little bigger, wobbles; press = squash. */
  private plate(ctx: CanvasRenderingContext2D, b: Btn) {
    const a = this.an(b.id), over = !b.dim && !b.still && this.hit(b, this.mx, this.my) && (this.settled || b.id === 'skip');
    if (over && a.hover < 0.5) a.wob = Math.max(a.wob, 0.6);
    a.hover += ((over ? 1 : 0) - a.hover) * 0.25;
    const pk = a.press > 0 ? Math.sin((a.press / 0.14) * Math.PI) : 0, sc = 1 + 0.05 * a.hover;
    ctx.save(); ctx.translate(b.x, b.y); ctx.rotate((b.tilt ?? 0) + Math.sin(this.t * 22) * 0.035 * a.wob); ctx.scale(sc * (1 + 0.06 * pk), sc * (1 - 0.12 * pk));
    const pim = ui[`plate${(b.plate ?? 0) + 1}`];
    ctx.save(); ctx.globalAlpha = 0.45; ctx.translate(5, 9); // its shadow on whatever is behind (0.9g perf: blurred once, cached)
    if (pim) softShadow(ctx, `plate${b.plate ?? 0}`, -b.w / 2, -b.h / 2, b.w, b.h, 6, (g, w, h) => nine(g, pim, PLATE_INS, 0, 0, w, h, 0.62)); ctx.restore();
    if (a.hover > 0.02 || b.dim || b.off) ctx.filter = b.dim ? 'grayscale(0.8) brightness(0.6)' : b.off ? `grayscale(${0.85 * (1 - a.hover)}) brightness(${0.5 + 0.5 * a.hover})` : `brightness(${1 + 0.16 * a.hover}) saturate(${1 + 0.2 * a.hover})`;
    nine(ctx, ui[`plate${(b.plate ?? 0) + 1}`], PLATE_INS, -b.w / 2, -b.h / 2, b.w, b.h, 0.62);
    ctx.filter = 'none';
    fitText(ctx, b.label, 0, 2, b.size ?? 44, b.w - (b.pad ?? 110), a.hover > 0.5 ? '#6e2414' : '#33281f', '#cbbd9b');
    ctx.restore();
  }
  private dim(ctx: CanvasRenderingContext2D, a: number) { ctx.fillStyle = `rgba(10,6,16,${a})`; ctx.fillRect(0, 0, W, H); }

  private drawTitle(ctx: CanvasRenderingContext2D) {
    // a light shade over the chalkboard only, so the plates pop; the scene stays bright
    const B = LAYOUT.board;
    const im = ui.title;
    if (im) { // the title sign hangs from above the screen and sways
      const w = 780, h = (im.height / im.width) * w, sw = Math.sin(this.t * 1.3) * 0.012 + Math.sin(this.t * 0.7) * 0.006;
      const drop = Math.min(1, this.openT / 0.9), dy = -500 * Math.exp(-6 * this.openT) * Math.cos(7 * this.openT) * (drop < 1 ? 1 : 0);
      ctx.save(); ctx.translate(959, -60 + dy); ctx.rotate(sw);
      ctx.save(); ctx.globalAlpha = 0.5; softShadow(ctx, 'title', -w / 2 + 10, 16, w, h, 10, (g, bw, bh) => g.drawImage(im, 0, 0, bw, bh)); ctx.restore(); // 0.9g perf: blurred once
      ctx.drawImage(im, -w / 2, 0, w, h); ctx.restore();
    }
    for (const b of this.buttons()) this.plate(ctx, b);
  }

  private drawLevels(ctx: CanvasRenderingContext2D) {
    const B = LAYOUT.board;
    const caps = this.caps();
    // a dotted chalk trail from cap to cap (chalk on the chalkboard)
    ctx.save(); ctx.strokeStyle = 'rgba(236,232,220,0.5)'; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.setLineDash([1, 20]);
    ctx.beginPath(); caps.forEach((c, i) => { if (!i) ctx.moveTo(c.x, c.y); else { const p = caps[i - 1]; ctx.quadraticCurveTo((p.x + c.x) / 2 + (i % 2 ? 0 : 30), (p.y + c.y) / 2 + 40, c.x, c.y); } }); ctx.stroke(); ctx.restore();
    // header plate: the level under the mouse
    const hov = caps.find((c) => (c.x - this.mx) ** 2 + (c.y - this.my) ** 2 < c.r ** 2);
    this.plate(ctx, { id: 'hdr', x: 959, y: 150, w: 660, h: 104, label: hov ? (P.isUnlocked(this.progress, hov.i) ? `${hov.i + 1}. ${WORLDS[hov.i].name}` : `LEVEL ${hov.i + 1} - LOCKED`) : 'PICK YOUR POISON', size: hov ? 34 : 44, plate: 0, tilt: -0.012, still: true });
    const capImg = ['cap_red', 'cap_cream', 'cap_blue'];
    for (const c of caps) {
      const open = P.isUnlocked(this.progress, c.i), a = this.an(`cap${c.i}`), over = (c.x - this.mx) ** 2 + (c.y - this.my) ** 2 < c.r ** 2;
      if (over && a.hover < 0.5) a.wob = Math.max(a.wob, 0.6);
      a.hover += ((over && open ? 1 : 0) - a.hover) * 0.25;
      const im = ui[capImg[c.i % 3]], d = 2 * c.r * (1 + 0.07 * a.hover), rot = (c.i % 2 ? 0.08 : -0.06) + Math.sin(this.t * 22) * 0.05 * a.wob;
      ctx.save(); ctx.translate(c.x, c.y);
      ctx.save(); ctx.globalAlpha = 0.5; if (im) softShadow(ctx, capImg[c.i % 3], -d / 2 + 5, -d / 2 + 9, d, d, 6, (g, bw, bh) => g.drawImage(im, 0, 0, bw, bh), 2 * c.r, 2 * c.r); ctx.restore(); // 0.9g perf: blurred once
      ctx.rotate(rot);
      if (!open) { ctx.filter = 'grayscale(0.9) brightness(0.7)'; ctx.globalAlpha = 0.38; } else if (a.hover > 0.02) ctx.filter = `brightness(${1 + 0.15 * a.hover})`;
      if (im) ctx.drawImage(im, -d / 2, -d / 2, d, d);
      ctx.filter = 'none'; ctx.globalAlpha = 1;
      if (!open) { ctx.rotate(-rot * 0.5); text(ctx, '?', 0, 4, 66 * (1 + 0.1 * a.wob), '#ffd23a', '#1a0f14', 'center', 0.07); ctx.restore(); continue; }
      const cream = c.i % 3 === 1;
      text(ctx, String(c.i + 1), 0, 2, (c.i > 8 ? 42 : 50) * (1 + 0.07 * a.hover), open ? (cream ? '#3a2c24' : '#fff6e0') : '#9a9288', cream ? '#c9b994' : '#20140f', 'center', open && !cream ? 0.05 : 0);
      ctx.restore();
      const got = this.progress.stars[c.i];
      if (!got) { text(ctx, 'NEW!', c.x, c.y + c.r + 18, 26, '#ffe14a', '#140c10', 'center', 0.08); continue; }
      for (let k = 0; k < 3; k++) { const si = ui[k < got ? (k === 1 ? 'star2' : 'star') : 'star_grey']; if (si) ctx.drawImage(si, c.x - 45 + k * 30, c.y + c.r + (k === 1 ? 4 : 0), 30, 29); }
      if (over) text(ctx, `BEST ${this.progress.best[c.i].toLocaleString('en-US')}`, 1080, 822, 34, '#f4ead2', '#140c10', 'center', 0.08);
    }
    for (const b of this.buttons()) this.plate(ctx, b);
  }

  /** Pause / settings / clear / fail: the scene dims, a dark tin board on planks drops in on its chains and swings to rest. */
  private drawPanel(ctx: CanvasRenderingContext2D) {
    const s = this.screen, t = this.openT, P0 = this.panelBox();
    this.dim(ctx, 0.58 * clamp01(t / 0.2));
    const dy = -(P0.h + 100) * Math.exp(-7 * t) * Math.cos(8.5 * t), rot = 0.05 * Math.exp(-3.5 * t) * Math.sin(9 * t);
    ctx.save(); ctx.translate(959, 0); ctx.rotate(rot); ctx.translate(-959, dy);
    const pan = ui.panel; ctx.save(); ctx.globalAlpha = 0.55; if (pan) softShadow(ctx, 'panel', P0.x + 14, P0.y + 22, P0.w, P0.h, 14, (g, w, h) => nine(g, pan, PANEL_INS, 0, 0, w, h, PANEL_K)); ctx.restore(); // 0.9g perf: blurred once
    nine(ctx, ui.panel, PANEL_INS, P0.x, P0.y, P0.w, P0.h, PANEL_K);
    const cx = 959, faceW = P0.w - 2 * PANEL_INS[0] * PANEL_K - 30, ty = 222;
    if (s === 'pause') fitText(ctx, 'PAUSED', cx, ty, 76, faceW, '#ffe14a', '#120a0e', 0.05);
    if (s === 'settings') {
      fitText(ctx, 'SETTINGS', cx, ty, 70, faceW, '#ffe14a', '#120a0e', 0.05);
      for (const sl of this.sliders()) this.drawSlider(ctx, sl);
    }
    if (s === 'clear' && this.result) {
      fitText(ctx, 'STAGE CLEAR!', cx, ty, 68, faceW, '#ffe14a', '#120a0e', 0.05);
      for (let k = 0; k < 3; k++) { // stars drop in one by one with a squash
        const at = 0.45 + k * 0.32, u = t - at, earned = k < this.result.stars, x = cx + (k - 1) * 128, y = 322 + (k === 1 ? -14 : 0);
        const gi = ui.star_grey; if (gi) ctx.drawImage(gi, x - 52, y - 50, 104, 100);
        if (!earned || u < 0) continue;
        const sq = u < 0.35 ? 1 + 0.5 * Math.exp(-u * 12) * Math.cos(u * 30) : 1, z = Math.min(1, u / 0.1) * (1 + 0.6 * Math.max(0, 1 - u / 0.12));
        const si = ui[k === 1 ? 'star2' : 'star']; if (!si) continue;
        ctx.save(); ctx.translate(x, y); ctx.rotate((k - 1) * 0.12); ctx.scale(z * (2 - sq), z * sq); ctx.drawImage(si, -60, -58, 120, 116); ctx.restore();
      }
      text(ctx, `SCORE ${this.result.score.toLocaleString('en-US')}`, cx, 410, 40, '#f4ead2', '#120a0e', 'center', 0.05);
      if (this.result.newBest && this.result.score > 0) text(ctx, 'NEW BEST!', cx, 460, 34 * (1 + 0.06 * Math.sin(this.t * 8)), '#9df27a', '#120a0e', 'center', 0.06);
      else text(ctx, `BEST ${this.result.best.toLocaleString('en-US')}`, cx, 460, 30, '#c9bfa8', '#120a0e', 'center', 0.05);
    }
    if (s === 'fail' && this.result) {
      fitText(ctx, 'SPLAT.', cx, ty + 10, 96, faceW, '#ff7a5c', '#120a0e', 0.05);
      fitText(ctx, 'THE BLOCK WINS THIS ONE.', cx, 330, 34, faceW, '#f4ead2', '#120a0e', 0.05);
      text(ctx, `SCORE ${this.result.score.toLocaleString('en-US')}`, cx, 390, 34, '#c9bfa8', '#120a0e', 'center', 0.05);
    }
    for (const b of this.buttons()) this.plate(ctx, b);
    ctx.restore();
  }
  /** A volume slider made of clay: ten beads (lit = the colour, unlit = faded white clay) and a bigger orange clay ball as the knob. */
  private drawSlider(ctx: CanvasRenderingContext2D, s: { id: 'sfx' | 'music'; label: string; y: number; x0: number; x1: number }) {
    const v = this.settings[s.id], muted = this.settings.mute;
    text(ctx, s.label, s.x0 - 18, s.y - 46, 32, '#f4ead2', '#120a0e', 'left', 0.05);
    text(ctx, muted ? 'MUTED' : `${Math.round(v * 100)}`, s.x1 + 18, s.y - 46, 28, muted ? '#ff9a8a' : '#ffe14a', '#120a0e', 'right', 0.05);
    const on = getImg(s.id === 'sfx' ? 'ball_lime' : 'ball_teal'), off = getImg('ball_white'), knob = getImg('ball_orange');
    for (let i = 0; i <= 10; i++) {
      const x = s.x0 + (i / 10) * (s.x1 - s.x0), lit = i / 10 <= v + 1e-6 && v > 0, d = 22;
      const im = lit ? on : off; if (!im) continue;
      ctx.save(); ctx.globalAlpha = lit ? (muted ? 0.45 : 1) : 0.28; ctx.drawImage(im, x - d / 2, s.y - d / 2, d, d); ctx.restore();
    }
    const kx = s.x0 + v * (s.x1 - s.x0), over = Math.abs(this.my - s.y) < 30 && this.mx > s.x0 - 30 && this.mx < s.x1 + 30, kd = (this.drag === s.id ? 60 : over ? 56 : 50);
    if (knob) {
      ctx.save(); ctx.globalAlpha = 0.5; softShadow(ctx, 'knob', kx - kd / 2 + 4, s.y - kd / 2 + 7, kd, kd, 4, (g, bw, bh) => g.drawImage(knob, 0, 0, bw, bh), 50, 50); ctx.restore(); // 0.9g perf: blurred once
      ctx.save(); ctx.translate(kx, s.y); if (this.drag === s.id) ctx.scale(1.08, 0.92); ctx.drawImage(knob, -kd / 2, -kd / 2, kd, kd); ctx.restore();
    }
  }

  /** 0.9g: a step's lit area; `target: 'clear'` = the clear (power-up) bubble nearest the cannon. */
  private stepRect(st: Step): [number, number, number, number] {
    if (st.target !== 'clear') return st.rect;
    let best: { x: number; y: number } | null = null;
    this.g.grid.each((r, c, cell) => { if (cell.item < 0) return; const p = this.g.cellXY(r, c); if (!best || p.y > best.y + 1 || (Math.abs(p.y - best.y) <= 1 && Math.abs(p.x - 959) < Math.abs(best.x - 959))) best = p; });
    const b = best as { x: number; y: number } | null;
    return b ? [b.x - 75, b.y - 75, 150, 150] : st.rect;
  }
  /** 0.9g: the clear-bubble step names what the lit bubble does (e.g. "THIS ONE: ZAP! THE WHOLE ROW IS GONE"). */
  private stepLines(st: Step): [string, string] {
    if (st.target !== 'clear') return st.lines;
    const [rx, ry, rw, rh] = this.stepRect(st); if (rw !== 150) return st.lines;
    let item = -1, color = 0; this.g.grid.each((r, c, cell) => { const p = this.g.cellXY(r, c); if (cell.item >= 0 && Math.abs(p.x - rx - rw / 2) < 2 && Math.abs(p.y - ry - rh / 2) < 2) { item = cell.item; color = cell.color; } });
    const pw = ITEM_POWER[item]; if (!pw) return st.lines;
    return [st.lines[0], `THIS ONE: ${POWER_TEXT[pw]} ${powerCaption(pw, color, 1)}.`];
  }
  /** The tutorial: everything but the step's target dims, a cream plate says one line, a red clay arrow bobs at the target. */
  private drawTutorial(ctx: CanvasRenderingContext2D) {
    const tt = this.tut!, st = TUTORIAL[tt.step], [rx, ry, rw, rh] = this.stepRect(st), fade = clamp01(tt.t / 0.25);
    if (!this.dimLayer) { this.dimLayer = document.createElement('canvas'); this.dimLayer.width = W; this.dimLayer.height = H; }
    const d = this.dimLayer.getContext('2d')!, dimKey = `${rx}|${ry}|${rw}|${rh}`;
    if (this.dimKey !== dimKey) { // 0.9g perf: the full-screen blurred cut-out is rebuilt only when the lit area moves (it was every frame)
      this.dimKey = dimKey;
      d.setTransform(1, 0, 0, 1, 0, 0); d.globalCompositeOperation = 'source-over'; d.clearRect(0, 0, W, H);
      d.fillStyle = 'rgba(8,5,12,0.66)'; d.fillRect(0, 0, W, H);
      d.globalCompositeOperation = 'destination-out'; d.filter = 'blur(16px)'; d.fillStyle = '#000';
      d.beginPath(); d.roundRect(rx, ry, rw, rh, 40); d.fill(); d.filter = 'none'; d.globalCompositeOperation = 'source-over';
    }
    ctx.save(); ctx.globalAlpha = fade; ctx.drawImage(this.dimLayer, 0, 0); ctx.restore();
    // the caption plate
    const lines = this.stepLines(st), size = 34, w = Math.min(1180, Math.max(textWidth(lines[0], size), textWidth(lines[1], size)) + 150), h = 150, cy = st.capY, k = ease(clamp01(tt.t / 0.3));
    ctx.save(); ctx.globalAlpha = fade; ctx.translate(959, cy + (1 - k) * -40); ctx.rotate(-0.01 + Math.sin(this.t * 1.6) * 0.004);
    const p2 = ui.plate2; ctx.save(); ctx.globalAlpha *= 0.5; if (p2) softShadow(ctx, 'plate1cap', -w / 2 + 6, -h / 2 + 10, w, h, 8, (g, bw, bh) => nine(g, p2, PLATE_INS, 0, 0, bw, bh, 0.62)); ctx.restore(); // 0.9g perf: blurred once per caption width
    nine(ctx, ui.plate2, PLATE_INS, -w / 2, -h / 2, w, h, 0.62);
    fitText(ctx, lines[0], 0, -22, size, w - 120, '#33281f', '#cbbd9b');
    fitText(ctx, lines[1], 0, 26, size, w - 120, '#6e2414', '#cbbd9b');
    ctx.restore();
    // under the plate, left: step count and what moves it on (the arrow has the middle, SKIP the right)
    const hint = st.advance === 'fire' ? 'YOUR MOVE' : st.advance === 'swap' ? 'SWAP IT, OR CLICK' : 'CLICK TO GO ON';
    text(ctx, `${tt.step + 1} OF ${TUTORIAL.length}`, 959 - w / 2 + 30, cy + 104, 26, '#f4ead2', '#120a0e', 'left', 0.08);
    text(ctx, hint, 959 - w / 2 + 30 + textWidth(`${tt.step + 1} OF ${TUTORIAL.length}`, 26) + 28, cy + 104, 26 * (1 + 0.04 * Math.sin(this.t * 6)), '#ffe14a', '#120a0e', 'left', 0.08);
    this.plate(ctx, this.skipBtn()!);
    // the arrow: from the caption side, pointing at the target's centre, bobbing
    const ar = ui.arrow; if (!ar) return;
    const tx = rx + rw / 2, ty = ry + rh / 2, dirx = 959 - tx, diry = cy - ty, L = Math.hypot(dirx, diry) || 1, ux = dirx / L, uy = diry / L;
    const edge = Math.min(Math.abs(rw / 2 / (ux || 1e-6)), Math.abs(rh / 2 / (uy || 1e-6))), dist = edge + 55 + Math.sin(this.t * 6) * 12; // just outside the lit area, on the caption's side
    const ax = tx + ux * dist, ay = ty + uy * dist, ang = Math.atan2(-uy, -ux) - (3 * Math.PI) / 4;
    ctx.save(); ctx.globalAlpha = fade; ctx.translate(ax, ay); ctx.rotate(ang);
    ctx.save(); ctx.globalAlpha *= 0.45; softShadow(ctx, 'arrow', -55 + 6, -55 + 9, 110, 108, 5, (g, bw, bh) => g.drawImage(ar, 0, 0, bw, bh)); ctx.restore(); // 0.9g perf: blurred once
    ctx.drawImage(ar, -55, -55, 110, 108); ctx.restore();
  }
}
