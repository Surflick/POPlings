// Drawing only. Everything visible is a clay sprite moved by code, including all text (clay glyph sprites).
import { WORLDS } from './worlds';
import { WorldAnim } from './worldanim';
import { Game, W, H, R, BOARD, PIVOT, MUZZLE, ROW_WARN_SECS, ITEMS, JUNK, COLOR_NAMES, LAUNCH_HOLD, PUDDLE_LIFE, type PopFx } from './game';
import { GooSim, setGooManifest, drawGooPieces, GOO, type GooManifest } from './goo';
import { setDeliveryClips, growOf, squashOf } from './delivery';
import { Patches, type PatchData, type Perf } from './patches';
import { IdleGag, syncRate, type GagMeta } from './idlegag'; // 0.9g idle gag (the runaway ball)
import { LAYOUT } from './layout';
import { RAINBOW, type Cell } from './logic';
import { audio, SCENE_SOUND, SCENE_LOOP } from './audio';
import { loadPowerFx, drawClearBubble, drawRainbowBall, drawPowerShows } from './powerfx'; // 0.9g: clear bubbles and the power-up show
import { loadFrames, prepareFrames, releaseFrames, hasFrames, drawFrame, wantFrames, tickFrames } from './frames'; // 0.9g perf: streamed animation frames

// Needle hub inside the hud_needle sprite (written by tools/slice.py into assets/manifest.json; this default is used if the file is missing).
// Everything else on screen (frame, signs, gauge dial, tape) is part of the master picture bg.jpg; its measured numbers are in layout.ts.
let needleHub = [38.6, 38.2];
/** Strips the launch bulge is cut into. The bump's steepest slope is 0.86 / 0.12 * 0.45 = 3.2 per unit of barrel length (6.4 in Frenzy); at 240 strips (0.8 px) that is under 1 px of edge shift per strip (hw 62 px). */
export const BULGE_STRIPS = 240;
let bulgeCv: HTMLCanvasElement | null = null; // 0.9g: the aim-aligned barrel, redrawn once per launch frame
const SHELL_POP = false;
const SPLAT = ['paint', 'ooze']; // the small wet splat (Fizz's delivery goo; 0.9g: no longer used by board pops), also baked per colour (assets/goo/splat_<style>_<colour>.webp)
const POSES = ['idle', 'work', 'fire', 'cheer', 'panic', 'react', 'win', 'lose'];
const names = [
  ...COLOR_NAMES.map((c) => `ball_${c}`), 'shell_rainbow', 'shell_white',
  ...ITEMS.map((i) => `item_${i}`), ...JUNK.map((i) => `item_${i}`), 'bubble_rim', 'bubble_gloss', 'bubble_spec', 'bubble_mask', 'power_frost', 'item_paint_goo', // 0.9g: power icons, flung junk, clear-bubble layers (tools/powerkit.py)
  ...['pop', 'fizz'].flatMap((w) => POSES.map((p) => `${w}_${p}`)),
  'hud_needle',
  ...[...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'plus', 'times', 'bang', 'quest', 'comma', 'dot', 'colon', 'dash'].map((g) => `glyph_${g}`),
];
/** 0.9g perf: every picture is decoded once at load into an ImageBitmap (stays decoded: an <img> can be evicted and re-decoded inside a frame). */
export type Pic = ImageBitmap | HTMLImageElement;
export function loadPic(src: string): Promise<Pic> {
  if (typeof createImageBitmap !== 'function') return new Promise((ok, fail) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => fail(new Error(`missing ${src}`)); im.src = src; });
  return fetch(src).then((r) => { if (!r.ok) throw new Error(`missing ${src}`); return r.blob(); }).then((b) => createImageBitmap(b));
}
const img: Record<string, Pic> = {};
/** 0.9f: the menus (src/ui) reuse the loaded clay sprites (balls for slider beads, glyphs). */
export const getImg = (key: string): Pic | undefined => img[key];

// Video performances (cut from Happy Wan clips by tools/clips.py). Each 2x2 video becomes one "set" of four clips.
interface ClipDef { frames: number; cols: number; fw: number; fh: number; fps: number; foot: { x: number; y: number } }
interface ClipSet { clips: Record<string, ClipDef> }
const CLIP_SETS: Record<string, string[]> = { pop: ['pop', 'pop2'], fizz: ['fizz', 'fizzdeliv'] }; // fizzdeliv: barf, hiccup, poop, bigbarf (Build 0.9d, delivery.ts)
const clips: Record<string, Record<string, { set: string; def: ClipDef }>> = { pop: {}, fizz: {} };
// Cannon scrub clip: one frame per aim angle (tools/cannon.py). Pop clips: one strip per colour (tools/pops.py).
interface CannonClip { frames: number; cols: number; fw: number; fh: number; angles: number[]; pivot: { x: number; y: number }; muzzle: number; mouth?: [number, number][] }
let cannon: CannonClip | null = null;
const CANNON_MUZZLE_PX = MUZZLE; // how long the barrel is drawn in the game
/** The cannon clip frame shown for an aim angle (nearest of the scrub frames). */
/** Cannon frame `f` with its cell's top-left at (x, y), drawn at kc (0.9g perf: from the streamed frames; the old atlas if the pack lacks it). */
function cannonAt(c: CanvasRenderingContext2D, f: number, x: number, y: number, kc: number) {
  if (drawFrame(c, 'clips/cannon.webp', f, x, y, kc, kc) || !cannon || !img.clip_cannon) return;
  c.drawImage(img.clip_cannon, (f % cannon.cols) * cannon.fw, Math.floor(f / cannon.cols) * cannon.fh, cannon.fw, cannon.fh, x, y, cannon.fw * kc, cannon.fh * kc);
}
function cannonFrame(aim: number) {
  const A = cannon!.angles, deg = (aim * 180) / Math.PI;
  let lo = 0, hi = A.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (A[mid] <= deg) lo = mid; else hi = mid; }
  return Math.abs(A[lo] - deg) <= Math.abs(A[hi] - deg) ? lo : hi;
}
interface GooSplat { frames: number; fps: number; cols: number; size: number; k?: number }
let gooSplat: Record<string, GooSplat> | null = null;
let popClips: Record<string, { frames: number; size: number; fps: number; ball: number }> | null = null;
let patchData: PatchData | null = null, patches = new Patches(null); // scene patch performances (src/patches.ts)
const ballRGB: Record<number, string> = {}; // each clay colour's average, boosted to full brightness, used to tint the white-ringed shell
interface Anim { clip: string; t: number; last: number; rate?: number; rest?: boolean; deliv?: boolean; pend?: string | null; pendAt?: number; prev: { cheer: number; miss: number; press: number; fire: number; danger: boolean } }
const newAnim = (): Anim => ({ clip: 'idle', t: 0, last: 0, prev: { cheer: 9, miss: 9, press: 9, fire: 9, danger: false } });
const anims: Record<string, Anim> = { pop: newAnim(), fizz: newAnim() };
(window as any).__anims = anims; (window as any).__img = img; // debugging

// ---- 0.9g idle gag (the runaway ball, src/idlegag.ts): the state machine there; here only the hooks that need the clips, the anims and the images
let idleGag = new IdleGag(null), gagBlock: string[] = [], gagHideAll = false;
const gagImg: Record<string, Pic> = {};
(window as any).__gagHide = (on: boolean) => { gagHideAll = on; }; // debugging / capture: hide Pop, Fizz and the next ball (the gag's empty reference)
const gagHides = (layer: 'pop' | 'right' | 'ball') => gagHideAll || idleGag.hides(layer);
/** Called once per frame after game.update (main.ts). `menuOpen`: a menu, pause screen or the tutorial is up. */
export function gagTick(dt: number, g: Game, menuOpen: boolean) {
  const q = g.queue[0], b = g.dball;
  idleGag.update(dt, {
    play: g.state === 'play' && !menuOpen, sinceInput: g.sinceInput, danger: g.danger, lock: g.lock > 0,
    delivering: (!!g.delivery && !g.delivery.done) || !b || !b.landed || b.squash < 1,
    frenzy: g.frenzy > 0 || g.wild > 0, special: !q || q.cham !== undefined || q.color === RAINBOW || q.item >= 0,
    busy: !!g.shot || g.resolving, rowRoom: g.mode === 'timer' && g.reserve > 0 ? (g.pushDue ? 0 : g.rowClock + g.freezeT) : Infinity,
    sincePress: g.sincePress, blocked: shownWorld === 0 && gagBlock.some((z) => !!patches.zones[z]?.playing),
  });
  const A = anims;
  if (idleGag.stopped) for (const k of ['pop', 'fizz']) { A[k].rate = 1; if (A[k].rest) { A[k].rest = false; A[k].clip = 'idle'; A[k].t = 0; } } // back on idle frame 0 = the take's first / last pose
  if (idleGag.phase === 'armed') {
    if (idleGag.justArmed) { // just armed: line Pop's loop up with Fizz's
      const dur = (w: string) => { const d = clips[w][A[w].clip]?.def; return d ? d.frames / d.fps : 0; }, loop = (w: string) => { const d = clips[w].idle?.def; return d ? d.frames / d.fps : 1; };
      const s = syncRate(Math.max(0, dur('pop') - A.pop.t), loop('pop'), Math.max(0, dur('fizz') - A.fizz.t), loop('fizz'));
      A.pop.rate = s ? s.rate : 1;
    }
    if (A.pop.rest && A.fizz.rest) { A.pop.rate = 1; idleGag.start(); }
  }
  if (idleGag.phase === 'play') { // the take's sounds as it passes their times (a cut stops the rest)
    const x = { pop: LAYOUT.characters.pop.x, fizz: LAYOUT.characters.fizz.x, ball: LAYOUT.next.x };
    for (const s of GAG_SOUNDS) if (s.at <= idleGag.t && s.at > idleGag.t - dt) g.say(s.name, { x: x[s.who], rate: s.rate });
  }
}
/** The take's sounds from the existing set (times = seconds into the take); BUILD-LOG 0.9g idle gag lists the ones wanted. */
export const GAG_SOUNDS: { at: number; name: string; who: 'pop' | 'fizz' | 'ball'; rate?: number }[] = [
  { at: 8 / 24, name: 'stick', who: 'ball', rate: 1.6 }, // the eyes pop open (stand-in: a tiny clay tick)
  { at: 38 / 24, name: 'fizz_panic', who: 'fizz' }, // Fizz's double take
  { at: 62 / 24, name: 'pop_miss', who: 'pop' }, // Pop's facepalm
  { at: 80 / 24, name: 'pop_cheer', who: 'pop' }, // Pop laughs and points
  { at: 87 / 24, name: 'bounce', who: 'ball', rate: 0.7 }, // the ball plonked back on its spot
];

/**
 * Pick a character's clip. idle loops; win loops; lose plays once and holds its last frame; the rest are
 * trigger clips that play once when their game event fires and then hand back to idle (every clip starts
 * and ends on the same rest pose). Priority: cheer > panic > miss > fire > bored.
 */
/** A character clip starts: its mouth sound (pop_cheer, pop_panic, pop_miss, pop_bored, pop_melt for Pop's lose; fizz_cheer / panic / miss), panned to where the character stands. */
function voice(who: string, clip: string) {
  const name = who === 'pop' && clip === 'lose' ? 'pop_melt' : `${who}_${clip}`, x = who === 'pop' ? LAYOUT.characters.pop.x : LAYOUT.characters.fizz.x;
  audio.play(name, { pan: audio.panOf(x), pitchJitter: 0.04 });
}
function stepAnim(who: string, g: Game) {
  const an = anims[who], has = (c: string) => !!clips[who][c];
  const dt = Math.min(0.1, Math.max(0, g.time - an.last)); an.last = g.time;
  const start = (clip: string) => { an.clip = clip; an.t = 0; voice(who, clip); };
  const p = an.prev, rank: Record<string, number> = { idle: 0, bored: 1, fire: 2, miss: 3, panic: 4, cheer: 5 };
  const want = (clip: string) => has(clip) && (rank[an.clip] ?? 9) <= rank[clip];
  // Build 0.9d: while Fizz performs a delivery clip (drawn by actor()) the other reactions wait; the strongest one that fired meanwhile plays when it ends.
  // A delivery that is about to start waits for a playing cheer (at most CHEER_WAIT, delivery.ts).
  if (who === 'fizz' && g.delivery && !g.delivery.started) g.delivery.hold = an.clip === 'cheer';
  if (who === 'fizz' && g.state === 'play' && g.delivery?.started && has(g.delivery.kind)) {
    if (g.sinceCheer < p.cheer) an.pend = 'cheer'; else if (g.sincePress < p.press && an.pend !== 'cheer') an.pend = 'panic'; else if (g.sinceMiss < p.miss && !an.pend) an.pend = 'miss';
    if (an.pend) an.pendAt = g.time;
    an.deliv = true; an.prev = { cheer: g.sinceCheer, miss: g.sinceMiss, press: g.sincePress, fire: g.sinceFire, danger: g.danger };
    return;
  }
  if (an.deliv) { an.deliv = false; an.clip = 'idle'; an.t = 0; if (an.pend && g.time - (an.pendAt ?? 0) < 2.5 && has(an.pend)) start(an.pend); an.pend = null; }
  if (g.state === 'win' && has('win')) { if (an.clip !== 'win') start('win'); else an.t += dt; }
  else if (g.state === 'lose' && has('lose')) { if (an.clip !== 'lose') start('lose'); else an.t += dt; }
  else if (an.clip === 'win' || an.clip === 'lose') start('idle');
  else if (g.sinceCheer < p.cheer && want('cheer')) start('cheer');
  else if ((g.sincePress < p.press || (g.danger && an.clip !== 'panic')) && want('panic')) start('panic'); // in danger they panic and stay panicking
  else if (g.sinceMiss < p.miss && want('miss')) start('miss');
  else if (g.sinceFire < p.fire && want('fire')) start('fire');
  else if (!an.rest) an.t += dt * (an.rate ?? 1); // 0.9g idle gag: `rate` lines Pop's loop up with Fizz's, `rest` holds idle frame 0 (idlegag.ts)
  an.prev = { cheer: g.sinceCheer, miss: g.sinceMiss, press: g.sincePress, fire: g.sinceFire, danger: g.danger };
  const c = clips[who][an.clip].def;
  if (an.t * c.fps >= c.frames) {
    if (an.clip === 'win') an.t = 0;
    else if (idleGag.phase !== 'idle') { an.clip = 'idle'; an.t = 0; an.rest = true; } // the gag is waiting for both on their rest pose

    else if (an.clip === 'lose') an.t = (c.frames - 1) / c.fps;
    else if (g.danger && g.state === 'play' && has('panic')) start('panic'); // panic loops while a bubble is near the danger line
    else if (an.clip === 'idle' && has('bored') && g.sinceInput > 6 && g.state === 'play') start('bored'); // nobody is playing: fidget
    else start('idle');
  }
}
function drawAnim(ctx: CanvasRenderingContext2D, who: string, x: number, footY: number, s: number, clip?: string, frame?: number) {
  const an = anims[who], name = clip ?? an.clip, c = clips[who][name], d = c.def, f = Math.min(d.frames - 1, Math.floor(frame ?? an.t * d.fps));
  const key = `clip_${c.set}_${name}`, sx = (f % d.cols) * d.fw, sy = Math.floor(f / d.cols) * d.fh;
  contactShadow(ctx, `${who}_${name}`, f, x, footY, s, s); // grounded shadow from this frame's own bottom alpha (hops lighten and shrink it)
  if (drawFrame(ctx, `clips/${c.set}_${name}.webp`, f, x - d.foot.x * s, footY - d.foot.y * s, s, s)) return; // 0.9g perf: streamed frames (frames.ts)
  if (img[key]) ctx.drawImage(img[key], sx, sy, d.fw, d.fh, x - d.foot.x * s, footY - d.foot.y * s, d.fw * s, d.fh * s);
}

async function optionalJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url);
  return res.ok && (res.headers.get('content-type') ?? '').includes('json') ? res.json() : null; // null = not generated yet
}

export async function loadAssets(g: Game) {
  const load = (key: string, src: string) => loadPic(src).then((im) => { img[key] = im; });
  await loadFrames(); const packed: string[] = []; // 0.9g perf: the clip / cannon / patch atlases come from assets/pack (tools/pack.py) when it has them
  const atlas = (key: string, file: string) => { if (hasFrames(file)) packed.push(file); else clipLoads.push(load(key, `assets/${file}`)); };
  const clipLoads: Promise<void>[] = [];
  for (const [who, sets] of Object.entries(CLIP_SETS)) {
    for (const set of sets) {
      const res = await fetch(`assets/clips/${set}.json`);
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) continue; // this sheet has not been generated yet
      const data: ClipSet = await res.json();
      if (set === 'fizzdeliv') setDeliveryClips(data.clips as any); // release frame and mouth / rear point live in fizzdeliv.json
      for (const [name, def] of Object.entries(data.clips)) {
        clips[who][name] = { set, def };
        atlas(`clip_${set}_${name}`, `clips/${set}_${name}.webp`);
        if ((def as any).tint) clipLoads.push(load(`clip_${set}_${name}_tint`, `assets/clips/${set}_${name}_tint.webp`)); // 0.9g: the filmed white ball / goo, tinted at draw time
      }
    }
  }
  cannon = await optionalJson<CannonClip>('assets/clips/cannon.json');
  if (cannon) {
    atlas('clip_cannon', 'clips/cannon.webp');
    const reach = Math.min(-cannon.angles[0], cannon.angles[cannon.angles.length - 1]) * Math.PI / 180;
    g.maxAim = Math.min(g.maxAim, reach); g.muzzle = CANNON_MUZZLE_PX;
    if (cannon.mouth) g.seatFn = (aim) => { // the ball's seat: the measured mouth of the frame being shown, a few px down the bore along that frame's own axis
      const f = cannonFrame(aim), kc = CANNON_MUZZLE_PX / cannon!.muzzle, m = cannon!.mouth![f], a = (cannon!.angles[f] * Math.PI) / 180;
      return { x: PIVOT.x + (m[0] - cannon!.pivot.x) * kc + Math.sin(a) * LAYOUT.seat.along, y: PIVOT.y + (m[1] - cannon!.pivot.y) * kc - Math.cos(a) * LAYOUT.seat.along };
    };
  }
  popClips = await optionalJson('assets/clips/pops.json');
  const gm = await optionalJson<{ splat: Record<string, GooSplat> }>('assets/goo/goo.json'); // the delivery splats
  if (gm) gooSplat = gm.splat;
  gooPieces = await optionalJson<GooManifest>('assets/goo/pieces.json'); // 0.9g goo pop pieces (tools/goopieces.py)
  if (gooPieces) {
    setGooManifest(gooPieces); GOO.BOARD = { x0: BOARD.x, x1: BOARD.x + BOARD.w, y0: BOARD.y, y1: BOARD.y + BOARD.h }; // goo and its shadows stay inside the chalkboard
    if (typeof createImageBitmap === 'function') fetch('assets/goo/pieces_shadow.webp').then((r) => (r.ok ? r.blob() : null)).then((b) => b && createImageBitmap(b, { premultiplyAlpha: 'premultiply' })).then((b) => { if (b) gooShadowAtlas = b; }).catch(() => {});
  }
  const sj = await optionalJson<Record<string, any>>('assets/shadow/shadow.json'); // contact shadows baked from the sprites' bottom alpha (tools/shadows.py)
  if (sj) { delete sj._; shadowDefs = sj; for (const k of Object.keys(sj)) clipLoads.push(load(`shadow_${k}`, `assets/shadow/${k}.webp`)); }
  if (popClips) for (const name of Object.keys(popClips)) {
    if (!name.startsWith('v_') && (SHELL_POP || !name.startsWith('shell'))) clipLoads.push(load(`clip_pop_${name}`, `assets/clips/pop_${name}.webp`)); // pop_<colour>: only the small splat at the cannon mouth
  }
  const m = await optionalJson<any>('assets/manifest.json');
  if (m?.needle_hub) needleHub = m.needle_hub;
  patchData = await optionalJson<PatchData>('assets/patches/patches.json');
  patches = new Patches(patchData); (window as any).__patches = patches;
  patches.onStart = (zone, take, x) => { const n = SCENE_SOUND[`${zone}_${take}`]; if (n) audio.play(n, { pan: audio.panOf(x), pitchJitter: 0.04 }); const l = SCENE_LOOP[`${zone}_${take}`]; if (l) audio.loop(l, 0.5, audio.panOf(x)); }; // one sound per patch performance start, panned by where the patch is // debugging: zone states
  patches.onMoonCue = (c, x) => audio.play(c.name, { volume: c.volume, rate: c.rate, pan: audio.panOf(x), pitchJitter: 0.03 });
  const patchLoads = patches.files().filter((f) => { if (!hasFrames(`patches/${f}`)) return true; packed.push(`patches/${f}`); return false; }).map((f) => loadPic(`assets/patches/${f}`).then((im) => patches.setImage(f, im)));
  patches.drawFrame = (ctx, file, f, x, y, kx, ky) => drawFrame(ctx, `patches/${file}`, f, x, y, kx, ky);
  const gm2 = await optionalJson<GagMeta>('assets/patches/idlegag.json'); // 0.9g idle gag (tools/idlegag.py); optional: no file, no gag
  if (gm2) { // loaded in the background; the gag stays off until all its pictures are in
    const li = (key: string, src: string) => loadPic(`assets/patches/${src}`).then((im) => { gagImg[key] = im; }); // decoded once (ImageBitmap)
    Promise.all([li('pop', gm2.layers.pop.file), li('right', gm2.layers.right.file), ...gm2.ball.colours.map((c) => li(`ball_${c}`, `idlegag_ball_${c}.webp`))])
      .then(() => { gagBlock = gm2.conflicts ?? []; idleGag = new IdleGag(gm2); (window as any).__idleGag = idleGag; }).catch(() => {});
  }
  for (const k of ['shots', 'pause']) clipLoads.push(load(`sign_${k}`, `assets/sign_${k}.png`)); clipLoads.push(load('rowstag', 'assets/ui/rowstag.png'));
  await Promise.all([load('bg', 'assets/bg.jpg'), ...names.map((n) => load(n, `assets/${n}.png`)), loadPowerFx(), ...clipLoads, ...patchLoads, prepareFrames(packed)]);
  await gooWatchPalette(g); // only this stage's colours (and white, for rainbow pops) are kept decoded
  COLOR_NAMES.forEach((nm, i) => { // average clay colour of each ball, normalised so the ring tint is vivid (tints the white-ringed shell)
    const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d')!;
    g.drawImage(img[`ball_${nm}`], 0, 0, 16, 16);
    const d = g.getImageData(0, 0, 16, 16).data; let r = 0, gg = 0, b = 0, n = 0;
    for (let k = 0; k < d.length; k += 4) if (d[k + 3] > 200) { r += d[k]; gg += d[k + 1]; b += d[k + 2]; n++; }
    const mx = Math.max(r, gg, b) / n, f = 255 / mx;
    ballRGB[i] = `rgb(${Math.min(255, Math.round((r / n) * f))},${Math.min(255, Math.round((gg / n) * f))},${Math.min(255, Math.round((b / n) * f))})`;
  });
}

export const PAUSE_BTN = LAYOUT.hud.pause; // hit box = the PAUSE sign in the picture

function sprite(ctx: CanvasRenderingContext2D, key: string, x: number, y: number, w: number, h: number, rot = 0, alpha = 1) {
  const im = img[key];
  ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, y); if (rot) ctx.rotate(rot);
  ctx.drawImage(im, -w / 2, -h / 2, w, h); ctx.restore();
}

/** One bubble: a clay ball, or a floating item inside a clear shell. */
function bubble(ctx: CanvasRenderingContext2D, cell: Cell, x: number, y: number, time: number, phase: number, sx = 1, sy = 1, rot = 0, alpha = 1) {
  const d = 2 * R + 2;
  ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, y); if (rot) ctx.rotate(rot); ctx.scale(sx, sy);
  // 0.9e: the 128 px sprite is drawn straight at 81 px (0.63x) with plain bilinear filtering: compared side by side (ref/k9_crisp_cmp.png) a high-quality pre-resampled
  // copy came out softer, and 0.63x is well above the 0.5x where bilinear starts to alias. So: 'low' quality on purpose, whatever the context was left at.
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
  if (cell.color === RAINBOW) {
    drawRainbowBall(ctx, d, time, phase); // 0.9g: swirling film under the clear shell (powerfx.ts)
  } else if (cell.item < 0) {
    ctx.drawImage(img[`ball_${COLOR_NAMES[cell.color]}`], -d / 2, -d / 2, d, d);
  } else {
    drawClearBubble(ctx, cell, d, time, phase); // 0.9g: soap-film bubble with the power icon inside (powerfx.ts)
  }
  ctx.restore();
}

// Clay text: every character is a sculpted clay glyph sprite. Colors are the cream clay multiplied by a tint.
const GLYPH: Record<string, string> = { '+': 'plus', ',': 'comma', '.': 'dot', '!': 'bang', '?': 'quest', ':': 'colon', '-': 'dash' };
const tinted = new Map<string, HTMLCanvasElement>();
/** A multiply-tinted copy of a loaded sprite (alpha unchanged). Cached per sprite and colour; used for glyphs, shells and shadows. */
/** 0.9g perf: a soft black drop shadow, blurred ONCE into a cached canvas. A ctx.filter 'blur(..) brightness(0)' draw costs a GPU blur pass every frame
 *  (the pause / clear menus ran at 8-20 fps with them). `paint` draws the shape at bw x bh from (0, 0); the shadow is drawn at (x, y) stretched to w x h. */
const softCache = new Map<string, { c: HTMLCanvasElement; pad: number }>();
export function softShadow(ctx: CanvasRenderingContext2D, key: string, x: number, y: number, w: number, h: number, blur: number, paint: (g: CanvasRenderingContext2D, w: number, h: number) => void, bw = w, bh = h) {
  const W0 = Math.max(1, Math.round(bw)), H0 = Math.max(1, Math.round(bh)), k = `${key}|${W0}|${H0}|${blur}`;
  let e = softCache.get(k);
  if (!e) {
    const pad = Math.ceil(blur * 3), c = document.createElement('canvas'); c.width = W0 + 2 * pad; c.height = H0 + 2 * pad;
    const g = c.getContext('2d')!; g.filter = `blur(${blur}px) brightness(0)`; g.translate(pad, pad); paint(g, W0, H0); g.filter = 'none';
    e = { c, pad }; softCache.set(k, e);
  }
  const sx = w / W0, sy = h / H0;
  ctx.drawImage(e.c, x - e.pad * sx, y - e.pad * sy, e.c.width * sx, e.c.height * sy);
}
export function tintedImg(key: string, color: string) {
  const k = `${key}|${color}`;
  let c = tinted.get(k);
  if (!c) {
    const im = img[key];
    c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    const g = c.getContext('2d')!;
    g.drawImage(im, 0, 0);
    g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = 'destination-in'; g.drawImage(im, 0, 0);
    tinted.set(k, c);
  }
  return c;
}
const glyph = (name: string, color: string) => tintedImg(`glyph_${name}`, color);
/** 0.9g: a clay colour's vivid average (tints the clear bubble's rim). */
export const ballTint = (c: number) => ballRGB[c] ?? '#ffffff';

// Ball shadows (0.8c): one offscreen sprite made from a ball's own alpha silhouette, black, blurred ~7 px, padded so the blur is not clipped.
// Drawn at the bubble's size (d = 2R + 2) so one drawImage per shadow; SH_PAD is the padding on each side in canvas px.
const SH_BLUR = 7, SH_PAD = 24;
let shadowSprite: HTMLCanvasElement | null = null;
function buildShadow() {
  const d = 2 * R + 2, n = Math.ceil(d + 2 * SH_PAD), c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d')!, sil = tintedImg('ball_pink', '#000000'); // black copy with the ball's alpha
  if (typeof (g as any).filter === 'string') { g.filter = `blur(${SH_BLUR}px)`; g.drawImage(sil, (n - d) / 2, (n - d) / 2, d, d); g.filter = 'none'; }
  else { // no ctx.filter: a few offset low-alpha copies fake the blur
    g.globalAlpha = 0.12;
    for (let a = 0; a < 16; a++) for (const r of [SH_BLUR * 0.45, SH_BLUR * 0.9]) g.drawImage(sil, (n - d) / 2 + Math.cos(a * Math.PI / 8) * r, (n - d) / 2 + Math.sin(a * Math.PI / 8) * r, d, d);
  }
  shadowSprite = c;
}
/** One shadow under a bubble drawn at (x, y): offset, scaled about the bubble's centre, faded. sx / sy / rot follow the bubble's own squash. */
function shadowAt(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, alpha: number, sx = 1, sy = 1, rot = 0) {
  if (!shadowSprite) buildShadow();
  const n = shadowSprite!.width * 1.06;
  ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x + dx, y + dy); if (rot) ctx.rotate(rot); ctx.scale(sx, sy);
  ctx.drawImage(shadowSprite!, -n / 2, -n / 2, n, n); ctx.restore();
}
/** Clay text: one glyph sprite per character, tinted `fill`, over a darker `shadow` copy offset down-right.
 *  0.9f: `outline` (a fraction of the size, e.g. 0.06) adds a rim of the shadow colour all round (8 offset copies) so the text reads on any background. */
export function text(ctx: CanvasRenderingContext2D, str: string, x: number, y: number, size: number, fill: string, shadow = '#3a2c3f', align: CanvasTextAlign = 'center', outline = 0) {
  const h = size, gap = h * 0.05;
  const parts = [...str.toUpperCase()].map((ch) => {
    const name = GLYPH[ch] ?? ch;
    return img[`glyph_${name}`] ? { name, w: (img[`glyph_${name}`].width / img[`glyph_${name}`].height) * h } : { name: '', w: h * 0.38 };
  });
  const total = parts.reduce((n, p) => n + p.w + gap, -gap);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const off = Math.max(2, h * 0.06), o = outline * h;
  for (const p of parts) {
    if (p.name) {
      const dy = p.name === 'comma' || p.name === 'dot' ? h * 0.3 : 0; // these sit mid-row on the sheet; drop them to the baseline
      const sh = glyph(p.name, shadow);
      if (o > 0) for (let a = 0; a < 8; a++) ctx.drawImage(sh, cx + Math.cos(a * Math.PI / 4) * o, y - h / 2 + dy + Math.sin(a * Math.PI / 4) * o, p.w, h); // dark rim
      ctx.drawImage(sh, cx + off + o * 0.5, y - h / 2 + off + o * 0.5 + dy, p.w, h); // a darker clay copy underneath, for contrast
      ctx.drawImage(glyph(p.name, fill), cx, y - h / 2 + dy, p.w, h);
    }
    cx += p.w + gap;
  }
}
/** Width of `str` in clay glyphs at `size` (for fitting text on a plate). */
export function textWidth(str: string, size: number) {
  const gap = size * 0.05;
  return [...str.toUpperCase()].reduce((n, ch) => { const im = img[`glyph_${GLYPH[ch] ?? ch}`]; return n + (im ? (im.width / im.height) * size : size * 0.38) + gap; }, -gap);
}

function character(ctx: CanvasRenderingContext2D, key: string, x: number, footY: number, time: number, bounce: number) {
  const im = img[key], s = 0.86;
  const squash = 1 + Math.sin(time * 3.1 + x) * 0.018;
  const hop = bounce ? Math.abs(Math.sin(time * 9 + x)) * bounce : 0;
  contactShadow(ctx, `still_${key}`, 0, x, footY, s, s, Math.exp(-hop / 60), 1 - Math.min(0.4, hop / 150)); // stays on the ground while the sprite hops: smaller and lighter
  ctx.save(); ctx.translate(x, footY - hop); ctx.scale(s / squash, s * squash);
  ctx.drawImage(im, -im.width / 2, -im.height); ctx.restore();
}

let needleVal = 0, needleAt = 0, patchAt = 0;

function popPose(g: Game) {
  if (g.state === 'lose') return 'lose'; if (g.state === 'win') return 'win';
  if (g.sinceFire < 0.22) return 'fire'; if (g.sinceCheer < 1.1) return 'cheer';
  if (g.danger) return 'panic'; if (g.frenzy > 0) return 'cheer'; // danger wins once the cheer burst is over
  if (g.sinceDrop < 1.2) return 'react';
  return g.sinceAimMove < 0.3 ? 'work' : 'idle';
}
function fizzPose(g: Game) {
  if (g.state === 'lose') return 'lose'; if (g.state === 'win') return 'win';
  if (g.sinceFire < 0.3) return 'fire'; if (g.sinceCheer < 1.1) return 'cheer';
  if (g.danger || g.sincePress < 1.2) return 'panic'; if (g.frenzy > 0) return 'cheer';
  if (g.sinceMiss < 0.9) return 'react';
  return g.sinceFire < 0.75 ? 'work' : 'idle';
}

/** 0.9c: the SHOTS and PAUSE signs are sprites (tools/signs.py), hung on the right frame post at LAYOUT.signs; above the scene patches, below everything else. */
function drawSigns(ctx: CanvasRenderingContext2D, g: Game) { // 0.9g perf: the signs and the tag are loaded with everything else (loadAssets)
  for (const k of ['shots', 'pause'] as const) { const im = img[`sign_${k}`]; if (im) ctx.drawImage(im, LAYOUT.signs[k].x, LAYOUT.signs[k].y); }
  // 0.9f: the ROWS tag (assets/ui/rowstag.png, tools/uikit.py) hangs on a nail in the utility pole right of SHOTS; rows still to come, in white clay in its black box (like the SHOTS digits).
  // It swings when a row drops in.
  const T = LAYOUT.rowsTag, tag = img.rowstag, nx = WORLDS[shownWorld].nailX;
  if (!tag) return;
  const sw = g.sincePress < 2.5 ? 0.16 * Math.exp(-g.sincePress * 2.2) * Math.sin(g.sincePress * 8.5) : 0;
  ctx.save(); ctx.translate(nx, T.nail.y); ctx.rotate(T.tilt + sw); ctx.scale(T.scale, T.scale);
  ctx.drawImage(tag, -T.hook.x, -T.hook.y);
  const n = g.state === 'menu' ? '--' : String(Math.max(0, g.reserve)).padStart(2, '0'), hot = g.state === 'play' && g.reserve <= 2;
  text(ctx, n, T.box.x - T.hook.x, T.box.y - T.hook.y, T.size / T.scale, hot ? '#ff6a4d' : '#ffffff', '#000000');
  ctx.restore();
  ctx.save(); ctx.fillStyle = '#2a2420'; ctx.beginPath(); ctx.arc(nx, T.nail.y + 2, 5, 0, Math.PI * 2); ctx.fill(); // the nail head over the chain loop
  ctx.fillStyle = 'rgba(220,210,190,0.55)'; ctx.beginPath(); ctx.arc(nx - 1.5, T.nail.y + 0.5, 1.8, 0, Math.PI * 2); ctx.fill(); ctx.restore();
}

/** The master picture and every patch share one transform, so screen shake (and its tiny grow) moves them together. */
function onPlate(ctx: CanvasRenderingContext2D, g: Game, fn: () => void) {
  const k = 1 + g.shake / 1500; // the plate grows a hair while shaking so its edges never show
  ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(k, k); ctx.translate(-W / 2, -H / 2); fn(); ctx.restore();
}

// ---- Build 0.9g: clay goo pops built from hard-edged clay PIECES moved by code every frame (src/goo.ts; atlases by tools/goopieces.py: one per ball colour + one
// colour-free shadow atlas). Replaces the 0.9e/0.9f baked 9 fps video goo (its board-sized layer, feathered edge mask and per-frame bitmaps are gone).
// The small splat atlases (assets/goo/splat_<style>_<colour>.webp) stay: Fizz's delivery goo (bursts, puddles) still uses them.
const gooBmp = new Map<string, ImageBitmap>(); // `splat_${style}_${colour}` -> decoded splat atlas; `pieces_${colour}` -> the colour's piece atlas
const gooLoads: Record<number, Promise<void>> = {};
const WHITE = COLOR_NAMES.indexOf('white');
/** The sheet colour of a cell: a rainbow bubble pops as the neutral (white) clay. */
const gooColour = (c: number) => (c === RAINBOW ? WHITE : c);
let gooWanted = new Set<number>();
let gooPieces: GooManifest | null = null, gooShadowAtlas: ImageBitmap | null = null;
const gooSim = new GooSim();
/** Load one colour's atlases (the goo piece atlas, ~0.3 MB download / 2.9 MB decoded, and the 2 delivery splats). Idempotent; a file that fails just stays missing and its pops fall back to a grow-and-fade. */
function gooLoadColour(ci: number): Promise<void> {
  const nm = COLOR_NAMES[ci];
  if (!nm || typeof createImageBitmap !== 'function') return Promise.resolve();
  return (gooLoads[ci] ??= (async () => {
    const fetchBmp = async (f: string) => { const r = await fetch(`assets/goo/${f}.webp`); return r.ok ? createImageBitmap(await r.blob(), { premultiplyAlpha: 'premultiply' }) : null; };
    const keys = [...(gooPieces ? [`pieces_${nm}`] : []), ...SPLAT.filter((k) => gooSplat?.[k]).map((k) => `splat_${k}_${nm}`)];
    await Promise.all(keys.map(async (k) => { try { const b = await fetchBmp(k); if (b) { if (gooWanted.has(ci)) gooBmp.set(k, b); else b.close(); } } catch { /* missing */ } }));
  })());
}
/** Free a colour that is no longer on the board (keeps decoded memory to this stage's colours + white). */
function gooEvict(ci: number) {
  const nm = COLOR_NAMES[ci]; delete gooLoads[ci];
  for (const k of [...SPLAT.map((s) => `splat_${s}_${nm}`), `pieces_${nm}`]) { const b = gooBmp.get(k); if (b) { b.close(); gooBmp.delete(k); } }
}
(window as any).__goo = { bmp: gooBmp, sim: gooSim, wanted: () => gooWanted, manifest: () => gooPieces, shadow: () => gooShadowAtlas, GOO }; // debugging / benchmarks
let palKey = '';
/** A new stage brings new colours: load them (and white, the rainbow clay) at once, free the old ones (cheap string check per frame). */
function gooWatchPalette(g: Game): Promise<unknown> {
  const k = g.palette.join(','); if (k === palKey) return Promise.resolve(); palKey = k;
  gooWanted = new Set([...g.palette, WHITE]);
  COLOR_NAMES.forEach((_, i) => { if (!gooWanted.has(i)) gooEvict(i); });
  return Promise.all([...gooWanted].map(gooLoadColour));
}
const gooSpawned = new WeakSet<PopFx>();
let gooAt = 0;
/** Advance the goo by the game clock (so pause holds it) and spawn the pieces of every pop that has just started (caught up to its exact age). */
function gooSync(g: Game) {
  let dt = g.time - gooAt; gooAt = g.time;
  if (!(dt >= 0 && dt < 0.25)) dt = 0; // a stage reload or a debugger jump: no catch-up
  gooSim.step(dt);
  if (!gooPieces) return;
  for (const p of g.pops) {
    if (p.t < 0 || !p.goo || gooSpawned.has(p)) continue;
    gooSpawned.add(p);
    const n0 = gooSim.pieces.length;
    const crowd = g.pops.reduce((k, q) => k + (q.goo && q.t < 0.6 ? 1 : 0), 0); // this burst's size (started or still waiting): a big clear breaks up most of its splats
    gooSim.spawn({ x: p.x, y: p.y, color: p.cell.color, scale: p.scale, role: p.goo, flip: p.flip, rot: p.rot, crowd }, RAINBOW, g.palette);
    if (p.t > 0) { const fresh = gooSim.pieces.splice(n0); const tmp = new GooSim(); tmp.pieces = fresh; tmp.step(p.t); gooSim.pieces.push(...tmp.pieces); }
  }
}
/** All goo pieces, ABOVE the board balls, the aim beads and the shot (below the cannon, the characters and the HUD); each with its own drop shadow (goo.ts). */
const gooWarm = new WeakSet<ImageBitmap>();
function drawGoo(ctx: CanvasRenderingContext2D, g: Game) {
  gooSync(g);
  // upload each atlas to the GPU as soon as it is loaded (stage start) rather than on the first pop: draw one empty corner pixel of it, transformed and translucent like the pieces
  for (const b of [gooShadowAtlas, ...[...gooWanted].map((c) => gooBmp.get(`pieces_${COLOR_NAMES[c]}`))]) if (b && !gooWarm.has(b)) { gooWarm.add(b); ctx.save(); ctx.globalAlpha = 0.5; ctx.setTransform(0.7, 0.3, -0.3, 0.7, 1, 1); ctx.drawImage(b, b.width - 2, b.height - 2, 2, 2, 0, 0, 2, 2); ctx.restore(); }
  drawGooPieces(ctx, gooSim, (c) => gooBmp.get(`pieces_${COLOR_NAMES[gooColour(c)]}`), gooShadowAtlas ?? undefined);
}
/** True while a pop's goo has no piece atlas yet (its colour is still loading): it grows and fades as the bubble instead. */
const gooMissing = (p: PopFx) => !(gooPieces && gooBmp.has(`pieces_${COLOR_NAMES[gooColour(p.cell.color)]}`));

/** The small wet splat (pops beyond the goo cap): one frame of the baked per-colour atlas (24 fps), randomly rotated. */
function drawSplat(ctx: CanvasRenderingContext2D, p: PopFx, time: number) {
  const def = p.style ? gooSplat?.[p.style] : undefined, bm = p.style ? gooBmp.get(`splat_${p.style}_${COLOR_NAMES[gooColour(p.cell.color)]}`) : undefined;
  if (!def || !bm) { // not loaded: a plain grow-and-fade of the bubble itself
    if (p.t < 0.2) { const k = p.t / 0.2; bubble(ctx, p.cell, p.x, p.y, time, 0, (1 + k * 0.7) * p.scale, (1 + k * 0.7) * p.scale, 0, 1 - k); }
    return;
  }
  const f = Math.floor(p.t * def.fps); if (f >= def.frames) return;
  const d = def.size * (def.k ?? 1) * p.scale;
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot ?? 0);
  ctx.drawImage(bm, (f % def.cols) * def.size, Math.floor(f / def.cols) * def.size, def.size, def.size, -d / 2, -d / 2, d, d); ctx.restore();
}

// ---- contact shadows (tools/shadows.py): built from each sprite frame's own bottom alpha, flattened and blurred, one half-size tile per frame
interface ShadowDef { frames: number; cols: number; tw: number; th: number; x0: number; foot: [number, number] }
let shadowDefs: Record<string, ShadowDef> = {};
/** A creature's or the cannon's grounded shadow: a tight dark one (0.55) and a wider, taller faint one (0.25), both centred on the ground line under the sprite's foot at screen x `sx`.
 *  `fade` (0..1) lightens both and `narrow` shrinks them (a hopping creature's shadow gets smaller and lighter). Two drawImage calls from a small sheet. */
function contactShadow(ctx: CanvasRenderingContext2D, key: string, f: number, sx: number, groundY: number, sxScale: number, syScale: number, fade = 1, narrow = 1) {
  const d = shadowDefs[key], im = img[`shadow_${key}`]; if (!d || !im) return;
  const cx = sx + (d.x0 - d.foot[0] + d.tw) * sxScale, w = 2 * d.tw * sxScale * narrow, h = 2 * d.th * syScale * (0.6 + 0.4 * narrow);
  const rx = (f % d.cols) * d.tw, ry = Math.floor(f / d.cols) * d.th;
  ctx.save();
  ctx.globalAlpha = 0.25 * fade; ctx.drawImage(im, rx, ry, d.tw, d.th, cx - w * 0.75, groundY - h * 1.1, w * 1.5, h * 2.2);
  ctx.globalAlpha = 0.55 * fade; ctx.drawImage(im, rx, ry, d.tw, d.th, cx - w / 2, groundY - h / 2, w, h);
  ctx.restore();
}

/** 0.9e: the next ball's contact shadow, in the style of tools/shadows.py (the bottom band of the silhouette squashed flat and blurred, drawn tight at 0.55 and 1.5x / 2.2x at 0.25).
 *  For a ball the band is a short flat ellipse about 1.2 R wide; `fade` and `narrow` follow its height above the pavement like a hopping creature's. */
let ballShadowTile: HTMLCanvasElement | null = null;
const BALL_SH = { w: 1.5, h: 8, blur: 2.6, pad: 10 }; // band width in R, band height px, blur px, padding
function ballContactShadow(ctx: CanvasRenderingContext2D, x: number, groundY: number, sx: number, fade = 1, narrow = 1) {
  if (!ballShadowTile) {
    const tw = Math.ceil(BALL_SH.w * R + 2 * BALL_SH.pad), th = Math.ceil(BALL_SH.h + 2 * BALL_SH.pad), c = document.createElement('canvas'); c.width = tw; c.height = th;
    const g = c.getContext('2d')!; g.fillStyle = '#000';
    if (typeof (g as any).filter === 'string') g.filter = `blur(${BALL_SH.blur}px)`;
    g.beginPath(); g.ellipse(tw / 2, th / 2, (BALL_SH.w * R) / 2, BALL_SH.h / 2, 0, 0, Math.PI * 2); g.fill();
    ballShadowTile = c;
  }
  const tw = ballShadowTile.width, th = ballShadowTile.height, w = tw * sx * narrow, h = th * (0.6 + 0.4 * narrow), cy = groundY + 2; // a hair below the contact point, so the dark core shows under the ball
  ctx.save();
  ctx.globalAlpha = 0.35 * fade; ctx.drawImage(ballShadowTile, x - w * 0.75, cy - h * 1.1, w * 1.5, h * 2.2);
  ctx.globalAlpha = 0.9 * fade; ctx.drawImage(ballShadowTile, x - w / 2, cy - h / 2, w, h); // darker than the creatures' (0.25 / 0.55): the asphalt here is already dark
  ctx.restore();
}

// ---- Build 0.9d: the delivered ball's goo (baked splat atlas, already tinted per colour), puddles and drips
/** One frame of the baked small splat in the ball's colour (rainbow = the neutral white clay). Returns false if the atlas is not loaded. */
function drawSplatFrame(ctx: CanvasRenderingContext2D, color: number, f: number, x: number, y: number, w: number, h: number, rot: number, alpha: number) {
  const def = gooSplat?.paint, bm = gooBmp.get(`splat_paint_${COLOR_NAMES[gooColour(color)]}`); if (!def || !bm) return false;
  f = Math.min(def.frames - 1, Math.max(0, f));
  ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, y); if (rot) ctx.rotate(rot);
  ctx.drawImage(bm, (f % def.cols) * def.size, Math.floor(f / def.cols) * def.size, def.size, def.size, -w / 2, -h / 2, w, h); ctx.restore();
  return true;
}
const dripColour = (c: number) => (c === RAINBOW ? '#f2b2dc' : ballRGB[c] ?? '#ffffff');
function drawPuddles(ctx: CanvasRenderingContext2D, g: Game) { // tinted goo puddles on the ground, fading over 2 s (flat: the splat squashed to a third of its height)
  for (const p of g.puddles) {
    const k = p.t / PUDDLE_LIFE, a = Math.min(1, p.t / 0.08) * 0.85 * (1 - k * k * k), w = p.w * 1.75 * (0.8 + 0.2 * Math.min(1, p.t / 0.15));
    drawSplatFrame(ctx, p.color, 8, p.x, p.y, w, w * 0.3, 0, a);
  }
}
/** Build 0.9g: the white clay ball (and goo) filmed in the new barf / poop clips, drawn over the clip frame in the next ball's colour: tile -> multiply by the colour -> keep the tile's alpha. Rainbow stays white clay. */
let tintCanvas: HTMLCanvasElement | null = null;
function drawDeliveryTint(ctx: CanvasRenderingContext2D, g: Game, kind: string, frame: number, x: number, footY: number, s: number) {
  const c = clips.fizz[kind], t = c && (c.def as any).tint as { first: number; frames: number; cols: number; x: number; y: number; w: number; h: number } | undefined, im = img[`clip_${c?.set}_${kind}_tint`];
  if (!t || !im) return;
  const k = Math.min(c.def.frames - 1, Math.floor(frame)) - t.first, col = g.deliveryColor;
  if (k < 0 || k >= t.frames) return;
  const tc = tintCanvas ?? (tintCanvas = document.createElement('canvas'));
  if (tc.width < t.w || tc.height < t.h) { tc.width = Math.max(tc.width, t.w); tc.height = Math.max(tc.height, t.h); }
  const tx = tc.getContext('2d')!, sx = (k % t.cols) * t.w, sy = Math.floor(k / t.cols) * t.h;
  tx.globalCompositeOperation = 'copy'; tx.drawImage(im, sx, sy, t.w, t.h, 0, 0, t.w, t.h);
  if (col !== RAINBOW) {
    tx.globalCompositeOperation = 'multiply'; tx.fillStyle = ballRGB[col] ?? '#ffffff'; tx.fillRect(0, 0, t.w, t.h); // goo: the white clay in the ball's colour
    tx.globalCompositeOperation = 'destination-in'; tx.drawImage(im, sx, sy, t.w, t.h, 0, 0, t.w, t.h);
    const b = ((c.def as any).balls as number[][] | undefined)?.find((q) => q[0] === k + t.first), spr = img[`ball_${COLOR_NAMES[col]}`];
    if (b && spr) { // the emerging ball itself: the real clay ball sprite, only where the filmed ball shows (lips and teeth stay in front)
      tx.save(); tx.globalCompositeOperation = 'source-atop'; tx.beginPath(); tx.arc(b[1] - t.x, b[2] - t.y, b[3] * 1.06, 0, Math.PI * 2); tx.clip();
      tx.drawImage(spr, b[1] - t.x - b[3] * 1.04, b[2] - t.y - b[3] * 1.04, b[3] * 2.08, b[3] * 2.08); tx.restore();
    }
  }
  tx.globalCompositeOperation = 'source-over';
  const d = c.def; ctx.drawImage(tc, 0, 0, t.w, t.h, x + (t.x - d.foot.x) * s, footY + (t.y - d.foot.y) * s, t.w * s, t.h * s);
}
function drawDeliveryFx(ctx: CanvasRenderingContext2D, g: Game) {
  for (const b of g.bursts) { const sz = 176 * b.scale; drawSplatFrame(ctx, b.color, 1 + Math.floor(b.t * 24), b.x, b.y, sz, sz, b.rot, 1 - Math.max(0, b.t - 0.25) / 0.15); }
  for (const k of g.drips) {
    if (k.t < 0) continue;
    const u = k.t / k.life, w = k.size * (1 - 0.4 * u), h = k.size * (1.2 + Math.min(1.4, Math.abs(k.vy) / 500));
    ctx.save(); ctx.globalAlpha *= 1 - u * u; ctx.fillStyle = dripColour(k.color); ctx.beginPath(); ctx.ellipse(k.x, k.y, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha *= 0.5; ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(k.x - w * 0.15, k.y - h * 0.15, w * 0.12, h * 0.18, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
}

const mkBall = (color: number): Cell => ({ color, item: -1, bumpT: 9, bumpX: 0, bumpY: 0 });
/**
 * 0.9g timer mode: the row clock on the top beam. "DROP IN n" (whole seconds) in cream clay; for the last ROW_WARN_SECS seconds it is big and red and punches
 * on every second (a tick sounds in game.ts); while FREEZE runs it reads "FROZEN n" in ice blue; during the tutorial / a power show it just holds.
 */
function drawDropIn(ctx: CanvasRenderingContext2D, g: Game, t: number) {
  if (g.state !== 'play' || g.reserve <= 0) return;
  const D = LAYOUT.dropIn;
  if (g.freezeT > 0) { text(ctx, `FROZEN ${Math.ceil(g.freezeT)}`, D.x, D.y, D.size * (1 + Math.sin(t * 5) * 0.03), '#9fe8ff', '#1d3a4a'); return; }
  const n = g.dropIn, hot = n <= ROW_WARN_SECS && !g.pushDue;
  if (!hot) { text(ctx, `DROP IN ${n}`, D.x, D.y, D.size, '#fff3c4'); return; }
  const pk = g.sinceTick < 0.3 ? 1 + 0.45 * (1 - g.sinceTick / 0.3) ** 2 : 1; // punches in at 1.45x on each second and settles
  const size = D.hotSize * pk * (n === 1 ? 1 + Math.sin(t * 22) * 0.04 : 1);
  ctx.save(); ctx.translate(D.x, D.hotY); ctx.rotate(Math.sin(t * 17) * (n === 1 ? 0.03 : 0.012));
  text(ctx, `DROP IN ${n}`, 0, 0, size, n === 1 ? '#ff4a3a' : '#ff8a3c', '#3a1410', 'center', 0.05);
  ctx.restore();
}

/**
 * 0.9g: a ball in hand (loaded in the cannon or waiting on the ground): the rainbow shell while Frenzy / WILD is loaded; a CHAMELEON ball cross-fades between its
 * colours' ball sprites (Game.chamLook), wobbles, and wears a halo of small beads, one per colour of its cycle in order, the live one big and lifted, so the player
 * can see what comes next and time the shot. `up` = the direction of the halo's middle (screen radians; -PI/2 is straight up). Else the plain bubble.
 */
function handBall(ctx: CanvasRenderingContext2D, g: Game, cell: Cell, x: number, y: number, t: number, phase: number, sx: number, sy: number, rot: number, up: number) {
  if (g.rainbowLoaded) { bubble(ctx, { ...cell, color: RAINBOW, item: -1 }, x, y, t, phase, sx, sy, rot); return; }
  if (cell.cham === undefined) { bubble(ctx, cell, x, y, t, phase, sx, sy, rot); return; }
  const L = g.chamLook(cell), cyc = g.chamCycle, n = cyc.length, wob = Math.sin(t * 2.6 + phase) * 0.22;
  bubble(ctx, { ...cell, color: L.from, item: -1 }, x, y, t, phase, sx, sy, rot + wob);
  if (L.k > 0) bubble(ctx, { ...cell, color: L.to, item: -1 }, x, y, t, phase, sx, sy, rot + wob, L.k);
  const rho = (R + 1) * Math.max(sx, sy) + 20, spread = Math.min(Math.PI * 0.9, Math.max(0, n - 1) * 0.42);
  for (let j = 0; j < n; j++) {
    const w = j === L.i ? 1 - L.k : j === (L.i + 1) % n ? L.k : 0, a = up - spread / 2 + (n > 1 ? (spread * j) / (n - 1) : 0), d = 15 + 13 * w;
    const bx = x + Math.cos(a) * (rho + 6 * w), by = y + Math.sin(a) * (rho + 6 * w);
    sprite(ctx, `ball_${COLOR_NAMES[cyc[j]]}`, bx, by, d, d, 0, 0.6 + 0.4 * w);
  }
}

// ---- worlds (src/worlds.ts): the current level's picture, with the next one fetched ahead; the others are freed (8 MB each once decoded)
let shownWorld = 0; const worldLoads = new Map<number, Promise<void>>();
/** Fetch level i's picture in the background (no-op when it is there or on its way). */
export function wantWorld(i: number) {
  if (i <= 0 || i >= WORLDS.length || img[`world_${i}`] || worldLoads.has(i)) return;
  worldLoads.set(i, loadPic(WORLDS[i].bg).then((im) => { img[`world_${i}`] = im; }, () => undefined).then(() => { worldLoads.delete(i); }));
}
let anim: WorldAnim | null = null; const animData = new Map<number, Promise<Record<string, Perf> | null>>(); const animKeys = (d: Record<string, Perf>) => Object.values(d).map((p) => `worlds/${p.file}`);
/** Level i's performances: fetched and their first frames decoded. Null when it has none. */
const wantAnim = (i: number) => { if (!WORLDS[i]?.anim) return Promise.resolve(null); if (!animData.has(i)) animData.set(i, optionalJson<Record<string, Perf>>(`assets/worlds/${WORLDS[i].id}.json`)); return animData.get(i)!.then(async (d) => { if (d) await prepareFrames(animKeys(d)); return d; }); };
/** The picture to draw now. Until a level's own picture has arrived the last one stays up. */
function worldTick(g: Game): Pic {
  const want = Math.min(g.stage, WORLDS.length - 1); wantWorld(want);
  if (want !== shownWorld && (want === 0 || img[`world_${want}`])) {
    const left = shownWorld; shownWorld = want; wantWorld(want + 1); anim = null;
    animData.get(left)?.then((d) => { if (d && shownWorld !== left) releaseFrames(animKeys(d)); });
    void wantAnim(want).then((d) => { if (d && shownWorld === want) { anim = new WorldAnim(d); (window as any).__anim = anim; } });
    if (want !== 0) for (const l of Object.values(SCENE_LOOP)) audio.stop(l); // the street's hose and tube hum stay on the street
    for (let i = 1; i < WORLDS.length; i++) if (i !== want && i !== want + 1 && img[`world_${i}`]) { const im = img[`world_${i}`]; delete img[`world_${i}`]; if ('close' in im) im.close(); }
  }
  return shownWorld === 0 ? img.bg : img[`world_${shownWorld}`];
}

export function draw(ctx: CanvasRenderingContext2D, g: Game) {
  const t = g.time;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // gameplay cues -> scene performances; patch clocks follow the game clock (so pause and hit-stop hold them too)
  const plate = worldTick(g), street = shownWorld === 0; // the filmed patches belong to the Neighborhood picture
  if (street) for (const c of g.cues) patches.cue(c); else for (const c of g.cues) anim?.cue(c);
  g.cues.length = 0;
  if (street) patches.update(Math.min(0.1, Math.max(0, g.time - patchAt))); else anim?.update(Math.min(0.1, Math.max(0, g.time - patchAt))); patchAt = g.time;
  gooWatchPalette(g);
  tickFrames(ctx); // 0.9g perf: upload newly decoded frame chunks (under the plate), close unused ones
  ctx.save();
  if (g.shake > 0) ctx.translate((Math.random() - 0.5) * g.shake, (Math.random() - 0.5) * g.shake); // shake moves the whole canvas, plate and patches included
  onPlate(ctx, g, () => { ctx.drawImage(plate, 0, 0, W, H); if (street) patches.draw(ctx); else anim?.draw((file, f, x, y) => drawFrame(ctx, `worlds/${file}`, f, x, y, 1, 1)); drawSigns(ctx, g); }); // the picture IS the scene: frame, signs, gauge, chalkboard
  const lastOne = g.mode === 'timer' ? g.freezeT <= 0 && g.rowClock <= 1 : g.shotsToPush === 1; // 0.9g timer: the last second on the row clock
  const warn = g.state === 'play' && lastOne && g.reserve > 0 ? Math.sin(t * 80) * 2.4 : 0; // last shot / second before a press: row 0 trembles (move only)

  // danger line: a row of faint clay beads
  const dy = LAYOUT.dangerY - 4;
  for (let x = BOARD.x + 20; x < BOARD.x + BOARD.w - 14; x += 30) sprite(ctx, 'ball_pink', x, dy, 9, 9, 0, g.danger ? 0.45 + 0.35 * Math.sin(t * 8) : 0.22);

  // ball shadows: the same sprite under every bubble, all drawn first so a shadow never darkens a neighbour's face
  const BD = LAYOUT.board;
  ctx.save(); ctx.beginPath(); ctx.rect(BD.x, BD.y, BD.w, BD.h); ctx.clip(); // everything below stays on the chalkboard
  if (!shadowSprite) buildShadow();
  { // soft inner shadow under the top beam: the shadow sprite stretched across the board (scaleX to board width, scaleY 0.5)
    const n = shadowSprite!.width, sxw = BD.w / (n - 2 * SH_PAD - 2 * SH_BLUR); // the sprite's solid core spans about the board width
    ctx.save(); ctx.globalAlpha *= 0.35; ctx.translate(BD.x + BD.w / 2, BD.y + 8); ctx.scale(sxw, 0.5); ctx.drawImage(shadowSprite!, -n / 2, -n / 2, n, n); ctx.restore();
  }
  g.grid.each((r, c, cell) => {
    const p = g.cellXY(r, c); p.y -= g.pressOff;
    let ox = r === 0 ? warn : 0, oy = 0;
    if (cell.bumpT >= 0 && cell.bumpT < 0.5) { const k = Math.sin(cell.bumpT * 34) * Math.exp(-cell.bumpT * 9) * 7; ox = cell.bumpX * k; oy = cell.bumpY * k; }
    shadowAt(ctx, p.x + ox, p.y + oy, 6, 9, 0.6);
  });
  ctx.restore();

  // board
  g.grid.each((r, c, cell) => {
    const p = g.cellXY(r, c), phase = r * 1.7 + c * 2.3;
    p.y -= g.pressOff; // after a press the board eases down into place
    let ox = r === 0 ? warn : 0, oy = 0;
    if (cell.bumpT >= 0 && cell.bumpT < 0.5) { const k = Math.sin(cell.bumpT * 34) * Math.exp(-cell.bumpT * 9) * 7; ox = cell.bumpX * k; oy = cell.bumpY * k; }
    const breathe = 1 + Math.sin(t * 2 + phase) * 0.012;
    bubble(ctx, cell, p.x + ox, p.y + oy, t, phase, breathe, breathe);
  });

  // aim guide: marching beads of the loaded bubble's clay
  if (g.state === 'play' && !g.shot) {
    const key = g.rainbowLoaded ? 'shell_rainbow' : `ball_${COLOR_NAMES[g.current.color]}`;
    const pts = g.aimPath(g.frenzy > 0 ? 6 : 1);
    const dot = g.rainbowLoaded ? 20 : 14; // Frenzy: rainbow shell beads, bigger
    pts.forEach((p, i) => { if (p.y > LAYOUT.chalkBottom - dot / 2 || p.x < BOARD.x + dot / 2 || p.x > BOARD.x + BOARD.w - dot / 2) return; sprite(ctx, key, p.x, p.y, dot, dot, 0, 0.9 - (i / pts.length) * 0.5); }); // dots never leave the chalkboard
  }

  // falling bubbles, flying shot
  ctx.save(); ctx.beginPath(); ctx.rect(BD.x, BD.y, BD.w, BD.h); ctx.clip(); // lifted shadows: bigger offset, fainter, never past the chalkboard
  for (const f of g.fallers) shadowAt(ctx, f.x, f.y, 9, 14, 0.4);
  if (g.shot && g.shot.hold <= 0 && !(g.sinceFire - LAUNCH_HOLD < 0.045)) shadowAt(ctx, g.shot.x, g.shot.y, 9, 14, 0.4);
  ctx.restore();
  for (const f of g.fallers) bubble(ctx, f.cell, f.x, f.y, t, 0, 1, 1, f.rot);
  const inBore = !!g.shot && (g.shot.hold > 0 || g.sinceFire - LAUNCH_HOLD < 0.045); // in the barrel or just leaving it: drawn with the cannon (below), not here
  if (g.shot && g.shot.hold <= 0 && !inBore) { // squeezed out of the mouth long and thin (0.65 x 1.5 along the aim), relaxing to round over 0.1 s
    const a = Math.atan2(g.shot.vy, g.shot.vx), u = Math.min(1, Math.max(0, (g.sinceFire - LAUNCH_HOLD) / 0.1));
    const z = LAYOUT.seat.scale + (1 - LAYOUT.seat.scale) * Math.min(1, (g.sinceFire - LAUNCH_HOLD) / 0.03); // full size by the time it clears the rim
    bubble(ctx, g.shot.cell, g.shot.x, g.shot.y, t, 0, (1.5 - 0.5 * u) * z, (0.65 + 0.35 * u) * z, a);
  }

  // pending bubbles (a pop or a power is still a moment away: the bubble stays where it was), then the goo falling in front of the stack (below the cannon, the characters and the HUD)
  for (const p of g.pops) if (p.t < 0) bubble(ctx, p.cell, p.x, p.y, t, p.x * 0.013, 1, 1);
  drawGoo(ctx, g);
  for (const p of g.pops) if (!p.goo && p.t >= 0) drawSplat(ctx, p, t);
  for (const p of g.pops) if (p.goo && p.t >= 0 && gooMissing(p) && p.t < 0.2) { const k = p.t / 0.2; bubble(ctx, p.cell, p.x, p.y, t, 0, 1 + k * 0.7, 1 + k * 0.7, 0, 1 - k); } // goo assets missing: grow and fade the bubble

  drawPuddles(ctx, g); // under the characters
  // Pop and Fizz
  const hype = g.frenzy > 0 ? 26 : g.sinceCheer < 1.1 ? 14 : 0;
  // Characters: video clips where a sheet exists, still poses otherwise.
  if (g.delivery && !g.delivery.started && clips.fizz[g.delivery.kind]) wantFrames(`clips/${clips.fizz[g.delivery.kind].set}_${g.delivery.kind}.webp`); // 0.9g perf: decode the next delivery clip before it starts
  const actor = (who: string, x: number, pose: string, bounce: number, s: number, phase: number) => {
    const set = clips[who];
    const covered = set.idle && !((pose === 'win' && !set.win) || (pose === 'lose' && !set.lose) || (pose === 'fire' && !set.fire));
    if (covered) {
      stepAnim(who, g);
      const dv = who === 'fizz' && g.state === 'play' ? g.delivery : null; // Fizz's delivery clip (barf / hiccup / poop / bigbarf) replaces his idle and bored
      if (dv?.started && set[dv.kind]) { drawAnim(ctx, who, x, LAYOUT.characters.footY, s, dv.kind, dv.frame); drawDeliveryTint(ctx, g, dv.kind, dv.frame, x, LAYOUT.characters.footY, s); }
      else drawAnim(ctx, who, x, LAYOUT.characters.footY, s);
    }
    else character(ctx, `${who}_${pose}`, x, LAYOUT.characters.footY, t + phase, bounce);
  };
  const ch = LAYOUT.characters;
  if (!gagHides('pop')) actor('pop', ch.pop.x, popPose(g), g.state === 'win' ? 22 : hype, ch.scale, 0); // 0.9g idle gag: the take shows them (drawn after the cannon)
  if (!gagHides('right')) actor('fizz', ch.fizz.x, fizzPose(g), g.state === 'win' ? 10 : hype * 0.7, ch.scale, 1.3);

  // ---- cannon, loaded bubble, next bubble
  const ft = g.sinceFire, ease = (k: number) => k * k * (3 - 2 * k), sa = Math.sin(g.aim), ca = Math.cos(g.aim);
  const nx = LAYOUT.next, k = ease(Math.min(1, Math.max(0, g.sinceSlide / nx.slide))), sliding = g.sinceSlide < nx.slide;
  const mouth = g.seatAt(g.aim); // the ball's seat in the bore
  const launching = ft < LAUNCH_HOLD + 0.16;
  const rest = { x: nx.x, y: nx.y }; // 0.9e: it rests on the ground (no bob)
  const arc = (a: { x: number; y: number }, b: { x: number; y: number }, kk: number, lift: number) => ({ x: a.x + (b.x - a.x) * kk, y: a.y + (b.y - a.y) * kk - Math.sin(Math.PI * kk) * lift });
  const holding = !!g.shot && g.shot.hold > 0; // the shot is still travelling up inside the barrel: hidden behind the cannon, narrow
  const showLoaded = g.state === 'play' && !(g.shot && g.rainbowLoaded); // a free Frenzy shot leaves the cannon empty while it flies
  const SEAT = LAYOUT.seat, slideSrc = g.slide === 'fire' ? g.slideFrom : { x: rest.x, y: rest.y, s: nx.scale }, loadedPos = sliding ? arc(slideSrc, mouth, k, 60) : mouth, loadedS = sliding ? slideSrc.s + (SEAT.scale - slideSrc.s) * k : SEAT.scale * (1 + Math.sin(t * 2.4) * 0.04); // slow breathing pulse while waiting
  if (cannon) {
    const deg = (g.aim * 180) / Math.PI, A = cannon.angles;
    let lo = 0, hi = A.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (A[mid] <= deg) lo = mid; else hi = mid; }
    const f = Math.abs(A[lo] - deg) <= Math.abs(A[hi] - deg) ? lo : hi, kc = CANNON_MUZZLE_PX / cannon.muzzle;
    const cx0 = PIVOT.x - cannon.pivot.x * kc, cy0 = PIVOT.y - cannon.pivot.y * kc;
    const foot = cy0 + cannon.fh * kc;
    contactShadow(ctx, 'cannon', 0, cx0 + (shadowDefs.cannon?.foot[0] ?? cannon.fw / 2) * kc, foot, kc, kc); // grounded shadow under the wheels (their own bottom alpha)
    const tau = ft - LAUNCH_HOLD;
    if (!launching) cannonAt(ctx, f, cx0, cy0, kc); // idle: one plain draw, nothing else costs anything
    else { // launch: a bulge travels up the barrel, drawn as thin strips cut across the aim axis; the cart stays put
      const hw = 62, Lmax = g.muzzle * 1.15, N = BULGE_STRIPS, sh = Lmax / N, amp = 0.45 * g.recoilMul; // strips under 1 px tall: neighbouring strips differ by under 1 px at the barrel's edge, so the bulge outline is smooth
      const c = 1.1 * (ft / LAUNCH_HOLD) ** 2; // bump centre, 0 -> 1.1 of the way to the mouth, easing in
      const flare = tau >= 0 && tau < 2 / 24 ? 1 + 0.3 * g.recoilMul : 1; // the mouth flares for 2 frames as the ball leaves
      const rec = tau >= 0 ? 14 * Math.exp(-10 * tau) * Math.cos(24 * tau) : 0; // barrel kicks back along the aim, one overshoot, settles
      const toAim = () => { ctx.translate(PIVOT.x, PIVOT.y); ctx.rotate(g.aim); };
      // 0.9g perf: the barrel is drawn ONCE per frame into an aim-aligned offscreen canvas, then copied in bands (no per-strip save/clip: 240 clipped draws
      // per frame stalled the GPU for 50-110 ms on every shot). Neighbouring strips with the same width are merged into one copy.
      const OW = 2 * hw, OY = Lmax + 1, OH = Math.ceil(Lmax + 17);
      if (!bulgeCv) bulgeCv = document.createElement('canvas');
      if (bulgeCv.width !== OW || bulgeCv.height !== OH) { bulgeCv.width = OW; bulgeCv.height = OH; }
      const bg = bulgeCv.getContext('2d')!;
      bg.setTransform(1, 0, 0, 1, 0, 0); bg.clearRect(0, 0, OW, OH); bg.translate(hw, OY); bg.rotate(-g.aim);
      cannonAt(bg, f, cx0 - PIVOT.x, cy0 - PIVOT.y, kc);
      const scOf = (i: number) => {
        const s = ((i + 0.5) * sh) / g.muzzle, wgt = Math.min(1, Math.max(0, (s - 0.1) / 0.2)); // only the barrel bulges, not the cart end
        let sc = 1 + wgt * amp * Math.exp(-(((s - c) / 0.12) ** 2));
        if (flare > 1 && s > 0.85) sc = Math.max(sc, flare);
        return sc;
      };
      const strips = (lo: number, hi: number) => { // strips lo..hi of the barrel, cut across the aim axis, widened by the travelling bump
        ctx.save(); toAim(); ctx.translate(0, rec);
        let i = lo;
        while (i <= hi) {
          const sc = scOf(i); let j = i;
          while (j < hi && Math.abs(scOf(j + 1) - sc) < 0.003) j++;
          const y0 = -(j + 1) * sh - 0.5, y1 = -i * sh + 0.5 + (i === 0 ? 14 : 0), h = y1 - y0; // strips overlap by 1 px: no seams
          ctx.drawImage(bulgeCv!, 0, y0 + OY, OW, h, -hw * sc, y0, OW * sc, h);
          i = j + 1;
        }
        ctx.restore();
      };
      strips(0, N - 1); // the barrel (drawn first: the cart's own pixels go over their lower end)
      ctx.save(); toAim(); // the rest of the cannon (cart, wheels, the barrel's rear end) stays put
      ctx.beginPath(); ctx.rect(-2000, -2000, 4000, 4000); ctx.rect(-hw, -Lmax, 2 * hw, Lmax - 10); ctx.clip('evenodd');
      ctx.rotate(-g.aim); cannonAt(ctx, f, cx0 - PIVOT.x, cy0 - PIVOT.y, kc); ctx.restore();
      const pc = g.shot ? g.shot.cell : null, nm = pc && pc.color !== RAINBOW ? COLOR_NAMES[pc.color] : '', sp = nm ? popClips?.[nm] : undefined;
      if (inBore && g.shot) { // the shot, then the barrel's near lip over it with the very same strip transform: one draw order from the held ball through its first frames out (no behind / in front flip)
        if (g.shot.hold > 0) bubble(ctx, g.shot.cell, mouth.x, mouth.y, t, 0, SEAT.scale, SEAT.scale);
        else {
          const a2 = Math.atan2(g.shot.vy, g.shot.vx), u = Math.min(1, Math.max(0, tau / 0.1)), z = SEAT.scale + (1 - SEAT.scale) * Math.min(1, tau / 0.03);
          bubble(ctx, g.shot.cell, g.shot.x, g.shot.y, t, 0, (1.5 - 0.5 * u) * z, (0.65 + 0.35 * u) * z, a2);
        }
        if (cannon.mouth) {
          const m = cannon.mouth[cannonFrame(g.aim)], vx = (m[0] - cannon.pivot.x) * kc, vy = (m[1] - cannon.pivot.y) * kc, along = vx * Math.sin(g.aim) - vy * Math.cos(g.aim);
          const lo2 = Math.max(0, Math.floor((along - SEAT.below) / sh)), hi2 = Math.min(N - 1, Math.ceil((along + SEAT.above) / sh));
          if (hi2 >= lo2) strips(lo2, hi2);
        }
      }
      if (sp && tau >= 0 && tau < 0.16) { // 4 small frames of the ball's own splat at the mouth
        const f = Math.floor(tau / 0.04), d = (sp.size * (2 * R + 2)) / sp.ball * 0.55;
        ctx.drawImage(img[`clip_pop_${nm}`], f * sp.size, 0, sp.size, sp.size, mouth.x + sa * -rec - d / 2, mouth.y - ca * -rec - d / 2, d, d);
      }
    }
  }
  if (showLoaded) { // seated: cannon, then the ball, then the near lip of the rim over the ball's lower part (same source frame, same transform), so the ball reads as inside the tube
    handBall(ctx, g, g.current, loadedPos.x, loadedPos.y, t, 0, loadedS, loadedS, 0, g.aim - Math.PI / 2); // 0.9g: chameleon-aware
    if (cannon?.mouth && !launching && (!sliding || k >= 0.6)) {
      const f = cannonFrame(g.aim), kc = CANNON_MUZZLE_PX / cannon.muzzle, af = (cannon.angles[f] * Math.PI) / 180, m = cannon.mouth[f];
      const vx = (m[0] - cannon.pivot.x) * kc, vy = (m[1] - cannon.pivot.y) * kc; // mouth point relative to the pivot
      const along = vx * Math.sin(af) - vy * Math.cos(af), lat = vx * Math.cos(af) + vy * Math.sin(af);
      ctx.save(); ctx.translate(PIVOT.x, PIVOT.y); ctx.rotate(af);
      ctx.beginPath(); ctx.rect(lat - SEAT.half, -(along + SEAT.above), 2 * SEAT.half, SEAT.above + SEAT.below); ctx.clip(); // clip rectangle in the aim-rotated frame
      ctx.rotate(-af);
      cannonAt(ctx, f, -cannon.pivot.x * kc, -cannon.pivot.y * kc, kc);
      ctx.restore();
    }
  }
  if (g.state === 'play') idleGag.draw(ctx, gagImg, COLOR_NAMES[g.queue[0]?.color] ?? 'white'); // 0.9g idle gag: over the cannon (Pop points across its wheel), under the next ball
  if (g.state === 'play' && g.dball && !gagHides('ball')) { // next bubble (delivered by Fizz), board-bubble size: contact shadow on the pavement, then the ball sitting on it (squashed a little), wet until it is loaded
    const bl = g.dball, swapping = sliding && g.slide === 'swap' && bl.landed, sq = squashOf(bl.squash), RS = nx.squash;
    const nextPos = swapping ? arc(mouth, rest, k, 50) : bl.landed && bl.squash > 0.4 ? rest : { x: bl.x, y: bl.y };
    const nextS = swapping ? SEAT.scale + (nx.scale - SEAT.scale) * k : nx.scale * growOf(bl.t, bl.g0); // a swapped-out ball grows from the seat size back to full size on its way down
    const rk = swapping ? k : bl.landed ? 1 : 0; // how much of the resting squash applies (none in the air)
    const sxq = (swapping ? 1 : sq.sx) * (1 + (RS.sx - 1) * rk), syq = (swapping ? 1 : sq.sy) * (1 + (RS.sy - 1) * rk);
    const drop = (R + 1) * nextS * (1 - syq); // the squash keeps the bottom on the ground
    const px = nextPos.x, py = nextPos.y + drop;
    const groundY = nx.y + R, lift = Math.max(0, groundY - (nextPos.y + R * nextS)); // visible bottom of the ball vs the pavement
    ballContactShadow(ctx, px, groundY, nextS * sxq, Math.exp(-lift / 42), 1 - Math.min(0.4, lift / 150));
    handBall(ctx, g, g.queue[0], px, py, t, 1.7, nextS * sxq, nextS * syq, swapping ? 0 : bl.rot, -Math.PI / 2); // 0.9g: chameleon-aware
    { // wet gloss: a soft highlight, faint
      const rr = (R + 1) * nextS; ctx.save(); ctx.translate(px, py); ctx.scale(sxq, syq);
      const gr = ctx.createRadialGradient(-rr * 0.32, -rr * 0.4, 1, -rr * 0.32, -rr * 0.4, rr * 0.55); gr.addColorStop(0, 'rgba(255,255,255,0.3)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, rr * 0.95, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
  }
  drawDeliveryFx(ctx, g);
  if (g.state === 'play' && g.frenzy > 0) text(ctx, `FRENZY ${g.frenzy}`, LAYOUT.frenzyCount.x, LAYOUT.frenzyCount.y, LAYOUT.frenzyCount.size * (1 + Math.sin(t * 9) * 0.05), '#ffe14a');
  else if (g.state === 'play' && g.wild > 0) text(ctx, `WILD ${g.wild}`, LAYOUT.frenzyCount.x, LAYOUT.frenzyCount.y, LAYOUT.frenzyCount.size * (1 + Math.sin(t * 9) * 0.05), '#ff9ad5');


  // flung items, power zooms
  for (const e of g.escapees) if (e.t >= 0) { // flung small items: 45% size, spinning, fading as they fall
    const im = img[`item_${JUNK[e.item]}`], s = ((70 + Math.min(1, e.t * 3) * 40) * (e.scale ?? 1)) / Math.max(im.width, im.height);
    sprite(ctx, `item_${JUNK[e.item]}`, e.x, e.y, im.width * s, im.height * s, e.rot, e.scale ? Math.max(0, 1 - Math.max(0, e.t - 0.5) / 1.2) : 1);
  }
  drawPowerShows(ctx, g, t); // 0.9g: power-up shows (icon burst, target marks, word + caption) and lasting FREEZE / WILD states (powerfx.ts)


  // ---- HUD: the signs, dial and tape are in the picture; only the numbers, the needle and the small texts are drawn here, on measured spots (layout.ts)
  const HL = LAYOUT.hud;
  const digit = (ch: string, x: number, y: number, size: number, tilt: number, fill: string, shadow: string, alpha = 1) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(tilt); ctx.globalAlpha *= alpha; text(ctx, ch, 0, 0, size, fill, shadow); ctx.restore(); // each digit centred in its own dark box, slanted with the sign
  };
  const scoreStr = Math.min(g.score, 999999).toString().padStart(6, '0'), lead = scoreStr.length - String(Math.min(g.score, 999999)).length;
  [...scoreStr].forEach((ch, i) => digit(ch, HL.score.xs[i], HL.score.ys[i], HL.score.size, HL.score.tilt, '#ffffff', '#000000', i < lead && g.score < 999999 ? 0.4 : 1));
  digit(String(g.stage + 1).padStart(2, '0'), HL.level.x, HL.level.y, HL.level.size, HL.level.tilt, '#4a433c', '#b9b09a');
  { // red clay needle on the dial's hub: charge 0..1 sweeps the coloured arc (yellow end to red end); Frenzy pegs it at red with a wobble
    const d = HL.gauge, dt = Math.min(0.1, Math.max(0, g.time - needleAt)); needleAt = g.time;
    const target = g.frenzy > 0 ? 1 : g.gauge;
    needleVal += (target - needleVal) * Math.min(1, dt * 9);
    const wob = g.frenzy > 0 ? Math.sin(g.time * 38) * 0.018 + Math.sin(g.time * 23) * 0.012 : 0;
    const ang = ((d.arcDeg[0] + Math.min(1, Math.max(0, needleVal)) * (d.arcDeg[1] - d.arcDeg[0])) * Math.PI) / 180 + wob;
    const nim = img.hud_needle, ns = d.reach / (nim.width - needleHub[0]);
    ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(ang); ctx.scale(ns, ns);
    ctx.drawImage(nim, -needleHub[0], -needleHub[1]); ctx.restore();
    const pk = g.multUp < 0.3 ? 1 + 0.4 * (1 - g.multUp / 0.3) ** 2 : 1; // xN punches in at 1.4x and settles over 0.3 s each time the multiplier rises
    text(ctx, `x${g.mult}`, d.multX, d.multY, d.multSize * pk, g.mult >= 4 ? '#e0452c' : '#4a433c', '#b9b09a'); // large, on the clear lower half of the dial (drawn after every patch, so the flood never covers it)
  }
  // SHOTS sign. 0.9g timer mode: shots fired this stage (counts up, 99 max; the row clock is DROP IN). Shots mode: shots until the next row drops in (counts down N..1).
  const timer = g.mode === 'timer';
  const sd = timer ? String(Math.min(99, g.shotsFired)).padStart(2, '0') : g.reserve > 0 ? String(g.shotsToPush).padStart(2, '0') : '--', hot = !timer && g.reserve > 0 && g.shotsToPush <= 2;
  const bz = g.sinceFreeze < 0.7 ? 1 + 0.5 * Math.exp(-g.sinceFreeze * 6) * Math.cos(g.sinceFreeze * 20) : 1; // FREEZE: the counter jumps up with a bounce
  [...sd].forEach((ch, i) => digit(ch, HL.shots.xs[i], HL.shots.ys[i], HL.shots.size * (timer ? 1 : bz), HL.shots.tilt, !timer && g.sinceFreeze < 0.9 ? '#9fe8ff' : hot ? '#ff6a4d' : '#ffffff', '#000000'));
  // 0.9f: SOUND ON/OFF and the miss pips are gone from the scene (sound lives in the pause menu's settings); ROWS is the tag in drawSigns
  if (timer) drawDropIn(ctx, g, t);
  else if (g.state === 'play' && g.reserve > 0 && g.shotsToPush <= 2) text(ctx, `DROP IN ${g.shotsToPush}`, LAYOUT.dropIn.x, LAYOUT.dropIn.y, LAYOUT.dropIn.size * (g.shotsToPush === 1 ? 1 + Math.sin(t * 14) * 0.06 : 1), g.shotsToPush === 1 ? '#ff6a4d' : '#ffe14a');
  if (g.state === 'play' && g.newColor >= 0 && g.sinceNewColor < 2.2) { // 0.9g NEW COLOUR!: a big ball of the new colour drops in under the words, bounces twice and shrinks away
    const u = g.sinceNewColor, fall = Math.min(1, u / 0.35), yb = LAYOUT.newColour.y + 115 - (1 - fall * fall) * 260 - Math.abs(Math.sin(Math.max(0, u - 0.35) * 7)) * 50 * Math.exp(-Math.max(0, u - 0.35) * 2.5);
    const sc = (u > 1.8 ? 1 - (u - 1.8) / 0.4 : 1) * 1.6, sq = u > 0.33 && u < 0.45 ? 1 - Math.sin(((u - 0.33) / 0.12) * Math.PI) * 0.2 : 1;
    bubble(ctx, mkBall(g.newColor), LAYOUT.frenzyBanner.x, yb, t, 0, sc / sq, sc * sq);
  }

  // floating score text
  for (const f of g.texts) {
    if (f.t < 0) continue; // waiting for its power or pop
    const k = f.t / f.life;
    let size = f.size, y = f.y, alpha = 1;
    if (f.punch) { const pk = Math.min(1, f.t / 0.18); size *= 1.6 - 0.6 * (1 - (1 - pk) ** 3); alpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3; } // punches in from 1.6x down to 1.0x
    else { size *= 1 + 0.2 * Math.sin(Math.min(1, f.t * 6) * Math.PI); y -= k * 70; alpha = 1 - k * k; }
    ctx.globalAlpha = Math.max(0, alpha);
    text(ctx, f.str, f.x, y, size, f.color);
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // 0.9f: pause / stage clear / lose panels, the title and the tutorial are drawn by src/ui/menu.ts over this frame

}
