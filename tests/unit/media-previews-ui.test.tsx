import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';
import type { ItemFile } from '@/lib/types';

/**
 * Posters and covers on cards (0056, 24.12.2026), in Hebrew right-to-left and
 * English left-to-right: a video or PDF with a made poster shows it with a
 * "Video"/"PDF" mark; an audio recording, or a video or PDF without one, shows
 * the museum cover naming the medium — never an empty box. And the workbench's
 * "Generate preview".
 */

const maker = vi.hoisted(() => ({ make: vi.fn(), upload: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/files/make-thumbnail', () => ({ makeThumbnail: maker.make, uploadThumbnail: maker.upload }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: maker.refresh, push: vi.fn() }), usePathname: () => '/portal' }));

const { FilePreview } = await import('@/components/file-preview');
const { GeneratePreview } = await import('@/components/generate-preview');

const HE = he as Record<string, string>;
const file = (mime: string, over: Partial<ItemFile> = {}) => ({
  id: 'f1', item_id: 'i1', storage_path: 'uploads/x', file_name: 'name.bin', mime_type: mime, byte_size: 10, width: null, height: null,
  duration_ms: null, preview_path: null, thumbnail_path: null, position: 0, is_primary: true, checksum: null, ...over,
}) as unknown as ItemFile;
const inHebrew = (node: React.ReactNode) => render(<MessagesProvider catalogue={{ ...en, ...HE }}><div dir="rtl" lang="he" style={{ width: 180, height: 135 }}>{node}</div></MessagesProvider>);
const inEnglish = (node: React.ReactNode) => render(<MessagesProvider catalogue={en}><div dir="ltr" lang="en">{node}</div></MessagesProvider>);

describe('card media', () => {
  it('a video with a poster: the poster through the file route, a play mark and a “Video” badge', () => {
    const { container } = inHebrew(<FilePreview file={file('video/mp4', { thumbnail_path: 'thumbnails/2026/12/a.jpg' })} alt="חתונה" still />);
    expect(container.querySelector('img')).toHaveAttribute('src', '/api/files/f1?poster');
    const badge = container.querySelector('[data-media-badge="video"]')!;
    expect(badge).toHaveTextContent(HE['cover.badgeVideo']);
    expect(badge.className).toMatch(/\bstart-2\b/);
    expect(badge.className).toMatch(/bg-\[#1b2a4a\].*text-white|text-white.*bg-\[#1b2a4a\]/);
  });

  it('a PDF with a poster: its first page and a “PDF” badge; off a tile it links to the PDF', () => {
    const { container } = inEnglish(<FilePreview file={file('application/pdf', { thumbnail_path: 'thumbnails/2026/12/p.webp' })} alt="Ketubah" still />);
    expect(container.querySelector('img')).toHaveAttribute('src', '/api/files/f1?poster');
    expect(container.querySelector('[data-media-badge="pdf"]')).toHaveTextContent('PDF');
    const page = inEnglish(<FilePreview file={file('application/pdf', { thumbnail_path: 'thumbnails/2026/12/p.webp' })} alt="Ketubah" />);
    expect(within(page.container).getByRole('link')).toHaveAttribute('href', '/api/files/f1');
    expect(within(page.container).getByRole('img', { name: 'Ketubah' })).toBeInTheDocument();
  });

  it.each([
    ['audio/mpeg', 'audio', 'cover.audio', 'Audio recording'],
    ['video/mp4', 'video', 'cover.video', 'Video'],
    ['application/pdf', 'pdf', 'file.pdf', 'PDF document'],
    ['text/plain', 'document', 'file.capturedPage', 'Captured page text'],
  ])('%s without a picture: the museum cover, named, in both languages', (mime, kind, key, english) => {
    const he1 = inHebrew(<FilePreview file={file(mime)} alt="x" still />);
    const cover = he1.container.querySelector(`[data-media-cover="${kind}"]`) as HTMLElement;
    expect(cover).toHaveTextContent(HE[key]);
    expect(cover.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(cover.className).toMatch(/bg-\[#f5efe6\]/);
    expect(cover.className).toMatch(/text-\[#1b2a4a\]/);
    expect(he1.container.querySelector('img')).toBeNull();
    const en1 = inEnglish(<FilePreview file={file(mime)} alt="x" still />);
    expect(en1.container.querySelector(`[data-media-cover="${kind}"]`)).toHaveTextContent(english);
  });

  it('no file at all: the cover, not an empty box', () => {
    const { container } = inHebrew(<FilePreview file={null} alt="x" still />);
    expect(container.querySelector('[data-media-cover="document"]')).toHaveTextContent(HE['file.none']);
  });

  it('an audio file on its record page is still a player', () => {
    const { container } = inEnglish(<FilePreview file={file('audio/mpeg')} alt="Song" />);
    expect(container.querySelector('audio')).toHaveAttribute('aria-label', 'Song');
  });
});

describe('“Generate preview” on /review/[id]', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    maker.make.mockReset(); maker.upload.mockReset(); maker.refresh.mockReset(); fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('only for a video or PDF without a poster', () => {
    const { container, rerender } = inEnglish(<GeneratePreview itemId="i1" file={file('image/jpeg')} />);
    expect(container.querySelector('[data-generate-preview]')).toBeNull();
    rerender(<MessagesProvider catalogue={en}><GeneratePreview itemId="i1" file={file('video/mp4', { thumbnail_path: 'thumbnails/2026/12/a.jpg' })} /></MessagesProvider>);
    expect(container.querySelector('[data-generate-preview]')).toBeNull();
  });

  it('draws from the authorised file route, attaches, shows the result and announces it — in Hebrew', async () => {
    maker.make.mockResolvedValue({ blob: new Blob(['x'], { type: 'image/webp' }), type: 'image/webp' });
    maker.upload.mockResolvedValue({ path: 'thumbnails/2026/12/new.webp', grant: 'g', expiresAt: 9 });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { fileId: 'f1', poster: '/api/files/f1?poster&v=1' } })));
    inHebrew(<GeneratePreview itemId="i1" file={file('application/pdf', { file_name: 'כתובה.pdf' })} />);
    const button = screen.getByRole('button', { name: HE['thumb.generate'] });
    expect(button.className).toMatch(/min-h-11/);
    expect(screen.queryByRole('button', { name: HE['thumb.currentFrame'] })).toBeNull(); // PDFs have no frame to choose
    await act(async () => { fireEvent.click(button); });
    expect(maker.make).toHaveBeenCalledWith('/api/files/f1', 'application/pdf', undefined);
    expect(fetchMock).toHaveBeenCalledWith('/api/items/i1/thumbnail', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ fileId: 'f1', thumbnail: { path: 'thumbnails/2026/12/new.webp', grant: 'g', expiresAt: 9 } });
    expect(screen.getByRole('status')).toHaveTextContent(HE['thumb.saved']);
    expect(screen.getByRole('img', { name: HE['thumb.madeAlt'].replace('{name}', 'כתובה.pdf') })).toHaveAttribute('src', '/api/files/f1?poster&v=1');
    expect(maker.refresh).toHaveBeenCalled();
  });

  it('a video: “Use the paused frame” draws the moment the workbench player is paused on', async () => {
    maker.make.mockResolvedValue(null);
    const box = document.createElement('div');
    const video = document.createElement('video');
    Object.defineProperty(video, 'currentTime', { value: 12.5 });
    box.appendChild(video);
    inEnglish(<GeneratePreview itemId="i1" file={file('video/mp4')} player={{ current: box }} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use the paused frame' })); });
    expect(maker.make).toHaveBeenCalledWith('/api/files/f1', 'video/mp4', 12.5);
  });

  it('when the browser cannot draw it: says so, sends nothing, changes nothing', async () => {
    maker.make.mockResolvedValue(null);
    inEnglish(<GeneratePreview itemId="i1" file={file('video/quicktime')} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Generate preview' })); });
    expect(screen.getByRole('status')).toHaveTextContent(en['thumb.couldNotDraw']);
    expect(maker.upload).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
