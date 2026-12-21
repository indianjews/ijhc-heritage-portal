import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveImportFlow } from '@/components/drive-import-flow';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';

/** /review/import-drive: check a folder, see what cannot be imported, download the report, start. */

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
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

beforeEach(() => { push.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderFlow(catalogue: Record<string, string> = en) {
  return render(<MessagesProvider catalogue={catalogue}><DriveImportFlow consentVersion="v1" /></MessagesProvider>);
}

describe('DriveImportFlow', () => {
  it('names its field and refuses a link that is not a Drive folder, without calling the server', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    renderFlow();
    const field = screen.getByLabelText(t('gdrive.linkLabel'));
    expect(field).toHaveAttribute('aria-describedby');
    fireEvent.change(field, { target: { value: 'https://evil.example/drive/folders/1AbCdEfGhIjKl' } });
    fireEvent.click(screen.getByRole('button', { name: t('gdrive.check') }));
    expect(await screen.findByRole('alert')).toHaveTextContent(t('gdrive.err.invalidLink'));
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('shows the server’s plain error for a private folder', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ code: 'not_shared', message: t('gdrive.err.notShared') }, 422)));
    renderFlow();
    fireEvent.change(screen.getByLabelText(t('gdrive.linkLabel')), { target: { value: LINK } });
    fireEvent.click(screen.getByRole('button', { name: t('gdrive.check') }));
    expect(await screen.findByRole('alert')).toHaveTextContent(t('gdrive.err.notShared'));
  });

  it('previews counts and skipped files in a named table, downloads the CSV, then starts in the background', async () => {
    const fetcher = vi.fn(async (url: string) => (url.endsWith('/inspect') ? json(inspection) : json({ batchId: 'b', queued: 6, items: 4 }, 201)));
    vi.stubGlobal('fetch', fetcher);
    let csv = '';
    let bom: number[] = [];
    const created = vi.fn((blob: Blob) => {
      void blob.arrayBuffer().then((buffer) => { const bytes = new Uint8Array(buffer); bom = [...bytes.slice(0, 3)]; csv = new TextDecoder().decode(bytes); });
      return 'blob:report';
    });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderFlow();
    fireEvent.change(screen.getByLabelText(t('gdrive.linkLabel')), { target: { value: LINK } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('gdrive.check') })); });

    const heading = await screen.findByRole('heading', { level: 2 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText(t('gdrive.ready', { files: 6, items: 4, size: '3.0 MB' }))).toHaveAttribute('role', 'status');
    const table = screen.getByRole('table', { name: t('gdrive.skippedTitle', { count: 2 }) });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([t('gdrive.col.path'), t('gdrive.col.file'), t('gdrive.col.reason')]);
    expect(within(table).getByText(t('gdrive.reason.google_workspace_doc'))).toBeInTheDocument();

    const download = screen.getByRole('button', { name: t('gdrive.reportDownload') });
    expect(download).toHaveClass('min-h-11');
    fireEvent.click(download);
    expect(click).toHaveBeenCalled();
    await waitFor(() => expect(csv).not.toBe(''));
    expect(bom).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv).toContain(`"Levi collection","song, ""live"".mp3","${t('gdrive.reason.unsupported_type')}"`);

    // Starting needs the batch answers; the errors are announced.
    const start = screen.getByRole('button', { name: t('gdrive.start', { count: 4 }) });
    fireEvent.click(start);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(fetcher).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText(t('bulk.dateUnknown')));
    fireEvent.click(screen.getByLabelText(t('bulk.creditNo')));
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(t('bulk.consent').slice(0, 20)) }));
    await act(async () => { fireEvent.click(start); });
    await waitFor(() => expect(push).toHaveBeenCalledWith('/review/upload-status?driveStarted=4'));
    const body = JSON.parse((fetcher.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    // The link and the answers only: the server walks the folder again itself.
    expect(body).toEqual({ url: LINK, periodUnknown: true, creditRequired: false, consentVersion: 'v1' });
    expect(start).toHaveAttribute('aria-describedby');
    click.mockRestore();
  });

  it('reads in Hebrew', () => {
    renderFlow({ ...en, ...he });
    expect(screen.getByLabelText('קישור לתיקייה ב-Google Drive')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'בדיקת התיקייה' })).toHaveClass('min-h-11');
  });
});
