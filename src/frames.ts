// Build 0.9g (performance): the animation frames (Pop / Fizz clips, Fizz's deliveries, the cannon scrub, the scene patches), streamed from small chunk atlases.
// Before: every clip / patch was one 3000-5200 px webp loaded as an <img> (20-80 MB decoded each, ~1.5 GB in all). Chrome could not keep that decoded, so each
// clip start re-decoded a whole atlas on the main thread inside the frame (110-180 ms hitches at every delivery, reaction and patch start).
// Now (tools/pack.py -> assets/pack/pack.json + pack/<atlas>_<n>.webp): frames trimmed to their alpha box, shared when identical, resampled to their largest draw
// size, packed in ~3 MB (decoded) chunk atlases. All chunk files are fetched at load and kept as compressed blobs; chunks are decoded with createImageBitmap
// (off the main thread) into ImageBitmaps, which stay decoded until this module closes them, and drawn once (1 px, under the plate) to upload them before use.
//  - kept decoded always: chunk 0 of every atlas (its first FIRST frames, so any clip can start at once) and every chunk of the PINNED atlases (always on screen);
//  - the rest are decoded when their atlas is drawn (from the chunk drawn to the end, so the decode runs ahead of the playhead) or asked for (`want`), and
//    closed again, least recently used first, when the unpinned total goes over BUDGET and they have not been used for KEEP_MS.
// If a chunk is not decoded yet when its frame is due, the nearest earlier decoded frame of the same atlas is drawn (a held frame, never a stall); `stats.miss` counts that.
type Rec = number[]; // [chunk, ax, ay, aw, ah, ox, oy, ow, oh]: rect in the chunk atlas; the same pixels in the source frame cell (source px)
interface PackEntry { s: number; chunks: string[]; f: Rec[] }
interface Chunk { file: string; blob: Blob | null; bmp: ImageBitmap | null; pending: boolean; used: number; pinned: boolean; bytes: number }
interface Atlas { f: Rec[]; chunks: Chunk[]; pinned: boolean }

const BASE = 'assets/pack/';
const BUDGET = 220e6; // decoded bytes of unpinned chunks kept around for re-use
const KEEP_MS = 2500; // never close a chunk used this recently
/** Atlases with every chunk kept decoded: always on screen (the idles loop all the time, the cannon is scrubbed by the aim, the ambients loop). */
const PINNED = /^(clips\/cannon|clips\/fizz_idle|clips\/pop_idle|patches\/\w+_ambient|patches\/moon_(blink|look))\.webp$/; // (0.9g: the moon's idles play every 5-12 s)
/** Atlases with their first TWO chunks kept: Fizz's deliveries can start the same frame they are chosen and play 1.25-1.5x (3.5x when fired early). */
const PIN2 = /^clips\/fizzdeliv_/;

const atlases = new Map<string, Atlas>();
const warm: ImageBitmap[] = [];
export const frameStats = { miss: 0, decoded: 0, closed: 0, bytes: 0, pinnedBytes: 0, missAt: [] as string[], warmed: 0 };

function decode(c: Chunk) {
  if (c.bmp || c.pending || !c.blob) return Promise.resolve();
  c.pending = true;
  return createImageBitmap(c.blob).then((b) => {
    c.pending = false; c.bmp = b; c.bytes = b.width * b.height * 4; c.used = performance.now();
    frameStats.decoded++; frameStats.bytes += c.bytes; if (c.pinned) frameStats.pinnedBytes += c.bytes;
    warm.push(b);
  }, () => { c.pending = false; });
}

/** Fetch pack.json and every chunk file (kept compressed), decode the always-kept chunks. Atlases missing from the pack are simply not available. */
export async function loadFrames(): Promise<void> {
  const res = await fetch(BASE + 'pack.json');
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json') || location.search.includes('nopack')) return; // ?nopack: the old full atlases (A/B captures)
  const man = (await res.json()) as Record<string, PackEntry>;
  for (const [key, e] of Object.entries(man)) {
    const pin = PINNED.test(key);
    atlases.set(key, { f: e.f, pinned: pin, chunks: e.chunks.map((file, i) => ({ file, blob: null, bmp: null, pending: false, used: 0, pinned: pin || i === 0 || (i === 1 && PIN2.test(key)), bytes: 0 })) });
  }
}

/** Only the atlases the game uses: fetch their chunks, decode the kept ones (resolves when those are decoded). */
export async function prepareFrames(keys: string[]): Promise<void> {
  const jobs: Promise<void>[] = [];
  const q = keys.flatMap((k) => atlases.get(k)?.chunks ?? []);
  let i = 0;
  const worker = async () => { // a few fetches at a time
    while (i < q.length) {
      const c = q[i++];
      if (c.blob) { if (c.pinned) jobs.push(decode(c)); continue; }
      const r = await fetch(BASE + c.file);
      if (r.ok) { c.blob = await r.blob(); if (c.pinned) jobs.push(decode(c)); }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  await Promise.all(jobs);
}

/** Free the decoded pictures of these atlases (a level that was left); prepareFrames brings them back from the kept files. */
export function releaseFrames(keys: string[]) {
  for (const k of keys) for (const c of atlases.get(k)?.chunks ?? []) if (c.bmp) { c.bmp.close(); c.bmp = null; frameStats.bytes -= c.bytes; if (c.pinned) frameStats.pinnedBytes -= c.bytes; frameStats.closed++; }
}

export const hasFrames = (key: string) => atlases.has(key);

/** Start decoding the chunks of `key` from the one holding frame `from` to the end (a clip about to play, or playing). */
export function wantFrames(key: string, from = 0) {
  const a = atlases.get(key); if (!a) return;
  const c0 = a.f[Math.max(0, Math.min(a.f.length - 1, from))]?.[0] ?? 0, now = performance.now();
  for (let c = c0; c < a.chunks.length; c++) { const ch = a.chunks[c]; ch.used = Math.max(ch.used, now); if (!ch.bmp) decode(ch); }
}

/** Draw frame `f` of the atlas `key` as if its whole source cell were drawn with its top-left at (x, y), `kx` / `ky` dest px per source px. */
export function drawFrame(ctx: CanvasRenderingContext2D, key: string, f: number, x: number, y: number, kx: number, ky: number): boolean {
  const a = atlases.get(key); if (!a) return false;
  f = Math.max(0, Math.min(a.f.length - 1, f | 0));
  let r = a.f[f], ch = a.chunks[r[0]];
  if (!ch.bmp) { // not decoded yet: ask for it and hold the nearest earlier decoded frame
    wantFrames(key, f); frameStats.miss++; if (frameStats.missAt.length < 40) frameStats.missAt.push(`${key}:${f}`);
    let g = f; while (g > 0 && !a.chunks[a.f[g][0]].bmp) g--;
    r = a.f[g]; ch = a.chunks[r[0]];
    if (!ch.bmp) return false;
  } else if (!a.pinned) wantFrames(key, f); // keeps the chunks ahead decoded (and marked in use) while the clip plays
  ch.used = performance.now();
  if (r[3] > 0) ctx.drawImage(ch.bmp!, r[1], r[2], r[3], r[4], x + r[5] * kx, y + r[6] * ky, r[7] * kx, r[8] * ky);
  return true;
}

/** Once per frame, before the plate is drawn (it covers the canvas): upload newly decoded chunks with a 1 px draw, and close unused chunks over the budget. */
export function tickFrames(ctx: CanvasRenderingContext2D) {
  for (let n = 0; n < 6 && warm.length; n++) { const b = warm.shift()!; if (b.width) { ctx.drawImage(b, 0, 0, 1, 1, 960, 540, 1, 1); frameStats.warmed += b.width * b.height * 4; } } // (a closed bitmap has width 0)
  let over = frameStats.bytes - frameStats.pinnedBytes - BUDGET;
  if (over <= 0) return;
  const now = performance.now(), old: Chunk[] = [];
  for (const a of atlases.values()) for (const c of a.chunks) if (c.bmp && !c.pinned && now - c.used > KEEP_MS) old.push(c);
  old.sort((p, q) => p.used - q.used);
  for (const c of old) {
    if (over <= 0) break;
    c.bmp!.close(); c.bmp = null; over -= c.bytes; frameStats.bytes -= c.bytes; frameStats.closed++;
  }
}

(window as any).__frames = { atlases, stats: frameStats, warm };
