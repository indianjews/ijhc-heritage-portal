import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The browser's poster maker (0056) never throws and never holds an upload
 * up: a video it cannot decode (no event ever comes, or an error does), an
 * encrypted or broken PDF, a refused signature or a failed upload all end in
 * null, quickly.
 */

const m = vi.hoisted(() => ({ pdf: vi.fn(), upload: vi.fn() }));
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: m.pdf }));
vi.mock('@/lib/supabase/browser', () => ({ createBrowserSupabase: () => ({ storage: { from: () => ({ uploadToSignedUrl: m.upload }) } }) }));

const thumbs = await import('@/lib/files/make-thumbnail');
const { posterFor } = await import('@/lib/files/poster-on-upload');

const revoke = vi.fn();
beforeEach(() => {
  m.pdf.mockReset(); m.upload.mockReset(); revoke.mockReset();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:local/1', revokeObjectURL: revoke }));
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('sizes and the opening frame', () => {
  it('at most 960 px wide, never enlarged, aspect kept; 15% in, at most 1 s', () => {
    expect(thumbs.fitWidth(1920, 1080)).toEqual({ width: 960, height: 540 });
    expect(thumbs.fitWidth(640, 480)).toEqual({ width: 640, height: 480 });
    expect(thumbs.fitWidth(0, 0)).toEqual({ width: 0, height: 0 });
    expect([thumbs.openingFrameTime(4), thumbs.openingFrameTime(60), thumbs.openingFrameTime(NaN), thumbs.openingFrameTime(0)]).toEqual([0.6, 1, 0, 0]);
  });
  it('the PDF worker comes from this origin, never a CDN', () => {
    expect(thumbs.PDF_WORKER_SRC).toBe('/vendor/pdf.worker.min.mjs');
  });
});

describe('never throws, never waits long', () => {
  it('a video the browser never decodes: null after the 5-second guard, and the object URL is let go', async () => {
    vi.useFakeTimers();
    const pending = thumbs.videoFrame(new Blob(['not really a video'], { type: 'video/mp4' }));
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:local/1');
  });

  it('a video that errors (e.g. HEVC unsupported): null at once', async () => {
    const create = document.createElement.bind(document);
    let video: HTMLVideoElement | null = null;
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = create(tag);
      if (tag === 'video') { video = el as HTMLVideoElement; queueMicrotask(() => video!.dispatchEvent(new Event('error'))); }
      return el;
    }) as typeof document.createElement);
    await expect(thumbs.videoFrame(new Blob(['x'], { type: 'video/quicktime' }))).resolves.toBeNull();
    expect(revoke).toHaveBeenCalled();
  });

  it('an encrypted or broken PDF: null', async () => {
    m.pdf.mockReturnValue({ promise: Promise.reject(Object.assign(new Error('No password given'), { name: 'PasswordException' })), destroy: async () => {} });
    await expect(thumbs.pdfFirstPage(new Blob(['%PDF-1.7'], { type: 'application/pdf' }))).resolves.toBeNull();
  });

  it('a file that is neither video nor PDF is not even looked at', async () => {
    await expect(thumbs.makeThumbnail(new Blob(['x']), 'image/jpeg')).resolves.toBeNull();
    await expect(thumbs.thumbnailClaimFor(new Blob(['x']), 'audio/mpeg')).resolves.toBeNull();
    await expect(posterFor(new File(['x'], 'a.mp3', { type: 'audio/mpeg' }))).resolves.toBeNull();
    expect(m.pdf).not.toHaveBeenCalled();
  });

  it('a refused signature, a network failure or a failed upload: null', async () => {
    const thumb = { blob: new Blob(['x'], { type: 'image/jpeg' }), type: 'image/jpeg' as const };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 429 })));
    await expect(thumbs.uploadThumbnail(thumb)).resolves.toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await expect(thumbs.uploadThumbnail(thumb)).resolves.toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { path: 'thumbnails/2026/12/a.jpg', token: 't', grant: 'g', expiresAt: 1 } }))));
    m.upload.mockResolvedValue({ error: { message: 'denied' } });
    await expect(thumbs.uploadThumbnail(thumb)).resolves.toBeNull();
    m.upload.mockResolvedValue({ error: null });
    await expect(thumbs.uploadThumbnail(thumb)).resolves.toEqual({ path: 'thumbnails/2026/12/a.jpg', grant: 'g', expiresAt: 1 });
    expect(m.upload).toHaveBeenLastCalledWith('thumbnails/2026/12/a.jpg', 't', thumb.blob, { contentType: 'image/jpeg' });
  });
});
