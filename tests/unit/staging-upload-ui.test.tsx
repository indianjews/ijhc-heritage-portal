import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { DraftSummary } from '@/lib/staging/client';

/**
 * Advanced Upload. "Organize" on /archive-upload is for anyone who may use
 * Collection Upload now — experts and administrators, and (0058) a pending
 * account inside its window, for its own draft from local files; a Drive
 * folder stays staff-only. The saved drafts are no longer on that screen:
 * staff see every draft on "Draft uploads", everyone their own in My Space.
 */

const m = vi.hoisted(() => ({
  push: vi.fn(),
  upload: vi.fn<(path: string, token: string, file: File) => Promise<{ error: null | Error }>>(async () => ({ error: null })),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push, refresh: vi.fn() }), usePathname: () => '/archive-upload' }));
vi.mock('@/lib/files/upload', () => ({ uploadSignedFile: m.upload }));

const { ArchiveUploadFlow } = await import('@/components/archive-upload-flow');
const { DraftsList } = await import('@/components/staging/drafts-list');

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const HE = he as Record<string, string>;
const DRAFT_ID = '11111111-1111-4111-8111-111111111111';
const LINK = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz';
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: data }), { status });

const draft = (over: Partial<DraftSummary> = {}): DraftSummary => ({
  id: DRAFT_ID, title: 'Levi family papers', source: 'google_drive', status: 'draft', version: 3,
  folders: 4, items: 12, copies: { ready: 9, pending: 2, failed: 1 },
  createdBy: { id: 'a', name: 'Ruth' }, updatedBy: { id: 'b', name: 'Sarah Levi' },
  updatedAt: '2026-12-20T10:00:00Z', driveSkippedCount: 0, ...over,
});

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
function stubFetch(route: Route) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => route(url, init));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

const renderFlow = (expert = true, catalogue: Record<string, string> = en) =>
  render(<MessagesProvider catalogue={catalogue}><ArchiveUploadFlow consentVersion="v1" expert={expert} /></MessagesProvider>);

const renderDrafts = (scope: 'staff' | 'mine' = 'staff', catalogue: Record<string, string> = en) =>
  render(<MessagesProvider catalogue={catalogue}><DraftsList scope={scope} /></MessagesProvider>);

function pick(files: File[]) {
  fireEvent.change(screen.getByLabelText(t('archive.chooseFiles')), { target: { files } });
}

beforeEach(() => { m.push.mockReset(); m.upload.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('who sees Advanced Upload', () => {
  it('a pending account inside its window may organize its own files (0058), but the screen lists no drafts and never asks for them', () => {
    const fetcher = stubFetch(() => json({ drafts: [draft()] }));
    renderFlow(false);
    pick([new File(['x'], 'wedding.jpg', { type: 'image/jpeg' })]);
    expect(screen.queryByRole('region', { name: t('staging.drafts.heading') })).toBeNull();
    expect(screen.getByRole('button', { name: t('staging.organize') })).toHaveAccessibleDescription(t('staging.organizeNote', { max: 1000 }));
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('experts get no drafts list on /archive-upload either: it moved to its own page', () => {
    const fetcher = stubFetch(() => json({ drafts: [draft()] }));
    renderFlow();
    expect(screen.queryByRole('region', { name: t('staging.drafts.heading') })).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('experts see the Organize button only once there is something to organize', () => {
    stubFetch(() => json({ drafts: [] }));
    renderFlow();
    expect(screen.queryByRole('button', { name: t('staging.organize') })).toBeNull();
    pick([new File(['x'], 'wedding.jpg', { type: 'image/jpeg' })]);
    const organize = screen.getByRole('button', { name: t('staging.organize') });
    expect(organize).toHaveAccessibleDescription(t('staging.organizeNote', { max: 1000 }));
    expect(organize).toBeEnabled();
  });
});

describe('Draft uploads (staff: every draft)', () => {
  it('shows each draft: title, source, counts, copy progress, who saved last, Continue and Delete', async () => {
    stubFetch(() => json({ drafts: [draft(), draft({ id: '22222222-2222-4222-8222-222222222222', title: 'Done', status: 'published' })] }));
    renderDrafts();
    const list = await screen.findByRole('region', { name: t('staging.drafts.heading') });
    expect(within(list).getByText('Levi family papers')).toBeInTheDocument();
    // Published drafts are history, not work in progress.
    expect(within(list).queryByText('Done')).toBeNull();
    expect(within(list).getByText(t('staging.source.drive'))).toBeInTheDocument();
    expect(within(list).getByText(t('staging.drafts.counts', { items: 12, folders: 4 }))).toBeInTheDocument();
    expect(within(list).getByText(t('staging.drafts.copies', { ready: 9, total: 12 }))).toBeInTheDocument();
    expect(within(list).getByText(t('staging.drafts.copiesFailed', { count: 1 }))).toBeInTheDocument();
    expect(within(list).getByText(new RegExp(t('staging.drafts.updated', { name: 'Sarah Levi' })))).toBeInTheDocument();
    // Staff see who started each draft.
    expect(within(list).getByText(t('staging.drafts.startedBy', { name: 'Ruth' }))).toBeInTheDocument();
    expect(list.querySelector('time')).toHaveAttribute('dateTime', '2026-12-20T10:00:00Z');
    const link = within(list).getByRole('link', { name: new RegExp(t('staging.drafts.continue')) });
    expect(link).toHaveAttribute('href', `/archive-upload/workbench/${DRAFT_ID}`);
    expect(within(list).getByRole('button', { name: new RegExp(t('staging.drafts.delete')) })).toBeEnabled();
  });

  it('deleting asks first in an alert dialog, keeps focus safe, and announces the result', async () => {
    const fetcher = stubFetch((url, init) => (init?.method === 'DELETE' ? json({ removedObjects: 3 }) : json({ drafts: [draft()] })));
    renderDrafts();
    const list = await screen.findByRole('region', { name: t('staging.drafts.heading') });
    const opener = within(list).getByRole('button', { name: new RegExp(t('staging.drafts.delete')) });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('alertdialog', { name: t('staging.delete.title', { title: 'Levi family papers' }) });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('button', { name: t('staging.delete.keep') })).toHaveFocus();
    // Escape closes it and returns focus to the button that opened it.
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(opener).toHaveFocus());
    fireEvent.click(opener);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.delete.confirm') })); });
    expect(fetcher).toHaveBeenCalledWith(`/api/staging/drafts/${DRAFT_ID}`, expect.objectContaining({ method: 'DELETE' }));
    expect(await screen.findByText(t('staging.drafts.deleted', { title: 'Levi family papers' }))).toHaveAttribute('role', 'status');
    expect(within(list).queryByText('Levi family papers')).toBeNull();
  });

  it('a draft being published cannot be deleted', async () => {
    stubFetch(() => json({ drafts: [draft({ status: 'publishing' })] }));
    renderDrafts();
    const list = await screen.findByRole('region', { name: t('staging.drafts.heading') });
    expect(within(list).getByRole('button', { name: new RegExp(t('staging.drafts.delete')) })).toBeDisabled();
    expect(within(list).getByText(t('staging.status.publishing'))).toBeInTheDocument();
  });

  it('without migration 0051 (503) it says so calmly and the rest of the screen works', async () => {
    stubFetch(() => json({ code: 'migration_required', message: 'x' }, 503));
    renderDrafts();
    expect(await screen.findByText(t('staging.drafts.migration'))).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks for every draft; My Space asks for the person’s own and shows its own heading, without “started by”', async () => {
    const fetcher = stubFetch(() => json({ drafts: [draft()] }));
    renderDrafts('staff');
    await screen.findByText('Levi family papers');
    expect(fetcher).toHaveBeenCalledWith('/api/staging/drafts', undefined);
    cleanup();
    fetcher.mockClear();
    renderDrafts('mine');
    const mine = await screen.findByRole('region', { name: t('staging.drafts.mineHeading') });
    expect(mine).toHaveAttribute('id', 'my-drafts');
    expect(screen.getByRole('heading', { level: 2, name: t('staging.drafts.mineHeading') })).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith('/api/staging/drafts?mine=1', undefined);
    await within(mine).findByText('Levi family papers');
    expect(within(mine).queryByText(t('staging.drafts.startedBy', { name: 'Ruth' }))).toBeNull();
    expect(within(mine).getByRole('link', { name: new RegExp(t('staging.drafts.continue')) })).toHaveAttribute('href', `/archive-upload/workbench/${DRAFT_ID}`);
  });

  it('My Space with no drafts says so', async () => {
    stubFetch(() => json({ drafts: [] }));
    renderDrafts('mine');
    expect(await screen.findByText(t('staging.drafts.mineNone'))).toBeInTheDocument();
  });

  it('another failure is an alert', async () => {
    stubFetch(() => json({ code: 'boom', message: 'x' }, 500));
    renderDrafts();
    expect(await screen.findByText(t('staging.drafts.loadError'))).toHaveAttribute('role', 'alert');
  });
});

describe('organizing files from this computer', () => {
  it('more than 1,000 files: a plain-language message, and the button is off before anything is sent', async () => {
    const fetcher = stubFetch(() => json({ drafts: [] }));
    renderFlow();
    pick(Array.from({ length: 1001 }, (_, i) => new File(['x'], `page-${i}.jpg`, { type: 'image/jpeg' })));
    expect(await screen.findByText(t('staging.err.tooMany', { max: 1000 }))).toHaveAttribute('role', 'alert');
    expect(screen.getByRole('button', { name: t('staging.organize') })).toBeDisabled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates the draft, uploads each file by its signed URL, confirms them all, then opens the workbench', async () => {
    const photo = new File(['photo'], 'wedding.jpg', { type: 'image/jpeg' });
    const scan = new File(['%PDF'], 'ketubah.pdf', { type: 'application/pdf' });
    Object.defineProperty(photo, 'webkitRelativePath', { value: 'Levi/1950s/wedding.jpg' });
    Object.defineProperty(scan, 'webkitRelativePath', { value: 'Levi/ketubah.pdf' });
    const fetcher = stubFetch((url, init) => {
      if (url === '/api/staging/drafts' && init?.method === 'POST') {
        return json({
          draftId: DRAFT_ID, skipped: [],
          uploads: [
            { fileId: 'f1', path: 'staging/x/f1', token: 'tok1', fileName: 'ketubah.pdf', folderPath: 'Levi' },
            { fileId: 'f2', path: 'staging/x/f2', token: 'tok2', fileName: 'wedding.jpg', folderPath: 'Levi/1950s' },
          ],
        }, 201);
      }
      if (url.endsWith('/files/confirm')) return json({ ready: 2, failed: 0, ignored: 0 });
      return json({ drafts: [] });
    });
    renderFlow();
    pick([photo, scan]);
    fireEvent.change(screen.getByLabelText(t('bulk.dating')), { target: { value: '1954' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.organize') })); });
    await waitFor(() => expect(m.push).toHaveBeenCalledWith(`/archive-upload/workbench/${DRAFT_ID}`));

    const create = fetcher.mock.calls.find(([url, init]) => url === '/api/staging/drafts' && init?.method === 'POST')!;
    const body = JSON.parse(create[1]!.body as string);
    expect(body.source).toBe('browser');
    expect(body.metadata).toMatchObject({ period: '1954' });
    expect(body.metadata).not.toHaveProperty('consentVersion');
    expect(body.files).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'wedding.jpg', relativePath: 'Levi/1950s/wedding.jpg', type: 'image/jpeg', size: 5 }),
      expect.objectContaining({ name: 'ketubah.pdf', relativePath: 'Levi/ketubah.pdf', type: 'application/pdf' }),
    ]));
    // Each upload got the right file, matched by its folder and name.
    expect(m.upload).toHaveBeenCalledWith('staging/x/f2', 'tok2', photo);
    expect(m.upload).toHaveBeenCalledWith('staging/x/f1', 'tok1', scan);
    const confirm = fetcher.mock.calls.find(([url]) => url.endsWith('/files/confirm'))!;
    expect(confirm[0]).toBe(`/api/staging/drafts/${DRAFT_ID}/files/confirm`);
    expect(JSON.parse(confirm[1]!.body as string)).toEqual({ fileIds: ['f1', 'f2'] });
  });

  it('shows upload progress politely while it works', async () => {
    let release!: () => void;
    m.upload.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ error: null }); }));
    stubFetch((url, init) => (url === '/api/staging/drafts' && init?.method === 'POST'
      ? json({ draftId: DRAFT_ID, skipped: [], uploads: [{ fileId: 'f1', path: 'p', token: 'k', fileName: 'wedding.jpg', folderPath: '' }] }, 201)
      : url.endsWith('/confirm') ? json({ ready: 1, failed: 0, ignored: 0 }) : json({ drafts: [] })));
    renderFlow();
    pick([new File(['x'], 'wedding.jpg', { type: 'image/jpeg' })]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.organize') })); });
    const progress = await screen.findByText(t('staging.uploading', { done: 0, total: 1 }));
    expect(progress.closest('[role="status"]')).toHaveAttribute('aria-live', 'polite');
    await act(async () => { release(); });
    await waitFor(() => expect(m.push).toHaveBeenCalled());
  });

  it('a refused draft is announced and nothing is uploaded', async () => {
    stubFetch((url, init) => (url === '/api/staging/drafts' && init?.method === 'POST'
      ? json({ code: 'nothing_to_stage', message: t('staging.err.nothing') }, 422)
      : json({ drafts: [] })));
    renderFlow();
    pick([new File(['x'], 'wedding.jpg', { type: 'image/jpeg' })]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.organize') })); });
    expect(await screen.findByText(t('staging.err.nothing'))).toHaveAttribute('role', 'alert');
    expect(m.upload).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
  });
});

describe('organizing a Google Drive folder', () => {
  it('creates a Drive draft with the folder link and the batch answers so far, then opens the workbench', async () => {
    const inspection = { folderName: 'Levi collection', summary: { items: 4, files: 6, bytes: 1024, skipped: 0 }, items: [], skipped: [] };
    const fetcher = stubFetch((url, init) => {
      if (url.endsWith('/inspect')) return json(inspection);
      if (url === '/api/staging/drafts' && init?.method === 'POST') return json({ draftId: DRAFT_ID, files: 6, skipped: [] }, 201);
      return json({ drafts: [] });
    });
    renderFlow();
    fireEvent.click(screen.getByLabelText(t('bulk.creditNo')));
    fireEvent.click(screen.getByRole('button', { name: t('archive.mode.drive') }));
    fireEvent.change(screen.getByLabelText(t('gdrive.linkLabel')), { target: { value: LINK } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('gdrive.check') })); });
    await screen.findByRole('heading', { level: 3, name: `${t('gdrive.previewTitle')} Levi collection` });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.organize') })); });
    await waitFor(() => expect(m.push).toHaveBeenCalledWith(`/archive-upload/workbench/${DRAFT_ID}`));
    const create = fetcher.mock.calls.find(([url, init]) => url === '/api/staging/drafts' && init?.method === 'POST')!;
    expect(JSON.parse(create[1]!.body as string)).toEqual({ source: 'google_drive', url: LINK, metadata: { creditRequired: false } });
  });
});

describe('Hebrew', () => {
  it('the drafts lists and the Organize button read in Hebrew', async () => {
    stubFetch(() => json({ drafts: [draft()] }));
    renderDrafts('staff', { ...en, ...HE });
    expect(await screen.findByRole('region', { name: HE['staging.drafts.heading'] })).toBeInTheDocument();
    expect(await screen.findByText('הותחלה על ידי Ruth')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(HE['staging.drafts.continue']) })).toBeInTheDocument();
    cleanup();
    renderDrafts('mine', { ...en, ...HE });
    expect(await screen.findByRole('heading', { level: 2, name: 'העלאות הטיוטה שלי' })).toBeInTheDocument();
    cleanup();
    renderFlow(true, { ...en, ...HE });
    fireEvent.change(screen.getByLabelText(HE['archive.chooseFiles']), { target: { files: [new File(['x'], 'wedding.jpg', { type: 'image/jpeg' })] } });
    expect(screen.getByRole('button', { name: HE['staging.organize'] })).toBeInTheDocument();
  });
});
