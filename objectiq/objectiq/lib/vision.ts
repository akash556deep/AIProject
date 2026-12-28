// Small image-analysis helpers that run on the live <video> element via Canvas.
export type Box = { x: number; y: number; w: number; h: number };
export type Sig = { thumb: Float32Array; hist: Float32Array };

let work: HTMLCanvasElement | null = null;

function clamp(b: Box, vw: number, vh: number): Box {
  const x = Math.max(0, Math.min(vw - 2, b.x));
  const y = Math.max(0, Math.min(vh - 2, b.y));
  return { x, y, w: Math.max(2, Math.min(vw - x, b.w)), h: Math.max(2, Math.min(vh - y, b.h)) };
}

function pixels(video: HTMLVideoElement, box: Box, w: number, h: number) {
  work ??= document.createElement("canvas");
  work.width = w;
  work.height = h;
  const ctx = work.getContext("2d", { willReadFrequently: true })!;
  const b = clamp(box, video.videoWidth, video.videoHeight);
  ctx.drawImage(video, b.x, b.y, b.w, b.h, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

function gray(d: Uint8ClampedArray) {
  const g = new Float32Array(d.length / 4);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return g;
}

/** Full-resolution still from the live video as a JPEG data URL (max 1280px wide). */
export function grabFrame(video: HTMLVideoElement, maxW = 1280): string {
  const scale = Math.min(1, maxW / video.videoWidth);
  const c = document.createElement("canvas");
  c.width = Math.round(video.videoWidth * scale);
  c.height = Math.round(video.videoHeight * scale);
  c.getContext("2d")!.drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}

/** Variance of the Laplacian on the object crop. Higher = sharper. */
export function sharpness(video: HTMLVideoElement, box: Box): number {
  const w = 160;
  const h = Math.max(32, Math.min(240, Math.round((w * box.h) / box.w)));
  const g = gray(pixels(video, box, w, h));
  let sum = 0, sumSq = 0, n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      sum += l; sumSq += l * l; n++;
    }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

/** Whole-frame motion: mean abs difference of a 32x18 grayscale thumbnail vs the previous one. */
export function motion(video: HTMLVideoElement, prev: Float32Array | null) {
  const cur = gray(pixels(video, { x: 0, y: 0, w: video.videoWidth, h: video.videoHeight }, 32, 18));
  let m = 0;
  if (prev) {
    for (let i = 0; i < cur.length; i++) m += Math.abs(cur[i] - prev[i]);
    m /= cur.length;
  }
  return { cur, m: prev ? m : 99 };
}

/** Appearance signature of the object crop: normalised 24x24 thumbnail + 4x4x4 colour histogram. */
export function signature(video: HTMLVideoElement, box: Box): Sig {
  const S = 24;
  const d = pixels(video, box, S, S);
  const thumb = gray(d);
  let mean = 0;
  thumb.forEach((v) => (mean += v));
  mean /= thumb.length;
  let varc = 0;
  thumb.forEach((v) => (varc += (v - mean) ** 2));
  const sd = Math.sqrt(varc / thumb.length) || 1;
  for (let i = 0; i < thumb.length; i++) thumb[i] = (thumb[i] - mean) / sd;
  const hist = new Float32Array(64);
  for (let i = 0; i < d.length; i += 4) hist[(d[i] >> 6) * 16 + (d[i + 1] >> 6) * 4 + (d[i + 2] >> 6)]++;
  for (let i = 0; i < 64; i++) hist[i] /= S * S;
  return { thumb, hist };
}

/** 0 = same-looking view, 1 = completely different. */
export function distance(a: Sig, b: Sig): number {
  let t = 0;
  for (let i = 0; i < a.thumb.length; i++) t += Math.abs(a.thumb[i] - b.thumb[i]);
  t = Math.min(1, t / a.thumb.length / 1.2);
  let h = 0;
  for (let i = 0; i < 64; i++) h += Math.abs(a.hist[i] - b.hist[i]);
  return 0.5 * t + 0.5 * (h / 2);
}
