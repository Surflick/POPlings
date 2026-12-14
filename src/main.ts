import { loadingScreen } from './boot'; // first: it adds download retries to fetch
import { Game, W, H } from './game';
import { draw, loadAssets, gagTick } from './render';
import { audio } from './audio';
import { BUILDUPS } from './delivery';
import { Menu, loadUi } from './ui/menu';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const game = new Game();
const menu = new Menu(game); // 0.9f: title, level picker, pause / settings, stage clear / fail, tutorial (src/ui/menu.ts); starts on the title screen
(window as any).__game = game; // for debugging in the console
(window as any).__menu = menu;
(window as any).__audio = audio;
(window as any).__draw = () => { draw(ctx, game); menu.draw(ctx); }; // lets a test script step the clock and redraw by hand
(window as any).__gagTick = (dt: number) => gagTick(dt, game, menu.modal || !!menu.tut); // 0.9g idle gag, for test scripts that step the clock by hand

function fit() { // letterbox the 1920×1080 stage into the window
  const s = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = `${W * s}px`; canvas.style.height = `${H * s}px`;
}
addEventListener('resize', fit); fit();

const toStage = (e: MouseEvent) => { const r = canvas.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }; };
audio.load(); // optional: public/audio/manifest.json; the game runs silent without it
let titled = false;
const unlock = () => { // the browser only lets audio start after a click or key press
  audio.unlock().then(() => { if (!titled && audio.ready) { titled = true; audio.play('sting_title', { pitchJitter: 0 }); } });
};
addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);

// Controls: mouse aims, left click fires, right click (or S) swaps; Space fires; arrows aim (Shift = fine); Esc or P pauses; R restarts the stage; M mutes.
canvas.addEventListener('mousemove', (e) => { const p = toStage(e); canvas.style.cursor = menu.modal ? 'pointer' : 'crosshair'; if (!menu.move(p.x, p.y)) game.aimAt(p.x, p.y); });
canvas.addEventListener('mousedown', (e) => {
  const p = toStage(e);
  if (menu.down(p.x, p.y, e.button)) return;
  if (game.state !== 'play') return;
  if (e.button === 2) { game.swap(); menu.tutorialDid('swap'); return; }
  if (e.button !== 0) return;
  game.aimAt(p.x, p.y); const was = game.sinceFire; game.fire(); if (game.sinceFire < was) menu.tutorialDid('fire');
});
addEventListener('mouseup', () => menu.up());
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const held = new Set<string>();
addEventListener('keydown', (e) => {
  held.add(e.code);
  if (e.code === 'Space') e.preventDefault();
  if (menu.key(e.code)) return;
  if (game.state !== 'play') return;
  if (e.code === 'Space') { const was = game.sinceFire; game.fire(); if (game.sinceFire < was) menu.tutorialDid('fire'); }
  if (e.code === 'KeyS') { game.swap(); menu.tutorialDid('swap'); }
  if (e.code === 'KeyM') { menu.settings.mute = !menu.settings.mute; audio.setMuted(menu.settings.mute); audio.play('ui_click', { pitchJitter: 0 }); }
  if (e.code === 'KeyR') menu.startStage(game.stage);
});
addEventListener('keyup', (e) => held.delete(e.code));

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(1 / 30, (now - last) / 1000); last = now;
  const turn = (held.has('ArrowRight') ? 1 : 0) - (held.has('ArrowLeft') ? 1 : 0);
  if (turn && game.state === 'play' && !menu.modal) game.setAim(game.aim + turn * dt * (held.has('ShiftLeft') || held.has('ShiftRight') ? 0.35 : 1.5));
  game.hold = !!menu.tut; // 0.9g: the row clock waits while the tutorial talks
  game.update(dt); menu.update(dt);
  gagTick(dt, game, menu.modal || !!menu.tut); // 0.9g idle gag (the runaway ball): after 25 s without input
  for (const f of game.sfx.splice(0)) { // sound requests from the game -> audio.ts
    if (f.name === 'danger_on') audio.loop('danger_loop', 0.7);
    else if (f.name === 'danger_off') audio.stop('danger_loop');
    else if (f.name === 'stop_buildup') BUILDUPS.forEach((n) => audio.cut(n));
    else audio.play(f.name, { delay: f.delay, offset: f.offset, volume: f.volume, rate: f.rate, pan: audio.panOf(f.x), group: f.group, pitchJitter: f.name === 'combo_up' ? 0 : undefined });
  }
  if (game.state !== 'play' && game.state !== 'paused') BUILDUPS.forEach((n) => audio.cut(n)); // stage over / menu
  audio.setState({ danger: game.danger && game.state === 'play', frenzy: game.frenzy > 0, state: game.state }, dt);
  draw(ctx, game); menu.draw(ctx);
  requestAnimationFrame(frame);
}
const loaded = loadingScreen(ctx, W, H);
Promise.all([loadAssets(game), loadUi()]).then(() => { loaded(); requestAnimationFrame(frame); }).catch((err) => { loaded(); ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = '32px sans-serif'; ctx.fillText(String(err), 40, 80); });
