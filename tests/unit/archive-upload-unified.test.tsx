import fs from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';

/**
 * One archive upload screen: a Google Drive folder at the top (experts and
 * administrators), files from this device below it, one batch form for both,
 * and never both sources in one submission.
 */

const m = vi.hoisted(() => ({
  push: vi.fn(),
  redirect: vi.fn((to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }); }),
  uploader: null as null | { access: 'expert' | 'window'; profile: { id: string; role: string; email: string; archive_upload_until?: string } },
  volunteer: null as null | { id: string },
  profile: null as null | { email: string },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push, refresh: vi.fn() }), usePathname: () => '/archive-upload', redirect: m.redirect }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars), language: { code: 'en' } }) }));
vi.mock('@/lib/upload/archive-access-server', () => ({ getArchiveUploader: async () => m.uploader }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile, getCurrentVolunteer: async () => m.volunteer }));
vi.mock('@/components/archive-no-access', () => ({ ArchiveNoAccess: () => <p>no access</p> }));
vi.mock('@/components/awaiting-approval', () => ({ AwaitingApproval: () => <p>awaiting approval</p> }));

const { ArchiveUploadFlow } = await import('@/components/archive-upload-flow');
const { default: ArchiveUploadPage } = await import('@/app/archive-upload/page');
const { default: ImportDriveRedirect } = await import('@/app/review/import-drive/page');

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const LINK = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz';
const inspection = {
  folderName: 'Levi collection',
  summary: { items: 4, files: 6, bytes: 3 * 1024 * 1024, skipped: 2 },
  items: [],
  skipped: [
    { path: 'Levi collection/1950s', fileName: 'Notes', mimeType: 'application/vnd.google-apps.document', sizeBytes: null, reasonKey: 'google_workspace_doc' },
    { path: 'Levi collection', fileName: 'song, "live".mp3', mimeType: 'audio/mpeg', sizeBytes: 10, reasonKey: 'unsupported_type' },
  ],
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: data }), { status });

beforeEach(() => { m.push.mockReset(); m.redirect.mockClear(); m.uploader = null; m.volunteer = null; m.profile = null; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderFlow = (expert = true, catalogue: Record<string, string> = en) =>
  render(<MessagesProvider catalogue={catalogue}><ArchiveUploadFlow consentVersion="v1" expert={expert} /></MessagesProvider>);

async function checkFolder() {
  fireEvent.change(screen.getByLabelText(t('gdrive.linkLabel')), { target: { value: LINK } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('gdrive.check') })); });
  return screen.findByRole('heading', { level: 3, name: `${t('gdrive.previewTitle')} Levi collection` });
}

describe('the unified /archive-upload screen', () => {
  it('experts see the Drive section first, with the 3-step overview and a collapsed guide, then the local upload', () => {
    renderFlow();
    const drive = screen.getByRole('region', { name: t('archive.drive.heading') });
    expect(drive).toHaveAttribute('id', 'drive-import');
    const steps = within(drive).getAllByRole('listitem').slice(0, 3).map((li) => li.textContent);
    expect(steps).toEqual([t('archive.drive.step1'), t('archive.drive.step2'), t('archive.drive.step3')]);
    const guide = drive.querySelector('details')!;
    expect(guide).not.toHaveAttribute('open');
    const summary = within(guide).getByText(t('archive.drive.guideSummary'));
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary).toHaveClass('min-h-11');
    for (const key of ['archive.drive.guide.limitSize', 'archive.drive.guide.limitText', 'archive.drive.guide.limitCount', 'archive.drive.guide.keep'] as const) {
      expect(within(guide).getByText(t(key))).toBeInTheDocument();
    }
    const local = screen.getByRole('heading', { level: 2, name: t('archive.local.heading') });
    expect(drive.compareDocumentPosition(local) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One batch form for both: there is exactly one consent box on the page.
    expect(screen.getAllByRole('checkbox', { name: new RegExp(t('bulk.consent').slice(0, 20)) })).toHaveLength(1);
  });

  it('a pending account inside its window keeps the local upload only (the Drive routes refuse it)', () => {
    renderFlow(false);
    expect(screen.queryByRole('region', { name: t('archive.drive.heading') })).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: t('archive.files') })).toBeInTheDocument();
  });

  it('checks a folder: ready items, a named table of skipped files, the CSV, focus on the results', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(inspection)));
    let bom: number[] = [];
    let csv = '';
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn((blob: Blob) => { void blob.arrayBuffer().then((b) => { const bytes = new Uint8Array(b); bom = [...bytes.slice(0, 3)]; csv = new TextDecoder().decode(bytes); }); return 'blob:x'; }),
      revokeObjectURL: vi.fn(),
    }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderFlow();
    const heading = await checkFolder();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText(t('gdrive.ready', { files: 6, items: 4, size: '3.0 MB' }))).toHaveAttribute('role', 'status');
    const table = screen.getByRole('table', { name: t('gdrive.skippedTitle', { count: 2 }) });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([t('gdrive.col.path'), t('gdrive.col.file'), t('gdrive.col.reason')]);
    fireEvent.click(screen.getByRole('button', { name: t('gdrive.reportDownload') }));
    expect(click).toHaveBeenCalled();
    await waitFor(() => expect(csv).not.toBe(''));
    expect(bom).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv).toContain(`"Levi collection","song, ""live"".mp3","${t('gdrive.reason.unsupported_type')}"`);
    click.mockRestore();
  });

  it('with a folder checked, the shared batch form starts the background Drive import', async () => {
    const fetcher = vi.fn(async (url: string) => (url === '/api/staging/drafts' ? json({ drafts: [] }) : url.endsWith('/inspect') ? json(inspection) : json({ batchId: 'b', queued: 6, items: 4 }, 201)));
    // The saved-drafts list loads on its own; only the import calls count here.
    const importCalls = () => fetcher.mock.calls.filter(([url]) => url !== '/api/staging/drafts');
    vi.stubGlobal('fetch', fetcher);
    renderFlow();
    await checkFolder();
    // The batch takes the folder's name; the local-only batch name field is gone.
    expect(screen.getByText(t('archive.drive.batchName'))).toBeInTheDocument();
    expect(screen.queryByLabelText(t('archive.batchName'))).toBeNull();
    const start = screen.getByRole('button', { name: t('gdrive.start', { count: 4 }) });
    expect(start).toHaveAccessibleDescription(t('archive.drive.submitNote'));
    // The batch answers are required here too, and announced.
    fireEvent.click(start);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(importCalls()).toHaveLength(1);
    fireEvent.click(screen.getByLabelText(t('bulk.dateUnknown')));
    fireEvent.click(screen.getByLabelText(t('bulk.creditNo')));
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(t('bulk.consent').slice(0, 20)) }));
    await act(async () => { fireEvent.click(start); });
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/review/upload-status?driveStarted=4'));
    const [url, init] = importCalls()[1] as unknown as [string, RequestInit];
    expect(url).toBe('/api/import/gdrive/start');
    expect(JSON.parse(init.body as string)).toEqual({ url: LINK, periodUnknown: true, creditRequired: false, consentVersion: 'v1' });
  });

  it('never both: a checked folder locks the local picker; clearing it brings it back and keeps the batch answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(inspection)));
    renderFlow();
    fireEvent.change(screen.getByLabelText(t('bulk.datingHint')), { target: { value: '1954' } });
    fireEvent.click(screen.getByLabelText(t('bulk.creditYes')));
    fireEvent.change(await screen.findByLabelText(new RegExp(t('bulk.collector'))), { target: { value: 'Levi' } });
    await checkFolder();
    expect(screen.getByText(t('archive.local.driveActive'))).toHaveAttribute('role', 'status');
    const filePicker = screen.getByLabelText(t('archive.chooseFiles')) as HTMLInputElement;
    expect(filePicker).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: t('archive.drive.clear') }));
    const field = screen.getByLabelText(t('gdrive.linkLabel'));
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field).toHaveValue('');
    expect(screen.queryByText(t('archive.local.driveActive'))).toBeNull();
    expect(screen.getByLabelText(t('archive.chooseFiles'))).toBeEnabled();
    // The answers survived the switch.
    expect(screen.getByLabelText(t('bulk.datingHint'))).toHaveValue('1954');
    expect(screen.getByLabelText(new RegExp(t('bulk.collector')))).toHaveValue('Levi');
    expect(screen.getByLabelText(t('bulk.creditYes'))).toBeChecked();
  });

  it('never both: local files lock the Drive check until they are cleared', async () => {
    renderFlow();
    const picker = screen.getByLabelText(t('archive.chooseFiles'));
    fireEvent.change(picker, { target: { files: [new File(['x'], 'wedding__1.jpg', { type: 'image/jpeg' })] } });
    expect(await screen.findByText(t('archive.drive.localActive'))).toHaveAttribute('role', 'status');
    expect(screen.getByLabelText(t('gdrive.linkLabel'))).toBeDisabled();
    expect(screen.getByRole('button', { name: t('gdrive.check') })).toBeDisabled();
    // The local flow is unchanged: it still offers its own upload.
    expect(screen.getByRole('button', { name: t('archive.upload', { count: 1 }) })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t('archive.clear') }));
    expect(screen.queryByText(t('archive.drive.localActive'))).toBeNull();
    expect(screen.getByLabelText(t('gdrive.linkLabel'))).toBeEnabled();
  });

  it('reads in Hebrew', () => {
    renderFlow(true, { ...en, ...he });
    expect(screen.getByRole('heading', { level: 2, name: (he as Record<string, string>)['archive.drive.heading'] })).toBeInTheDocument();
    expect(screen.getByText('איך להכין את התיקייה, ומה המגבלות')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'או העלאת קבצים מהמחשב הזה' })).toBeInTheDocument();
  });
});

describe('the page and the old address', () => {
  it('/archive-upload keeps its guard and shows the Drive section to experts only', async () => {
    const page = async () => { cleanup(); render(<MessagesProvider catalogue={en}>{await ArchiveUploadPage()}</MessagesProvider>); };
    await page();
    expect(screen.getByText('no access')).toBeInTheDocument();
    m.uploader = { access: 'window', profile: { id: 'p', role: 'pending', email: 'p@example.org', archive_upload_until: '2026-12-31' } };
    await page();
    expect(screen.queryByRole('region', { name: t('archive.drive.heading') })).toBeNull();
    m.uploader = { access: 'expert', profile: { id: 'v', role: 'volunteer', email: 'v@example.org' } };
    await page();
    expect(screen.getByRole('region', { name: t('archive.drive.heading') })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('/review/import-drive redirects experts to /archive-upload#drive-import and keeps its guard', async () => {
    m.volunteer = { id: 'v' };
    await expect(ImportDriveRedirect()).rejects.toMatchObject({ to: '/archive-upload#drive-import' });
    m.volunteer = null;
    m.profile = { email: 'p@example.org' };
    render(<>{await ImportDriveRedirect()}</>);
    expect(screen.getByText('awaiting approval')).toBeInTheDocument();
    m.profile = null;
    await expect(ImportDriveRedirect()).rejects.toMatchObject({ to: '/login' });
  });

  it('/review links straight to the Drive section', () => {
    expect(fs.readFileSync('src/app/review/page.tsx', 'utf8')).toContain('href="/archive-upload#drive-import"');
    expect(fs.readFileSync('src/app/review/upload-status/page.tsx', 'utf8')).toContain('href="/archive-upload#drive-import"');
  });
});
