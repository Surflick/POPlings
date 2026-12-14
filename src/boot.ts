// Loading screen and download retries for the online build: a dropped request is retried, and the player sees progress instead of a black screen.
const real = window.fetch.bind(window);
let started = 0, finished = 0, shown = 0;

window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  started++;
  try {
    for (let i = 0; ; i++) {
      try {
        const r = await real(input, init);
        if (r.status >= 500 || r.status === 429) throw new Error(`HTTP ${r.status}`);
        const body = await r.blob(); // the whole file, so a connection cut half way is retried too
        return new Response(r.status === 204 || r.status === 304 ? null : body, { status: r.status, statusText: r.statusText, headers: r.headers });
      } catch (e) {
        if (i >= 4) throw e;
        await new Promise((done) => setTimeout(done, 400 * 2 ** i));
      }
    }
  } finally { finished++; }
};

/** Draws "LOADING n%" until the returned function is called. */
export function loadingScreen(ctx: CanvasRenderingContext2D, w: number, h: number): () => void {
  let on = true;
  const tick = () => {
    if (!on) return;
    shown = Math.max(shown, started ? Math.floor((100 * finished) / started) : 0); // never goes backwards as more files are queued
    ctx.fillStyle = '#0d0a12'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f3e3c3'; ctx.textAlign = 'center'; ctx.font = 'bold 72px sans-serif'; ctx.fillText('POPLINGS', w / 2, h / 2 - 40);
    ctx.font = '36px sans-serif'; ctx.fillText(`Warming up the clay… ${shown}%`, w / 2, h / 2 + 40);
    requestAnimationFrame(tick);
  };
  tick();
  return () => { on = false; };
}
