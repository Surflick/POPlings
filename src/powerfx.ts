// Build 0.9g: clear (power-up) bubbles and the power-up show. Drawing only; sprites moved, scaled, rotated, tinted, clipped and faded, plus clay glyph text.
// Art: tools/powerkit.py (Higgsfield stills: film.png, membrane.png, icons.png) -> assets/bubble_film.webp, bubble_mask/gloss/rim.png, item_<icon>.png, power_frost.png.
import { R, BOARD, ITEMS, COLOR_NAMES, type Game, type ZoomFx } from './game';
import { getImg, tintedImg, ballTint, text, textWidth, loadPic, softShadow, type Pic } from './render';
import { LAYOUT } from './layout';
import { RAINBOW, POWER_TEXT, type Cell, type Power } from './logic';

let film: Pic | null = null;
/** The film texture is loaded here (the other layers are in render.ts's sprite list). Never fails: without it the bubble just has no swirl. */
export function loadPowerFx(): Promise<void> {
  return loadPic('assets/bubble_film.webp').then((im) => { film = im; }, () => {}); // 0.9g perf: decoded once, stays decoded
}

// ---- the clear bubble ------------------------------------------------------------------------------------------------------------
// Layers, back to front: the icon floating and bobbing inside -> the soap film (two copies of the swirl texture turning in opposite directions and drifting,
// masked to a fresnel ring on a small offscreen canvas, screen-blended) -> the rim (the photographed bubble's rim as a white ring, tinted to the bubble's colour)
// -> the photographed gloss (window highlight top-left, never rotates). The whole bubble wobbles slowly (squash on two axes) and every few seconds pulses and glints.
const FS = 112; // offscreen film size (device px; the bubble is ~84 px on the board)
let fc: HTMLCanvasElement | null = null, fg: CanvasRenderingContext2D | null = null;
/** 0..1 pulse that comes round every PULSE s per bubble (phase-shifted), sharp rise, slow fall. */
const PULSE = 2.8;
const pulseOf = (time: number, phase: number) => { const u = (((time + phase * 0.37) % PULSE) + PULSE) % PULSE; return u < 0.18 ? u / 0.18 : Math.max(0, 1 - (u - 0.18) / 0.55); };

function drawFilm(ctx: CanvasRenderingContext2D, r: number, time: number, phase: number, alpha: number, solid = false, tint = '') {
  if (!film) return;
  if (!fc) { fc = document.createElement('canvas'); fc.width = fc.height = FS; fg = fc.getContext('2d')!; }
  const g = fg!, mask = getImg(solid ? 'ball_white' : 'bubble_mask'), src = 300; // source square (of 512) sampled per layer
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, FS, FS);
  const layer = (ang: number, ox: number, oy: number, a: number) => {
    g.save(); g.globalAlpha = a; g.translate(FS / 2, FS / 2); g.rotate(ang);
    const sx = Math.max(0, Math.min(512 - src, 106 + ox)), sy = Math.max(0, Math.min(512 - src, 106 + oy)), k = FS * 1.45;
    g.drawImage(film!, sx, sy, src, src, -k / 2, -k / 2, k, k); g.restore();
  };
  layer(time * 0.55 + phase, Math.sin(time * 0.31 + phase) * 90, Math.cos(time * 0.23 + phase * 1.3) * 90, 1); // turns one way and drifts
  g.globalCompositeOperation = 'screen';
  layer(-time * 0.8 - phase * 1.7, Math.cos(time * 0.27 + phase * 2) * 100, Math.sin(time * 0.19 + phase) * 100, 0.7); // the other way, faster: the bands flow over each other
  if (tint) { g.globalCompositeOperation = 'color'; g.globalAlpha = 0.84; g.fillStyle = tint; g.fillRect(0, 0, FS, FS); g.globalAlpha = 1; } // the bubble's colour takes over the film's hue (the bands' light and dark stay: a little iridescence left)
  if (mask) { g.globalCompositeOperation = 'destination-in'; g.drawImage(mask, 0, 0, FS, FS); } // fresnel: faint over the icon, strong at the edge
  ctx.save(); ctx.globalAlpha *= alpha; ctx.globalCompositeOperation = 'screen'; ctx.drawImage(fc, -r, -r, 2 * r, 2 * r); ctx.restore();
}

/** 0.9g: a RAINBOW ball (WILD and Frenzy shots): the same swirling film, solid across the whole ball, under the clear shell, so it reads as a rainbow ball and not an empty bubble. */
export function drawRainbowBall(ctx: CanvasRenderingContext2D, d: number, time: number, phase: number) {
  ctx.save(); ctx.scale(1 + Math.sin(time * 3.1 + phase) * 0.02, 1 - Math.sin(time * 3.1 + phase) * 0.02);
  drawFilm(ctx, d / 2 * 0.97, time * 1.6, phase, 1, true);
  const sh = getImg('shell_rainbow'); if (sh) ctx.drawImage(sh, -d / 2, -d / 2, d, d);
  const spec = getImg('bubble_spec'); if (spec) { ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(spec, -d / 2, -d / 2, d, d); }
  ctx.restore();
}

/** The paint can's paint, tinted to the bubble's colour (item_paint_goo.png = the paint alone, shaded white; drawn over the icon). */
function paintGoo(ctx: CanvasRenderingContext2D, item: number, color: number, x: number, y: number, w: number, h: number) {
  if (ITEMS[item] !== 'paint' || color === RAINBOW || !getImg('item_paint_goo')) return;
  ctx.drawImage(tintedImg('item_paint_goo', ballTint(color)), x, y, w, h);
}

/** One clear bubble, drawn centred at the current origin (render.ts bubble() has already translated / scaled / rotated). `d` = bubble diameter. */
export function drawClearBubble(ctx: CanvasRenderingContext2D, cell: Cell, d: number, time: number, phase: number) {
  const r = d / 2, pk = pulseOf(time, phase);
  const wob = Math.sin(time * 2.6 + phase * 1.3) * 0.035, wob2 = Math.sin(time * 1.7 + phase * 0.7) * 0.02, sw = 1 + pk * 0.06;
  ctx.save(); ctx.scale((1 + wob + wob2) * sw, (1 - wob + wob2 * 0.5) * sw); // slow soap wobble + the attention pulse
  // the icon, floating inside
  const it = getImg(`item_${ITEMS[cell.item]}`);
  if (it) {
    const s = (d * 0.64) / Math.max(it.width, it.height);
    ctx.save(); ctx.translate(Math.sin(time * 1.3 + phase * 2.1) * 3, Math.sin(time * 1.9 + phase) * 3.5); ctx.rotate(Math.sin(time * 1.1 + phase * 1.7) * 0.22);
    ctx.drawImage(it, (-it.width * s) / 2, (-it.height * s) / 2, it.width * s, it.height * s);
    paintGoo(ctx, cell.item, cell.color, (-it.width * s) / 2, (-it.height * s) / 2, it.width * s, it.height * s); ctx.restore();
  }
  const col = ballTint(cell.color), wash = getImg('bubble_mask');
  if (wash) { ctx.save(); ctx.globalAlpha *= 0.5; ctx.drawImage(tintedImg('bubble_mask', col), -r, -r, d, d); ctx.restore(); } // inner shading in the bubble's colour: strong at the edge, faint over the icon
  drawFilm(ctx, r * 0.99, time, phase, 0.95, false, col);
  const rim = getImg('bubble_rim'), gloss = getImg('bubble_gloss');
  if (rim) { const tint = tintedImg('bubble_rim', col); ctx.drawImage(tint, -r, -r, d, d); ctx.drawImage(tint, -r * 0.985, -r * 0.985, d * 0.985, d * 0.985); if (pk > 0.05) { ctx.save(); ctx.globalAlpha *= pk * 0.35; ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(tint, -r, -r, d, d); ctx.restore(); } }
  ctx.restore();
  if (gloss) { // the highlight stays put (no wobble rotation), only follows the size
    const gs = d * (1 + wob2) * sw;
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.drawImage(gloss, -gs / 2, -gs / 2, gs, gs);
    const spec = getImg('bubble_spec'), a0 = ctx.globalAlpha; ctx.globalCompositeOperation = 'lighter';
    if (spec) { ctx.globalAlpha *= 0.9 + pk * 0.1; ctx.drawImage(spec, -gs / 2, -gs / 2, gs, gs); ctx.drawImage(spec, -gs / 2, -gs / 2, gs, gs); } // the window highlight, top-left, like the balls' light
    if (pk > 0.05) { ctx.globalAlpha = a0 * pk; ctx.drawImage(gloss, -gs / 2, -gs / 2, gs, gs); } // glint
    ctx.restore();
  }
}

// ---- the power show --------------------------------------------------------------------------------------------------------------
const WORD_COLOR: Record<Power, string> = { boom: '#ff7a3c', paint: '#ff5fb0', zap: '#ffe14a', freeze: '#9fe8ff', wild: '#ffe14a' };
const FLASH: Record<Power, string> = { boom: '#ff8a3c', paint: '#ffffff', zap: '#bff4ff', freeze: '#bff4ff', wild: '#ffffff' };
/** The one-line caption under the word: what the power does. */
export function powerCaption(power: Power, color: number, hits: number): string {
  switch (power) {
    case 'boom': return 'BLASTS THE NEIGHBOURS';
    case 'paint': return color === RAINBOW || !COLOR_NAMES[color] ? 'POPS A WHOLE COLOUR' : `EVERY ${COLOR_NAMES[color].toUpperCase()} ONE POPS`;
    case 'zap': return hits ? 'THE WHOLE ROW IS GONE' : 'THE ROW WAS EMPTY. SAD.';
    case 'freeze': return 'NEW ROWS ON ICE';
    case 'wild': return 'NEXT 3 BALLS MATCH ANYTHING';
  }
}
const ease3 = (k: number) => 1 - (1 - k) ** 3;
/** Clay text no wider than the chalkboard. */
const fit = (str: string, size: number, max = BOARD.w - 40) => Math.min(size, (size * max) / Math.max(1, textWidth(str, size)));
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** Where the show happens: the word sits in the clear part of the board just under the stack (so the hits on the stack stay visible), never below the danger line;
 *  the icon hangs above-left of the word. Fixed per show (cached on the ZoomFx) so it does not jump as bubbles pop. */
function showSpot(g: Game, z: ZoomFx) {
  const zz = z as ZoomFx & { _s?: { x: number; y: number } };
  if (!zz._s) {
    let low = z.y; for (const h of z.hits) low = Math.max(low, h.y);
    g.grid.each((r, c) => { low = Math.max(low, g.cellXY(r, c).y); });
    zz._s = { x: BOARD.x + BOARD.w / 2, y: Math.max(BOARD.y + 300, Math.min(LAYOUT.dangerY - 150, low + R + 95)) };
  }
  return zz._s;
}

function icon(ctx: CanvasRenderingContext2D, item: number, x: number, y: number, size: number, rot: number, alpha = 1, shadow = true, color = -1) {
  const im = getImg(`item_${ITEMS[item]}`); if (!im) return;
  const s = size / Math.max(im.width, im.height), w = im.width * s, h = im.height * s;
  ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, y); ctx.rotate(rot);
  if (shadow) { ctx.save(); ctx.globalAlpha *= 0.5; softShadow(ctx, `item${item}`, -w / 2 + size * 0.05, -h / 2 + size * 0.08, w, h, 6.4, (g, bw, bh) => g.drawImage(im, 0, 0, bw, bh), (im.width / Math.max(im.width, im.height)) * 160, (im.height / Math.max(im.width, im.height)) * 160); ctx.restore(); } // lifted off the board: a soft drop shadow (blur 0.04 x size: baked at 160 px, scaled; 0.9g perf)
  ctx.drawImage(im, -w / 2, -h / 2, w, h); if (color >= 0) paintGoo(ctx, item, color, -w / 2, -h / 2, w, h); ctx.restore();
}
/** A board ball lit up: its own sprite, tinted, added on top ('lighter') and a little bigger. */
function flash(ctx: CanvasRenderingContext2D, color: number, x: number, y: number, k: number, tint: string) {
  const key = color === RAINBOW ? 'shell_rainbow' : `ball_${COLOR_NAMES[color]}`; if (!getImg(key)) return;
  const d = (2 * R + 2) * (1 + 0.22 * k);
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha *= 0.85 * k; ctx.drawImage(tintedImg(key, tint), x - d / 2, y - d / 2, d, d); ctx.restore();
}

/** Everything the power-ups draw over the board: the shows (icon burst, marks on the targets, word + caption), and the lasting states (FREEZE frost, WILD rainbow). */
export function drawPowerShows(ctx: CanvasRenderingContext2D, g: Game, time: number) {
  drawLasting(ctx, g, time);
  for (const z of g.zooms) if (z.t >= 0) drawMarks(ctx, z, time);
  for (const z of g.zooms) if (z.t >= 0) drawShow(ctx, g, z, time);
}

/** The targets, hit in sequence: each lights up just before its pop starts (the pops themselves are the goo code's). ZAP: the bolt runs along the row. */
function drawMarks(ctx: CanvasRenderingContext2D, z: ZoomFx, time: number) {
  const ts = z.t - z.zoom; if (ts < -0.15) return;
  for (const h of z.hits) {
    const u = ts - h.d; // seconds since this target's pop
    if (u < -0.14 || u > 0.08) continue;
    const k = u < 0 ? 1 + u / 0.14 : 1 - u / 0.08;
    flash(ctx, h.color, h.x, h.y, clamp01(k), z.power === 'paint' ? ballTint(h.color) : FLASH[z.power]);
  }
  if (z.power === 'zap' && z.hits.length && ts >= -0.1) { // the bolt runs along the row, one ball per step, flickering
    const last = z.hits[z.hits.length - 1], span = last.d;
    if (ts < span + 0.12) {
      let i = 0; while (i < z.hits.length - 1 && z.hits[i + 1].d <= ts) i++;
      const a = z.hits[i], b = z.hits[Math.min(i + 1, z.hits.length - 1)], f = b.d > a.d ? clamp01((ts - a.d) / (b.d - a.d)) : 0;
      const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f - 10, fl = 0.85 + 0.15 * Math.sin(time * 60);
      icon(ctx, z.item, x, y, 118 * fl, Math.sin(time * 40) * 0.25, ts > span ? 1 - (ts - span) / 0.12 : 1);
    }
  }
}

function drawShow(ctx: CanvasRenderingContext2D, g: Game, z: ZoomFx, time: number) {
  const S = showSpot(g, z), inB = 2 * R * 0.64, big = z.quick ? 170 : 210, ts = z.t - z.zoom, end = z.life;
  const out = Math.max(0, z.t - (end - 0.22)) / 0.22; // the last 0.22 s of the show: the icon and word leave
  // the icon: bursts out of its bubble toward the viewer (overshoots), hangs over the board doing its thing, then leaves
  if (z.t < end) {
    const k = clamp01(z.t / z.zoom), e = ease3(k), over = k < 1 ? Math.sin(Math.PI * k) * 0.25 : 0;
    const IX = S.x - 250, IY = S.y - 70; let x = z.x + (IX - z.x) * e, y = z.y + (IY - z.y) * e - Math.sin(Math.PI * e) * 50, size = inB + (big - inB) * e + big * over, rot = (1 - e) * 0.6 * Math.sin(z.t * 20);
    if (ts >= 0) { // its act while the effect runs
      const a = ts * 1;
      if (z.power === 'boom') { size *= 1 + 0.08 * Math.sin(a * 50) * Math.exp(-a * 4) + Math.min(0.25, a * 0.6); rot = Math.sin(a * 70) * 0.08; }
      else if (z.power === 'zap') { x += Math.sin(a * 90) * 5; rot = Math.sin(a * 55) * 0.12; }
      else if (z.power === 'paint') rot = -0.35 * clamp01(a * 5) + Math.sin(a * 9) * 0.05; // tips over to pour
      else if (z.power === 'freeze') { x += Math.sin(a * 80) * 4; rot = Math.sin(a * 70) * 0.05; } // shivering
      else rot = Math.sin(a * 6) * 0.15;
    }
    let alpha = 1;
    if (out > 0) {
      if (z.power === 'freeze' || z.power === 'wild') { // flies off to where the power lives: the row countdown / the cannon
        const tgt = z.power === 'freeze' ? { x: LAYOUT.dropIn.x, y: LAYOUT.dropIn.y } : g.seatAt();
        const f = ease3(out); x += (tgt.x - x) * f; y += (tgt.y - y) * f; size *= 1 - 0.7 * f;
      } else { size *= 1 + out * 0.4; alpha = 1 - out; }
    }
    icon(ctx, z.item, x, y, size, rot, alpha, true, z.color);
  }
  // the word (from when the effect fires) and its caption; the caption stays longer the first time a save file sees this power
  if (ts >= 0) {
    const pk = clamp01(ts / 0.16), wordA = z.t < end ? 1 - out : 0, ws = (z.quick ? 108 : 132) * (1.6 - 0.6 * ease3(pk));
    if (wordA > 0) { ctx.save(); ctx.globalAlpha *= wordA; ctx.translate(S.x + 40, S.y); ctx.rotate(-0.04 + Math.sin(ts * 30) * 0.02 * (1 - pk)); text(ctx, POWER_TEXT[z.power], 0, 0, Math.min(ws, fit(POWER_TEXT[z.power], ws, BOARD.w + 120)), z.power === 'paint' ? ballTint(z.color) : WORD_COLOR[z.power], '#1a1016', 'center', 0.07); ctx.restore(); }
    const ca = clamp01((ts - 0.06) / 0.12) * (z.t < z.hold - 0.25 ? 1 : clamp01((z.hold - z.t) / 0.25));
    if (ca > 0) {
      const cap = powerCaption(z.power, z.color, z.hits.length), cs = fit(cap, z.first ? 50 : 42);
      ctx.save(); ctx.globalAlpha *= ca; text(ctx, cap, S.x, S.y + (z.quick ? 86 : 100), cs, '#f4ead2', '#120a0e', 'center', 0.09);
      if (z.first && z.t > end) { // after the show, the first time a save sees this power: its name stays as a header with the caption
        text(ctx, 'NEW POWER-UP', S.x, S.y - 62, 34, '#f4ead2', '#120a0e', 'center', 0.09);
        text(ctx, POWER_TEXT[z.power], S.x, S.y + 4, 84, z.power === 'paint' ? ballTint(z.color) : WORD_COLOR[z.power], '#1a1016', 'center', 0.07);
      }
      ctx.restore();
    }
  }
}

/** Lasting powers: FREEZE frosts the row countdown on the top beam (reads Game.freezeT when the row timer exists; falls back to the old shot bump); WILD puts the rainbow over the loaded ball. */
function drawLasting(ctx: CanvasRenderingContext2D, g: Game, time: number) {
  if (g.state !== 'play' && g.state !== 'paused') return;
  const fz = (g as any).freezeT;
  const frozen = typeof fz === 'number' ? fz > 0 : g.sinceFreeze < 2.5;
  const showing = g.zooms.some((z) => z.power === 'freeze' && z.t < z.life - 0.05); // the ice cube is still flying in
  const frost = getImg('power_frost');
  if (frozen && !showing && frost) {
    const left = typeof fz === 'number' ? fz : 2.5 - g.sinceFreeze, fade = clamp01(left / 0.4), land = clamp01(g.sinceFreeze / 0.18);
    const w = 330, h = (frost.height / frost.width) * w, x = LAYOUT.dropIn.x, y = LAYOUT.dropIn.y - 4;
    ctx.save(); ctx.globalAlpha *= 0.92 * fade * land; ctx.translate(x, y); ctx.scale(1 + (1 - land) * 0.3, 1 + (1 - land) * 0.3);
    ctx.save(); ctx.globalAlpha *= 0.45; softShadow(ctx, 'frost', -w / 2 + 4, -h / 2 + 10, w, h, 6, (g, bw, bh) => g.drawImage(frost, 0, 0, bw, bh)); ctx.restore(); // 0.9g perf: blurred once
    ctx.drawImage(frost, -w / 2, -h / 2, w, h); ctx.restore();
    icon(ctx, ITEMS.indexOf('ice'), x - w / 2 + 4, y - 8 + Math.sin(time * 3) * 2, 86 * (0.98 + 0.02 * Math.sin(time * 40)), Math.sin(time * 37) * 0.05, fade * land); // the cube sits on its slab, shivering
  }
  if (g.wild > 0 && !g.shot && g.frenzy === 0 && !g.zooms.some((z) => z.power === 'wild' && z.t < z.life)) { // WILD: the grinning rainbow hovers over the loaded ball
    const b = Math.sin(time * 3.2) * 5; // beside the WILD n count over the cannon
    icon(ctx, ITEMS.indexOf('rainbow'), LAYOUT.frenzyCount.x - 175, LAYOUT.frenzyCount.y - 6 + b, 104, Math.sin(time * 2.1) * 0.08);
  }
}
