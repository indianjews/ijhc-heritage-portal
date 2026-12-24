'use client';

import { THUMB_MAX_BYTES, THUMB_MAX_WIDTH, wantsThumbnail, type ThumbType } from '@/lib/files/thumbnails';
import { createBrowserSupabase } from '@/lib/supabase/browser';

/**
 * Posters drawn in the browser (0056): a video's opening frame, or a PDF's
 * first page, as a small JPEG/WebP. Nothing of this runs on the server — no
 * ffmpeg, no headless browser — and nothing of it is loaded until an upload
 * screen asks: the screens `import()` this module only when a video or PDF is
 * being sent, and pdf.js itself is imported here only for a PDF.
 *
 * Strictly best effort. Every function here resolves, never rejects: a codec
 * the browser cannot decode (HEVC in many), an encrypted PDF, a tainted canvas
 * or a slow disk ends in `null` and a quiet console line, and the upload goes
 * on exactly as before.
 */

export interface ThumbnailClaim { path: string; grant: string; expiresAt: number }
export type ThumbSource = Blob | string;

const VIDEO_TIMEOUT_MS = 5000;
const PDF_TIMEOUT_MS = 10000;
const QUALITY = 0.78;
/** Served from this origin by scripts/copy-opencv.mjs, never from a CDN (CSP: worker-src 'self'). */
export const PDF_WORKER_SRC = '/vendor/pdf.worker.min.mjs';

const quiet = (what: string, error?: unknown) => console.info(`[thumbnail] ${what}`, error instanceof Error ? error.message : error ?? '');

/** A promise that gives up (null) after `ms`, whatever the work does. */
function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); quiet('failed', error); resolve(null); });
  });
}

/** Width at most 960 px, never enlarged, aspect kept. */
export function fitWidth(width: number, height: number, max = THUMB_MAX_WIDTH): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, max / width);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The frame a poster shows: about 15% in, at most one second, or the very start. */
export function openingFrameTime(duration: number): number {
  return Number.isFinite(duration) && duration > 0 ? Math.min(1, duration * 0.15) : 0;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try { canvas.toBlob((blob) => resolve(blob), type, quality); } catch (error) { quiet('canvas refused (tainted?)', error); resolve(null); }
  });
}

/** WebP where the browser encodes it, JPEG otherwise; smaller until it is at most 500 KB. */
export async function encodeCanvas(canvas: HTMLCanvasElement): Promise<{ blob: Blob; type: ThumbType } | null> {
  for (const [type, quality] of [['image/webp', QUALITY], ['image/jpeg', QUALITY], ['image/jpeg', 0.6], ['image/jpeg', 0.45]] as const) {
    const blob = await toBlob(canvas, type, quality);
    // A browser that cannot write WebP silently hands back a PNG: skip it.
    if (blob && blob.type === type && blob.size > 0 && blob.size <= THUMB_MAX_BYTES) return { blob, type };
  }
  quiet('too large after re-encoding');
  return null;
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  return canvas;
}

function once(target: EventTarget, ok: string, bad = 'error'): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => { target.removeEventListener(ok, done); target.removeEventListener(bad, fail); resolve(); };
    const fail = () => { target.removeEventListener(ok, done); target.removeEventListener(bad, fail); reject(new Error(`${bad} before ${ok}`)); };
    target.addEventListener(ok, done); target.addEventListener(bad, fail);
  });
}

/**
 * A frame of a video. `at` is a time in seconds (the workbench's paused
 * moment); by default the opening frame. A URL is read with CORS
 * (`crossOrigin="anonymous"`) so the canvas stays readable.
 */
export async function videoFrame(source: ThumbSource, at?: number): Promise<{ blob: Blob; type: ThumbType } | null> {
  const ownUrl = typeof source === 'string' ? null : URL.createObjectURL(source);
  const video = document.createElement('video');
  try {
    video.muted = true; video.playsInline = true; video.preload = 'metadata';
    if (typeof source === 'string') video.crossOrigin = 'anonymous';
    return await within(VIDEO_TIMEOUT_MS, (async () => {
      const loaded = once(video, 'loadedmetadata');
      video.src = ownUrl ?? (source as string);
      await loaded;
      const time = at !== undefined && Number.isFinite(at) ? Math.max(0, Math.min(at, video.duration || at)) : openingFrameTime(video.duration);
      if (time > 0) { const seeked = once(video, 'seeked'); video.currentTime = time; await seeked; }
      else if (video.readyState < 2) await once(video, 'loadeddata');
      const size = fitWidth(video.videoWidth, video.videoHeight);
      if (!size.width) return null;
      const canvas = canvasOf(size.width, size.height);
      canvas.getContext('2d')?.drawImage(video, 0, 0, size.width, size.height);
      return encodeCanvas(canvas);
    })());
  } catch (error) {
    quiet('video frame', error);
    return null;
  } finally {
    video.removeAttribute('src');
    try { video.load(); } catch { /* jsdom and some browsers */ }
    if (ownUrl) URL.revokeObjectURL(ownUrl);
  }
}

/** Page 1 of a PDF, with pdf.js imported only now and its worker from this origin. */
export async function pdfFirstPage(source: ThumbSource): Promise<{ blob: Blob; type: ThumbType } | null> {
  try {
    return await within(PDF_TIMEOUT_MS, (async () => {
      const data = new Uint8Array(typeof source === 'string'
        ? await (await fetch(source, { credentials: 'same-origin' })).arrayBuffer()
        : await source.arrayBuffer());
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
      // No WebAssembly: pdf.js then decodes with its own JavaScript and fetches nothing from elsewhere.
      const task = pdfjs.getDocument({ data, useWasm: false });
      try {
        const doc = await task.promise;
        const page = await doc.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const size = fitWidth(base.width * 2, base.height * 2);
        const viewport = page.getViewport({ scale: size.width / base.width });
        const canvas = canvasOf(Math.round(viewport.width), Math.round(viewport.height));
        const context = canvas.getContext('2d');
        if (!context) return null;
        // White paper under the page: a transparent PDF would otherwise encode black.
        context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        return encodeCanvas(canvas);
      } finally {
        await task.destroy().catch(() => undefined);
      }
    })());
  } catch (error) {
    quiet('pdf page', error);
    return null;
  }
}

/** The poster of a file, or null. Never throws. */
export async function makeThumbnail(source: ThumbSource, mimeType: string, at?: number) {
  const kind = wantsThumbnail(mimeType);
  if (kind === 'video') return videoFrame(source, at);
  if (kind === 'pdf') return pdfFirstPage(source);
  return null;
}

/** Signs a poster upload (/api/uploads/thumbnail) and sends it. The claim, or null. Never throws. */
export async function uploadThumbnail(thumb: { blob: Blob; type: ThumbType }): Promise<ThumbnailClaim | null> {
  try {
    const response = await fetch('/api/uploads/thumbnail', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mimeType: thumb.type, byteSize: thumb.blob.size }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) return null;
    const { error } = await createBrowserSupabase().storage.from('heritage').uploadToSignedUrl(body.data.path, body.data.token, thumb.blob, { contentType: thumb.type });
    if (error) { quiet('upload', error); return null; }
    return { path: body.data.path, grant: body.data.grant, expiresAt: body.data.expiresAt };
  } catch (error) {
    quiet('upload', error);
    return null;
  }
}

/** Draw and send a poster for a picked file: the claim an upload route takes, or null. Never throws. */
export async function thumbnailClaimFor(file: File | Blob, mimeType: string): Promise<ThumbnailClaim | null> {
  if (!wantsThumbnail(mimeType)) return null;
  const thumb = await makeThumbnail(file, mimeType);
  return thumb ? uploadThumbnail(thumb) : null;
}
