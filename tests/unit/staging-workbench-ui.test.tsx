import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { DraftPayload } from '@/lib/staging/client';
import type { DraftMetadata } from '@/lib/staging/schema';
import type { StagingFile, StagingFolder, StagingItem } from '@/lib/staging/tree';

/**
 * The Advanced Upload workbench (PR 2 of 2): three panes over one shared
 * draft, edits through the same pure engine the server uses, a version-checked
 * save with an honest conflict banner, and a publish that loops until nothing
 * remains.
 */

const m = vi.hoisted(() => ({
  push: vi.fn(),
  redirect: vi.fn((to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }); }),
  notFound: vi.fn(() => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { notFound: true }); }),
  volunteer: null as null | { id: string },
  profile: null as null | { id?: string; email: string },
  uploader: null as null | { access: 'window' },
  creator: null as null | string,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: m.push, refresh: vi.fn() }), usePathname: () => '/archive-upload/workbench/x',
  redirect: m.redirect, notFound: m.notFound,
}));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars), language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile, getCurrentVolunteer: async () => m.volunteer }));
vi.mock('@/components/awaiting-approval', () => ({ AwaitingApproval: () => <p>awaiting approval</p> }));
vi.mock('@/components/archive-no-access', () => ({ ArchiveNoAccess: () => <p>no access</p> }));
vi.mock('@/lib/upload/archive-access-server', () => ({ getArchiveUploader: async () => (m.uploader && m.profile ? { ...m.uploader, profile: m.profile } : null) }));
vi.mock('@/lib/staging/server', () => ({ draftCreator: async () => (m.creator === null ? null : { created_by: m.creator }) }));

const { StagingWorkbench } = await import('@/components/staging/workbench');
const { default: WorkbenchPage } = await import('@/app/archive-upload/workbench/[id]/page');

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const HE = he as Record<string, string>;
const ID = '11111111-1111-4111-8111-111111111111';
const COMPLETE: DraftMetadata = { periodUnknown: true, creditRequired: false, consentVersion: 'v1' };

const folder = (over: Partial<StagingFolder> & { id: string; name: string }): StagingFolder =>
  ({ parentId: null, sortOrder: 0, noteText: null, category: null, tags: [], excluded: false, ...over });
const item = (over: Partial<StagingItem> & { id: string; label: string }): StagingItem =>
  ({ folderId: null, sortOrder: 0, noteText: null, category: null, tags: [], excluded: false, publishStatus: null, ...over });
const file = (over: Partial<StagingFile> & { id: string; itemId: string; originalFileName: string }): StagingFile => ({
  role: 'media', originalFolderPath: '', mimeType: 'image/jpeg', sizeBytes: 2048, md5: null, sortOrder: 0,
  storagePath: `staging/${over.id}`, driveFileId: null, copyStatus: 'ready', copyError: null, ...over,
});

/**
 * Levi (note, category documents, tag Wedding)
 *   1950s (note)
 *     Ketubah — 2 pages: an image (ready) and a PDF still copying
 *     Letter  — 1 page, its own note
 *   Duplicates (excluded)
 *     Copy — its file failed to copy
 *   Weddings (empty)
 * Loose photo (at the top level) — a video
 */
function fixture(over: { metadata?: DraftMetadata; copying?: boolean; status?: DraftPayload['draft']['status']; version?: number } = {}): DraftPayload {
  return {
    draft: {
      id: ID, title: 'Levi family papers', source: 'google_drive', status: over.status ?? 'draft', version: over.version ?? 3,
      metadata: over.metadata ?? {}, drive_folder_id: 'drive', drive_skipped: [], published_batch_id: null,
      created_by: 'a', updated_by: 'a', created_at: '2026-12-20T09:00:00Z', updated_at: '2026-12-20T10:00:00Z',
    },
    folders: [
      folder({ id: 'levi', name: 'Levi', noteText: 'Levi family papers', category: 'documents', tags: ['Wedding'] }),
      folder({ id: 's50', name: '1950s', parentId: 'levi', noteText: 'From the 1950s' }),
      folder({ id: 'dup', name: 'Duplicates', parentId: 'levi', sortOrder: 1, excluded: true }),
      folder({ id: 'wed', name: 'Weddings', parentId: 'levi', sortOrder: 2 }),
    ],
    items: [
      item({ id: 'ket', label: 'Ketubah', folderId: 's50' }),
      item({ id: 'let', label: 'Letter', folderId: 's50', sortOrder: 1, noteText: 'A letter' }),
      item({ id: 'cpy', label: 'Copy', folderId: 'dup' }),
      item({ id: 'loose', label: 'Loose photo' }),
    ],
    files: [
      file({ id: 'k1', itemId: 'ket', originalFileName: 'ketubah-1.jpg' }),
      file({ id: 'k2', itemId: 'ket', originalFileName: 'ketubah-2.pdf', mimeType: 'application/pdf', sortOrder: 1, copyStatus: over.copying === false ? 'ready' : 'pending' }),
      file({ id: 'l1', itemId: 'let', originalFileName: 'letter.jpg' }),
      file({ id: 'c1', itemId: 'cpy', originalFileName: 'copy.jpg', copyStatus: 'failed', copyError: 'drive_unavailable' }),
      file({ id: 'v1', itemId: 'loose', originalFileName: 'film.mp4', mimeType: 'video/mp4' }),
    ],
    effective: {},
    vocabulary: {
      categories: ['material_culture', 'documents', 'oral_histories', 'archive_recording'],
      terms: [
        { id: 't1', term: 'Wedding', variants: ['Marriage', 'חתונה'], labels: { he: 'חתונה', en: 'Wedding' } },
        { id: 't2', term: 'Synagogue', variants: ['Shul', 'בית כנסת'] },
        { id: 't3', term: 'Ketubah', variants: ['כתובה'], labels: { he: 'כתובה', en: 'Ketubah' } },
        { id: 't4', term: 'Mumbai', variants: ['Bombay', 'מומבאי'] },
      ],
    },
  };
}

const json = (data: unknown, status = 200, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: data, ...extra }), { status });

interface Server {
  payload: DraftPayload;
  patch: (body: Record<string, unknown>) => Response;
  publish: Response[];
}
let server: Server;
let fetcher: ReturnType<typeof vi.fn>;

function stubServer(payload = fixture()) {
  server = { payload, patch: () => json({ version: 4 }), publish: [] };
  fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (url.endsWith('/preview')) return json({ url: `https://storage.example/${url.split('/').at(-2)}?sig`, expiresIn: 300 });
    if (url.endsWith('/publish')) return server.publish.shift() ?? json({ status: 'published', batchId: 'b', done: 0, failed: 0, remaining: 0 });
    if (method === 'PATCH') return server.patch(JSON.parse(init!.body as string));
    if (method === 'DELETE') return json({ removedObjects: 5 });
    return json(server.payload);
  });
  vi.stubGlobal('fetch', fetcher);
}
const calls = (predicate: (url: string, method: string) => boolean) =>
  fetcher.mock.calls.filter(([url, init]) => predicate(url as string, (init as RequestInit | undefined)?.method ?? 'GET'));

async function renderWorkbench(catalogue: Record<string, string> = en, dir: 'ltr' | 'rtl' = 'ltr') {
  render(<MessagesProvider catalogue={catalogue}><div dir={dir}><StagingWorkbench draftId={ID} consentVersion="v1" /></div></MessagesProvider>);
  await screen.findByRole('textbox', { name: catalogue['staging.workbench.draftTitle'] });
}

const pane = (key: 'tree' | 'preview' | 'details') => screen.getByRole('region', { name: t(`staging.pane.${key}`) });
const treeRow = (name: string) => within(pane('tree')).getByRole('button', { name: new RegExp(`^${name}`) });
const tool = (key: MessageKey) => within(within(pane('tree')).getByRole('group', { name: t('staging.tree.actions') })).getByRole('button', { name: new RegExp(`^${t(key)}`) });
function select(name: string) { fireEvent.click(treeRow(name)); }
function expand(name: string) { fireEvent.click(within(pane('tree')).getByRole('button', { name: t('staging.tree.expand', { name }) })); }
const effective = () => within(pane('details')).getByRole('region', { name: /publish|inherit/ });

beforeEach(() => { m.push.mockReset(); m.redirect.mockClear(); m.notFound.mockClear(); m.volunteer = null; m.profile = null; m.uploader = null; m.creator = null; stubServer(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the page guard', () => {
  it('signed out → sign in; no permission → no access; a bad id → not found', async () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) });
    await expect(WorkbenchPage(params(ID))).rejects.toMatchObject({ to: `/login?next=/archive-upload/workbench/${ID}` });
    m.profile = { id: 'p', email: 'p@example.org' };
    render(<>{await WorkbenchPage(params(ID))}</>);
    expect(screen.getByText('no access')).toBeInTheDocument();
    cleanup();
    m.volunteer = { id: 'v' };
    await expect(WorkbenchPage(params('not-a-uuid'))).rejects.toMatchObject({ notFound: true });
    cleanup();
    render(<MessagesProvider catalogue={en}>{await WorkbenchPage(params(ID))}</MessagesProvider>);
    expect(await screen.findByRole('textbox', { name: t('staging.workbench.draftTitle') })).toHaveValue('Levi family papers');
    // Staff come back to "Draft uploads".
    expect(screen.getByRole('link', { name: t('staging.workbench.back') })).toHaveAttribute('href', '/archive-upload/drafts');
  });

  it('a permitted uploader (0058) opens only a draft they created; anyone else’s is “not found”', async () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) });
    m.profile = { id: 'p', email: 'p@example.org' };
    m.uploader = { access: 'window' };
    m.creator = 'someone-else';
    await expect(WorkbenchPage(params(ID))).rejects.toMatchObject({ notFound: true });
    m.creator = null; // no such draft
    await expect(WorkbenchPage(params(ID))).rejects.toMatchObject({ notFound: true });
    m.creator = 'p';
    render(<MessagesProvider catalogue={en}>{await WorkbenchPage(params(ID))}</MessagesProvider>);
    expect(await screen.findByRole('textbox', { name: t('staging.workbench.draftTitle') })).toHaveValue('Levi family papers');
    // They come back to My Space, and never get a link into /review.
    expect(screen.getByRole('link', { name: t('staging.workbench.backMine') })).toHaveAttribute('href', '/my-space#my-drafts');
    expect(screen.queryByRole('link', { name: t('nav.uploadStatus') })).toBeNull();
  });
});

describe('loading', () => {
  it('without migration 0051 it says so; a missing draft says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ code: 'migration_required', message: 'x' }, 503)));
    render(<MessagesProvider catalogue={en}><StagingWorkbench draftId={ID} consentVersion="v1" /></MessagesProvider>);
    expect(await screen.findByText(t('staging.err.migration'))).toHaveAttribute('role', 'alert');
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async () => json({ code: 'not_found', message: 'x' }, 404)));
    render(<MessagesProvider catalogue={en}><StagingWorkbench draftId={ID} consentVersion="v1" /></MessagesProvider>);
    expect(await screen.findByText(t('staging.err.notFound'))).toHaveAttribute('role', 'alert');
    expect(screen.getByRole('link', { name: t('staging.workbench.back') })).toHaveAttribute('href', '/archive-upload/drafts');
  });
});

describe('the top bar', () => {
  it('title, source, copy progress with Refresh, the report, save state, batch details (incomplete), publish and delete', async () => {
    await renderWorkbench();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText(t('staging.source.drive'))).toBeInTheDocument();
    expect(screen.getByText(t('staging.copyProgress', { ready: 3, total: 5 }))).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: t('staging.refresh') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('staging.report') })).toHaveAttribute('href', `/api/staging/drafts/${ID}/skipped-report`);
    expect(screen.getByText(t('staging.clean'))).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: t('staging.save') })).toBeDisabled();
    expect(screen.getByRole('button', { name: new RegExp(t('staging.batchDetails')) })).toHaveAccessibleDescription(t('staging.incomplete'));
    expect(screen.getByRole('button', { name: t('staging.publish.button') })).toBeEnabled();
    expect(screen.getByRole('button', { name: t('staging.drafts.delete') })).toBeEnabled();
  });

  it('Refresh status picks up copy progress without touching edits or the version', async () => {
    await renderWorkbench();
    fireEvent.change(screen.getByRole('textbox', { name: t('staging.workbench.draftTitle') }), { target: { value: 'Levi papers' } });
    server.payload = fixture({ copying: false, version: 9 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.refresh') })); });
    expect(await screen.findByText(t('staging.copyDone', { ready: 4, total: 5 }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('staging.refresh') })).toBeNull();
    expect(screen.getByRole('textbox', { name: t('staging.workbench.draftTitle') })).toHaveValue('Levi papers');
    expect(screen.getByText(t('staging.dirty'))).toBeInTheDocument();
  });

  it('polls politely while files copy, and pauses while the page is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await renderWorkbench();
    const reads = () => calls((url, method) => url === `/api/staging/drafts/${ID}` && method === 'GET').length;
    const before = reads();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => { vi.advanceTimersByTime(16_000); });
    expect(reads()).toBe(before);
    visibility.mockReturnValue('visible');
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(reads()).toBe(before + 1);
    visibility.mockRestore();
  });

  it('unsaved edits: leaving asks first, and the browser warns before unload', async () => {
    await renderWorkbench();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: t('staging.workbench.draftTitle') }), { target: { value: 'Levi papers' } });
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole('link', { name: t('staging.workbench.back') }));
    expect(confirm).toHaveBeenCalledWith(t('staging.leaveConfirm'));
    confirm.mockRestore();
  });
});

describe('editing in three panes', () => {
  it('the details pane edits the note, category and tags, and the effective preview follows live', async () => {
    await renderWorkbench();
    expand('1950s');
    select('Letter');
    const details = pane('details');
    expect(within(details).getByRole('navigation', { name: t('staging.preview.breadcrumb') })).toHaveTextContent('Levi / 1950s / Letter');
    const note = within(details).getByRole('textbox', { name: t('staging.details.itemNote') });
    expect(note).toHaveAttribute('dir', 'auto');
    expect(note).toHaveAccessibleDescription(t('staging.details.itemNoteHint'));
    let shown = within(effective());
    expect(shown.getByText('Levi family papers From the 1950s A letter')).toBeInTheDocument();
    expect(shown.getByText(t('category.documents'))).toBeInTheDocument();
    expect(shown.getByText(t('staging.effective.fromFolder', { name: 'Levi' }))).toBeInTheDocument();
    expect(shown.getByText('Wedding')).toBeInTheDocument();
    expect(shown.getByText(t('staging.effective.included'))).toBeInTheDocument();

    fireEvent.change(note, { target: { value: 'A letter from Bombay' } });
    fireEvent.change(within(details).getByRole('combobox', { name: t('staging.details.category') }), { target: { value: 'material_culture' } });
    // Tags: a suggestion found by any spelling is kept by its preferred one.
    const tags = within(details).getByRole('combobox', { name: t('staging.details.searchTags') });
    fireEvent.change(tags, { target: { value: 'shul' } });
    fireEvent.click(await within(details).findByRole('option', { name: /Synagogue/ }));
    expect(tags).toHaveValue('');

    shown = within(effective());
    expect(shown.getByText('Levi family papers From the 1950s A letter from Bombay')).toBeInTheDocument();
    expect(shown.getByText(t('category.material_culture'))).toBeInTheDocument();
    expect(shown.getByText(t('staging.effective.setHere'))).toBeInTheDocument();
    expect(shown.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Wedding', 'Synagogue']);
    expect(screen.getByText(t('staging.dirty'))).toBeInTheDocument();
    // The chip can be removed again by its own named button.
    fireEvent.click(within(details).getByRole('button', { name: t('staging.details.removeTag', { tag: 'Synagogue' }) }));
    expect(within(effective()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Wedding']);
  });

  it('a folder explains inheritance; "Inherit" clears its own category', async () => {
    await renderWorkbench();
    select('Levi');
    const details = pane('details');
    expect(within(details).getByRole('textbox', { name: t('staging.details.folderNote') })).toHaveAccessibleDescription(t('staging.details.folderNoteHint'));
    const category = within(details).getByRole('combobox', { name: t('staging.details.category') });
    // A top folder: nothing above it to inherit; "None (AI will decide)" is a choice of its own.
    expect(within(category).getAllByRole('option').map((o) => o.textContent).slice(0, 2)).toEqual([t('staging.details.inheritNothing'), t('staging.details.aiDecides')]);
    fireEvent.change(category, { target: { value: '' } });
    expect(within(effective()).getByText(t('staging.effective.noCategory'))).toBeInTheDocument();
  });

  it('exclusion cascades: an item in an excluded folder says so, dimmed in the tree, and restoring the folder includes it', async () => {
    await renderWorkbench();
    expand('Duplicates');
    expect(treeRow('Copy')).toHaveAccessibleName(new RegExp(t('staging.tree.excludedByFolder')));
    expect(treeRow('Duplicates')).toHaveAccessibleName(new RegExp(t('staging.tree.excluded')));
    select('Copy');
    expect(within(pane('details')).getByText(t('staging.details.excludedByFolder', { name: 'Duplicates' }))).toBeInTheDocument();
    expect(within(effective()).getByText(t('staging.effective.excludedBy', { name: 'Duplicates' }))).toBeInTheDocument();
    select('Duplicates');
    fireEvent.click(tool('staging.tree.restore'));
    select('Copy');
    expect(within(effective()).getByText(t('staging.effective.included'))).toBeInTheDocument();
    // And excluding an item directly says it is excluded (not by a folder).
    fireEvent.click(within(pane('details')).getByRole('checkbox', { name: t('staging.details.excludeItem') }));
    expect(within(effective()).getByText(t('staging.effective.excluded'))).toBeInTheDocument();
    expect(treeRow('Copy')).toHaveAccessibleName(new RegExp(`${t('staging.tree.excluded')}\\)`));
  });
});

describe('tree operations', () => {
  it('create, rename and delete a folder; a folder with contents cannot be deleted', async () => {
    await renderWorkbench();
    fireEvent.click(tool('staging.tree.newFolder'));
    const naming = screen.getByRole('dialog', { name: t('staging.tree.newFolderTitle') });
    fireEvent.change(within(naming).getByRole('textbox', { name: t('staging.tree.folderName') }), { target: { value: 'Synagogue' } });
    fireEvent.click(within(naming).getByRole('button', { name: t('staging.dialog.ok') }));
    expect(treeRow('Synagogue')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(tool('staging.tree.rename'));
    const renaming = screen.getByRole('dialog', { name: t('staging.tree.renameTitle', { name: 'Synagogue' }) });
    fireEvent.change(within(renaming).getByRole('textbox'), { target: { value: 'Synagogues' } });
    fireEvent.click(within(renaming).getByRole('button', { name: t('staging.dialog.ok') }));
    expect(treeRow('Synagogues')).toBeInTheDocument();

    fireEvent.click(tool('staging.tree.deleteFolder'));
    const asking = screen.getByRole('alertdialog', { name: t('staging.tree.deleteTitle', { name: 'Synagogues' }) });
    expect(within(asking).getByRole('button', { name: t('staging.dialog.cancel') })).toHaveFocus();
    fireEvent.click(within(asking).getByRole('button', { name: t('staging.tree.deleteFolder') }));
    expect(within(pane('tree')).queryByRole('button', { name: /^Synagogues/ })).toBeNull();

    select('Levi');
    expect(tool('staging.tree.deleteFolder')).toBeDisabled();
    expect(tool('staging.tree.deleteFolder')).toHaveAccessibleDescription(t('staging.tree.notEmpty'));
  });

  it('move is cycle-safe: the folder itself and everything inside it cannot be chosen', async () => {
    await renderWorkbench();
    select('Levi');
    fireEvent.click(tool('staging.tree.move'));
    const moving = screen.getByRole('dialog', { name: t('staging.move.title', { name: 'Levi' }) });
    const option = (name: string) => within(moving).getByRole('radio', { name: new RegExp(`^${name}`) });
    expect(option('Levi')).toBeDisabled();
    expect(option('1950s')).toBeDisabled();
    expect(option('Weddings')).toBeDisabled();
    expect(within(moving).getByRole('button', { name: t('staging.move.submit') })).toBeDisabled();
    fireEvent.click(within(moving).getByRole('button', { name: t('staging.dialog.cancel') }));

    // An item can go anywhere: Loose photo into Weddings.
    select('Loose photo');
    fireEvent.click(tool('staging.tree.move'));
    const second = screen.getByRole('dialog', { name: t('staging.move.title', { name: 'Loose photo' }) });
    fireEvent.click(within(second).getByRole('radio', { name: /^Weddings/ }));
    fireEvent.click(within(second).getByRole('button', { name: t('staging.move.submit') }));
    expand('Weddings');
    const weddings = within(pane('tree')).getByRole('button', { name: t('staging.tree.collapse', { name: 'Weddings' }) });
    expect(within(document.getElementById(weddings.getAttribute('aria-controls')!)!).getByRole('button', { name: /^Loose photo/ })).toBeInTheDocument();
  });

  it('no Move up / Move down: item order has no meaning here', async () => {
    await renderWorkbench();
    expand('1950s');
    select('Ketubah');
    expect(within(pane('tree')).queryByRole('button', { name: /Move up|Move down/ })).toBeNull();
    expect(within(pane('tree')).getByRole('group', { name: t('staging.tree.actions') }).textContent).not.toMatch(/up|down/i);
  });

  it('merges checked items, and splits a multi-page item (asking first when it has details)', async () => {
    await renderWorkbench();
    expand('1950s');
    fireEvent.click(screen.getByRole('checkbox', { name: t('staging.tree.check', { name: 'Ketubah' }) }));
    expect(screen.queryByRole('region', { name: t('staging.tree.mergeBar') })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: t('staging.tree.check', { name: 'Letter' }) }));
    const bar = screen.getByRole('region', { name: t('staging.tree.mergeBar') });
    fireEvent.click(within(bar).getByRole('button', { name: t('staging.tree.merge', { count: 2 }) }));
    expect(screen.queryByRole('region', { name: t('staging.tree.mergeBar') })).toBeNull();
    expect(within(pane('tree')).queryByRole('button', { name: /^Letter/ })).toBeNull();
    expect(treeRow('Ketubah')).toHaveAccessibleName(new RegExp(t('staging.tree.pages', { count: 3 })));

    // The merged item kept Letter's note, so splitting asks first.
    select('Ketubah');
    fireEvent.click(tool('staging.tree.split'));
    const asking = screen.getByRole('dialog', { name: t('staging.tree.splitTitle', { name: 'Ketubah' }) });
    expect(asking).toHaveTextContent(t('staging.tree.splitBody', { count: 3 }));
    fireEvent.click(within(asking).getByRole('button', { name: t('staging.tree.split') }));
    expect(within(pane('tree')).getAllByRole('button', { name: /^Ketubah|^ketubah|^letter/i }).length).toBe(3);
  });

  it('a plain multi-page item splits at once', async () => {
    await renderWorkbench();
    expand('1950s');
    select('Ketubah');
    fireEvent.click(tool('staging.tree.split'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(pane('tree')).queryByRole('button', { name: new RegExp(t('staging.tree.pages', { count: 2 })) })).toBeNull();
  });
});

describe('the preview', () => {
  it('pages through a signed Storage URL, says when a page is still copying, and reorders pages', async () => {
    await renderWorkbench();
    expand('1950s');
    select('Ketubah');
    const preview = pane('preview');
    expect(within(preview).getByText(t('staging.preview.page', { page: 1, count: 2 }))).toHaveAttribute('role', 'status');
    const image = await within(preview).findByRole('img', { name: 'ketubah-1.jpg' });
    expect(image).toHaveAttribute('src', 'https://storage.example/k1?sig');
    expect(within(preview).getByRole('link', { name: new RegExp(t('staging.preview.open')) })).toHaveAttribute('target', '_blank');
    expect(calls((url) => url === `/api/staging/drafts/${ID}/files/k1/preview`)).toHaveLength(1);
    // Never Google Drive.
    expect(calls((url) => url.includes('google'))).toHaveLength(0);

    fireEvent.click(within(preview).getByRole('button', { name: t('staging.preview.next') }));
    expect(within(preview).getByText(t('staging.preview.copyingDrive'))).toBeInTheDocument();
    expect(within(preview).getByRole('button', { name: /^2/ })).toHaveAttribute('aria-pressed', 'true');
    // The page still copying never asked for a URL.
    expect(calls((url) => url.includes('/files/k2/'))).toHaveLength(0);

    fireEvent.click(within(preview).getByRole('button', { name: t('staging.preview.pageEarlier') }));
    expect(within(preview).getByText(t('staging.preview.page', { page: 1, count: 2 }))).toBeInTheDocument();
    expect(screen.getByText(t('staging.dirty'))).toBeInTheDocument();

    // Back to the image page: the URL is cached until it nears expiry.
    select('Letter');
    select('Ketubah');
    fireEvent.click(within(pane('preview')).getByRole('button', { name: /^2/ }));
    await within(pane('preview')).findByRole('img', { name: 'ketubah-1.jpg' });
    expect(calls((url) => url.includes('/files/k1/preview'))).toHaveLength(1);
  });

  it('a failed copy says why in plain language; a video plays with controls; a folder shows its counts', async () => {
    await renderWorkbench();
    expand('Duplicates');
    select('Copy');
    expect(within(pane('preview')).getByText(t('gdrive.reason.drive_unavailable'))).toBeInTheDocument();
    select('Loose photo');
    await waitFor(() => expect(pane('preview').querySelector('video')).not.toBeNull());
    const video = pane('preview').querySelector('video')!;
    expect(video).toHaveAttribute('controls');
    expect(video).toHaveAttribute('aria-label', 'film.mp4');
    select('Levi');
    const preview = pane('preview');
    expect(within(preview).getByRole('heading', { level: 2, name: 'Levi' })).toBeInTheDocument();
    const count = (key: MessageKey) => within(preview).getByText(t(key)).nextElementSibling!.textContent;
    expect(count('staging.preview.subfolders')).toBe('3');
    expect(count('staging.preview.included')).toBe('2');
    expect(count('staging.preview.excludedItems')).toBe('1');
    expect(count('staging.preview.copyingFiles')).toBe('1');
    expect(count('staging.preview.failedFiles')).toBe('1');
  });
});

describe('saving', () => {
  it('saves every edit with the version it started from, then reloads', async () => {
    let sent: Record<string, unknown> = {};
    await renderWorkbench();
    server.patch = (body) => { sent = body; return json({ version: 4 }); };
    fireEvent.change(screen.getByRole('textbox', { name: t('staging.workbench.draftTitle') }), { target: { value: 'Levi papers' } });
    select('Levi');
    fireEvent.change(within(pane('details')).getByRole('textbox', { name: t('staging.details.folderNote') }), { target: { value: 'Papers' } });
    fireEvent.change(within(pane('details')).getByRole('textbox', { name: t('staging.details.folderNote') }), { target: { value: 'Papers of the Levi family' } });
    server.payload = fixture({ version: 4 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.save') })); });
    expect(await screen.findByText(t('staging.saved'))).toHaveAttribute('role', 'status');
    expect(sent).toEqual({
      expectedVersion: 3, title: 'Levi papers',
      // Typing is one edit, not one per keystroke.
      operations: [{ op: 'updateFolder', id: 'levi', noteText: 'Papers of the Levi family' }],
    });
    expect(screen.getByText(t('staging.clean'))).toBeInTheDocument();
  });

  it('409: an alert names who saved last, warns about unsaved edits, and reloads the latest version', async () => {
    await renderWorkbench();
    server.patch = () => json({ code: 'version_conflict', message: t('staging.err.conflict') }, 409, {
      current: { version: 5, status: 'draft', updatedAt: '2026-12-21T08:30:00Z', updatedBy: { id: 'b', name: 'Sarah Levi' } },
    });
    fireEvent.change(screen.getByRole('textbox', { name: t('staging.workbench.draftTitle') }), { target: { value: 'Mine' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.save') })); });
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(t('staging.conflict.title'));
    expect(banner).toHaveTextContent(t('staging.conflict.body', { name: 'Sarah Levi' }));
    expect(banner.querySelector('time')).toHaveAttribute('dateTime', '2026-12-21T08:30:00Z');
    expect(banner).toHaveTextContent(t('staging.conflict.unsaved'));
    // Nothing more can be edited over a stale version.
    expect(screen.getByRole('textbox', { name: t('staging.workbench.draftTitle') })).toBeDisabled();
    expect(screen.getByRole('button', { name: t('staging.publish.button') })).toBeDisabled();
    server.payload = { ...fixture({ version: 5 }), draft: { ...fixture().draft, version: 5, title: 'Their title' } };
    await act(async () => { fireEvent.click(within(banner).getByRole('button', { name: t('staging.conflict.reloadDiscard') })); });
    await waitFor(() => expect(screen.queryByText(t('staging.conflict.title'))).toBeNull());
    expect(screen.getByRole('textbox', { name: t('staging.workbench.draftTitle') })).toHaveValue('Their title');
    expect(screen.getByText(t('staging.clean'))).toBeInTheDocument();
  });

  it('a blank name cannot be submitted', async () => {
    await renderWorkbench();
    select('Levi');
    fireEvent.click(tool('staging.tree.rename'));
    const renaming = screen.getByRole('dialog');
    fireEvent.change(within(renaming).getByRole('textbox'), { target: { value: '   ' } });
    expect(within(renaming).getByRole('button', { name: t('staging.dialog.ok') })).toBeDisabled();
  });
});

describe('publishing', () => {
  it('is blocked, and says why, while batch details are missing or files are still copying', async () => {
    await renderWorkbench();
    fireEvent.click(screen.getByRole('button', { name: t('staging.publish.button') }));
    const dialog = screen.getByRole('dialog', { name: t('staging.publish.title') });
    expect(dialog).toHaveTextContent(t('staging.publish.summary', { included: 3, excluded: 1 }));
    const reasons = within(dialog).getByRole('alert');
    expect(reasons).toHaveTextContent(t('staging.publish.missingDetails'));
    expect(reasons).toHaveTextContent(t('staging.publish.copying', { count: 1 }));
    expect(within(dialog).getByRole('button', { name: t('staging.publish.confirm', { count: 3 }) })).toBeDisabled();
    // The batch details are one click away.
    fireEvent.click(within(dialog).getByRole('button', { name: t('staging.batchDetails') }));
    expect(screen.getByRole('dialog', { name: t('staging.batch.title') })).toBeInTheDocument();
  });

  it('unsaved edits must be saved first', async () => {
    stubServer(fixture({ metadata: COMPLETE, copying: false }));
    await renderWorkbench();
    fireEvent.change(screen.getByRole('textbox', { name: t('staging.workbench.draftTitle') }), { target: { value: 'New' } });
    fireEvent.click(screen.getByRole('button', { name: t('staging.publish.button') }));
    const dialog = screen.getByRole('dialog', { name: t('staging.publish.title') });
    expect(dialog).toHaveTextContent(t('staging.publish.saveFirst'));
    expect(within(dialog).getByRole('button', { name: t('staging.publish.confirm', { count: 3 }) })).toBeDisabled();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: t('staging.save') })); });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: t('staging.publish.confirm', { count: 3 }) })).toBeEnabled());
  });

  it('loops until nothing remains, with live progress, then links to the upload status', async () => {
    stubServer(fixture({ metadata: COMPLETE, copying: false }));
    await renderWorkbench();
    server.publish = [
      json({ status: 'publishing', batchId: 'b', done: 1, failed: 0, remaining: 2 }),
      json({ status: 'publishing', batchId: 'b', done: 2, failed: 0, remaining: 1 }),
      json({ status: 'published', batchId: 'b', done: 3, failed: 0, remaining: 0 }),
    ];
    fireEvent.click(screen.getByRole('button', { name: t('staging.publish.button') }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.publish.confirm', { count: 3 }) })); });
    expect(await screen.findByText(t('staging.publish.done', { count: 3 }))).toBeInTheDocument();
    const posts = calls((url) => url.endsWith('/publish'));
    expect(posts).toHaveLength(3);
    for (const [, init] of posts) expect(JSON.parse((init as RequestInit).body as string)).toEqual({ expectedVersion: 3 });
    expect(screen.getByRole('link', { name: t('nav.uploadStatus') })).toHaveAttribute('href', '/review/upload-status');
  });

  it('a partial failure lists the failed items and retries them', async () => {
    stubServer(fixture({ metadata: COMPLETE, copying: false }));
    await renderWorkbench();
    server.publish = [json({ status: 'failed', batchId: 'b', done: 2, failed: 1, remaining: 0 })];
    const failedPayload = fixture({ metadata: COMPLETE, copying: false, status: 'failed' });
    failedPayload.items = failedPayload.items.map((i) => (i.id === 'let' ? { ...i, publishStatus: 'failed' } : i));
    server.payload = failedPayload;
    fireEvent.click(screen.getByRole('button', { name: t('staging.publish.button') }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.publish.confirm', { count: 3 }) })); });
    const alert = await screen.findByText(t('staging.publish.partial', { done: 2, failed: 1 }));
    const box = alert.closest('[role="alert"]') as HTMLElement;
    expect(within(box).getByRole('listitem')).toHaveTextContent('Letter');
    server.publish = [json({ status: 'published', batchId: 'b', done: 3, failed: 0, remaining: 0 })];
    await act(async () => { fireEvent.click(within(box).getByRole('button', { name: t('staging.publish.retryFailed') })); });
    expect(await screen.findByText(t('staging.publish.done', { count: 3 }))).toBeInTheDocument();
  });

  it('copies still pending on the server (409) are announced, not hidden', async () => {
    stubServer(fixture({ metadata: COMPLETE, copying: false }));
    await renderWorkbench();
    server.publish = [json({ code: 'copies_pending', message: t('staging.err.copiesPending') }, 409)];
    fireEvent.click(screen.getByRole('button', { name: t('staging.publish.button') }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('staging.publish.confirm', { count: 3 }) })); });
    expect(await screen.findByText(t('staging.err.copiesPending'))).toHaveAttribute('role', 'alert');
  });
});

describe('deleting the draft', () => {
  it('asks first, deletes, and returns to Draft uploads', async () => {
    await renderWorkbench();
    fireEvent.click(screen.getByRole('button', { name: t('staging.drafts.delete') }));
    const dialog = screen.getByRole('alertdialog', { name: t('staging.delete.title', { title: 'Levi family papers' }) });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: t('staging.delete.confirm') })); });
    expect(calls((_url, method) => method === 'DELETE')).toHaveLength(1);
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/archive-upload/drafts'));
  });
});

describe('layout and language', () => {
  it('on narrow screens a named group of pressed buttons picks the pane (no claimed tab pattern)', async () => {
    await renderWorkbench();
    const group = screen.getByRole('group', { name: t('staging.panes') });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual([t('staging.pane.tree'), t('staging.pane.preview'), t('staging.pane.details')]);
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(buttons[2]);
    expect(buttons[2]).toHaveAttribute('aria-pressed', 'true');
    expect(pane('tree')).toHaveClass('hidden');
    expect(pane('details')).not.toHaveClass('hidden');
    expect(document.querySelector('[role="tab"], [role="tablist"], [role="tree"], [role="menu"]')).toBeNull();
  });

  it('reads in Hebrew', async () => {
    await renderWorkbench({ ...en, ...HE });
    expect(screen.getByRole('heading', { level: 1, name: HE['staging.workbench.title'] })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: HE['staging.pane.tree'] })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: HE['staging.publish.button'] })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: HE['staging.save'] })).toBeInTheDocument();
  });
});

// ── PR #51: the three panes upgraded ─────────────────────────────────────────
const HEB = { ...en, ...(he as Record<string, string>) };
// Panes by their names in the catalogue on screen (Hebrew tests render Hebrew names).
let ui: Record<string, string> = en;
const paneIn = (key: 'tree' | 'preview' | 'details') => screen.getByRole('region', { name: ui[`staging.pane.${key}`] });
const row = (name: string) => within(paneIn('tree')).getByRole('button', { name: new RegExp(`^${name}`) });
const key = (target: Element, k: string) => fireEvent.keyDown(target, { key: k });

describe('pane 1: folders and items by keyboard', () => {
  beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); ui = en; });

  it.each([['ltr', 'ArrowLeft', 'ArrowRight'], ['rtl', 'ArrowRight', 'ArrowLeft']] as const)('%s: ↓ next, ↑ stops at a folder’s first item, toward the folder closes it, away opens it', async (dir, toward, away) => {
    ui = dir === 'rtl' ? HEB : en;
    await renderWorkbench(ui, dir);
    const tr = (k: MessageKey, v?: Record<string, string>) => format((dir === 'rtl' ? HEB : en)[k], v);
    fireEvent.click(within(paneIn('tree')).getByRole('button', { name: tr('staging.tree.expand', { name: '1950s' }) }));
    row('Ketubah').focus();
    fireEvent.click(row('Ketubah'));
    // ↑ on the first item in 1950s: stays.
    key(row('Ketubah'), 'ArrowUp');
    expect(row('Ketubah')).toHaveFocus();
    expect(row('Ketubah')).toHaveAttribute('aria-pressed', 'true');
    // ↓: the next row is focused, selected, shown, and scrolled into view.
    key(row('Ketubah'), 'ArrowDown');
    await waitFor(() => expect(row('Letter')).toHaveFocus());
    expect(row('Letter')).toHaveAttribute('aria-pressed', 'true');
    expect(within(paneIn('preview')).getByRole('heading', { level: 2 })).toHaveTextContent('Letter');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    // Toward the folder: 1950s closes and its row is focused and selected.
    key(row('Letter'), toward);
    await waitFor(() => expect(row('1950s')).toHaveFocus());
    expect(within(paneIn('tree')).getByRole('button', { name: tr('staging.tree.expand', { name: '1950s' }) })).toHaveAttribute('aria-expanded', 'false');
    expect(within(paneIn('tree')).queryByRole('button', { name: /^Letter/ })).toBeNull();
    // Away from it: opens and goes straight to its first item.
    key(row('1950s'), away);
    await waitFor(() => expect(row('Ketubah')).toHaveFocus());
    expect(row('Ketubah')).toHaveAttribute('aria-pressed', 'true');
  });

  it('on a folder row ↑ and ↓ move normally across folders; at the end ↓ stays', async () => {
    await renderWorkbench();
    row('1950s').focus();
    key(row('1950s'), 'ArrowUp');
    await waitFor(() => expect(row('Levi')).toHaveFocus());
    row('Loose photo').focus();
    key(row('Loose photo'), 'ArrowDown');
    expect(row('Loose photo')).toHaveFocus();
  });

  it('never takes the arrow keys from a field: the note, a checkbox, the tag box', async () => {
    await renderWorkbench();
    expand('1950s');
    select('Letter');
    const note = within(pane('details')).getByRole('textbox', { name: t('staging.details.itemNote') });
    key(note, 'ArrowDown'); key(note, 'ArrowUp');
    const box = screen.getByRole('checkbox', { name: t('staging.tree.check', { name: 'Letter' }) });
    key(box, 'ArrowDown');
    const tags = within(pane('details')).getByRole('combobox', { name: t('staging.details.searchTags') });
    key(tags, 'ArrowDown'); key(tags, 'ArrowLeft');
    expect(row('Letter')).toHaveAttribute('aria-pressed', 'true');
    expect(row('Ketubah')).toHaveAttribute('aria-pressed', 'false');
  });

  it('each pane is its own scrolling box on wide screens (sticky, viewport-high); one pane at a time below', async () => {
    await renderWorkbench();
    for (const which of ['tree', 'preview', 'details'] as const) {
      const box = pane(which);
      expect(box.className).toMatch(/lg:overflow-y-auto/);
      expect(box.className).toMatch(/lg:sticky/);
      expect(box.className).toMatch(/lg:max-h-\[calc\(100dvh-2rem\)\]/);
    }
    expect(pane('preview').className).toMatch(/hidden lg:block/);
    expect(screen.getByText(t('staging.tree.keysHint'))).toBeInTheDocument();
  });
});

describe('pane 2: an enlarged view of any page', () => {
  it('an image: the Enlarge button opens a wide dialog; Escape closes it and focus returns', async () => {
    await renderWorkbench();
    expand('1950s');
    select('Ketubah');
    await within(pane('preview')).findByRole('img', { name: 'ketubah-1.jpg' });
    const enlarge = within(pane('preview')).getByRole('button', { name: t('staging.preview.enlargeNamed', { name: 'ketubah-1.jpg' }) });
    expect(enlarge).toHaveAttribute('title', t('staging.preview.enlarge'));
    expect(enlarge.className).toMatch(/min-h-11/);
    enlarge.focus();
    fireEvent.click(enlarge);
    const dialog = screen.getByRole('dialog', { name: 'ketubah-1.jpg' });
    expect(dialog).toHaveAttribute('data-modal-size', 'wide');
    expect(within(dialog).getByRole('img', { name: 'ketubah-1.jpg' }).className).toMatch(/max-h-\[80dvh\]/);
    expect(within(dialog).getByRole('button', { name: t('staging.preview.closeLarge') })).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(enlarge).toHaveFocus());
  });

  it('a video: a double-click enlarges it with its controls; a single click does not', async () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    await renderWorkbench();
    select('Loose photo');
    const video = await waitFor(() => { const found = pane('preview').querySelector('video'); expect(found).not.toBeNull(); return found as HTMLVideoElement; });
    expect(video).toHaveAttribute('controls');
    fireEvent.click(video);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.doubleClick(video);
    const dialog = screen.getByRole('dialog', { name: 'film.mp4' });
    expect(dialog.querySelector('video[controls]')).not.toBeNull();
    expect(pause).toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    // The button works for videos too (keyboard and touch).
    fireEvent.click(within(pane('preview')).getByRole('button', { name: t('staging.preview.enlargeNamed', { name: 'film.mp4' }) }));
    expect(screen.getByRole('dialog', { name: 'film.mp4' })).toBeInTheDocument();
    pause.mockRestore();
  });
});

describe('pane 3: category', () => {
  it('the inherit choice names the parent’s category beside the “/”; “None (AI will decide)” is its own choice', async () => {
    await renderWorkbench();
    expand('1950s');
    select('Letter');
    const details = pane('details');
    const category = within(details).getByRole('combobox', { name: t('staging.details.category') });
    const options = within(category).getAllByRole('option').map((o) => o.textContent);
    expect(options[0]).toBe(t('staging.details.inheritFrom', { category: t('category.documents') }));
    expect(options[0]).not.toContain(t('staging.effective.noCategory'));
    expect(options[1]).toBe(t('staging.details.aiDecides'));
    expect(category).toHaveAccessibleDescription(t('staging.details.inheritFolder', { name: 'Levi' }));
    fireEvent.change(category, { target: { value: 'ai_decides' } });
    const shown = within(effective());
    expect(shown.getByText(t('staging.details.aiDecides'))).toBeInTheDocument();
    expect(shown.getByText(t('staging.effective.setHere'))).toBeInTheDocument();
  });

  it('in Hebrew: “ירושה מהתיקייה שמעל / <parent>” and a separate “ללא (ה-AI יחליט)”', async () => {
    ui = HEB;
    await renderWorkbench(HEB, 'rtl');
    fireEvent.click(within(paneIn('tree')).getByRole('button', { name: format(HEB['staging.tree.expand'], { name: '1950s' }) }));
    fireEvent.click(row('Letter'));
    const category = within(paneIn('details')).getByRole('combobox', { name: HEB['staging.details.category'] });
    ui = en;
    const options = within(category).getAllByRole('option').map((o) => o.textContent);
    expect(options[0]).toBe(`ירושה מהתיקייה שמעל / ${HEB['category.documents']}`);
    expect(options[1]).toBe('ללא (ה-AI יחליט)');
  });
});

describe('pane 3: tags in any words, with similar tags in Hebrew and English', () => {
  afterEach(() => { ui = en; });
  async function tagBox(catalogue: Record<string, string> = en, dir: 'ltr' | 'rtl' = 'ltr') {
    ui = catalogue;
    await renderWorkbench(catalogue, dir);
    fireEvent.click(within(paneIn('tree')).getByRole('button', { name: format(catalogue['staging.tree.expand'], { name: '1950s' }) }));
    fireEvent.click(row('Letter'));
    return within(paneIn('details')).getByRole('combobox', { name: catalogue['staging.details.searchTags'] });
  }
  const chips = () => within(paneIn('details')).queryAllByRole('listitem').filter((li) => li.querySelector('button')).map((li) => li.textContent);

  it('Hebrew: “חתונה” finds Wedding (shown in both languages) and the related Ketubah; a click adds it', async () => {
    const box = await tagBox(HEB, 'rtl');
    fireEvent.change(box, { target: { value: 'חתונה' } });
    await screen.findByRole('option', { name: /Wedding/ });
    const list = screen.getByRole('listbox', { name: HEB['staging.details.suggestions'] });
    const names = within(list).getAllByRole('option').map((o) => o.textContent);
    expect(names[0]).toBe('חתונה · Wedding');
    expect(names.some((n) => n?.startsWith('כתובה · Ketubah'))).toBe(true);
    expect(box).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(within(list).getAllByRole('option')[0]);
    expect(chips()).toContain('Wedding');
    expect(box).toHaveValue('');
  });

  it('English: “bride” brings the related Wedding and Ketubah; ↓ and Enter add the highlighted one', async () => {
    const box = await tagBox();
    fireEvent.change(box, { target: { value: 'bride' } });
    await screen.findByRole('option', { name: /Wedding/ });
    const list = screen.getByRole('listbox', { name: t('staging.details.suggestions') });
    const offered = within(list).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(offered.some((o) => o.includes('Wedding'))).toBe(true);
    expect(offered.some((o) => o.includes('Ketubah'))).toBe(true);
    key(box, 'ArrowDown');
    const first = within(list).getAllByRole('option')[0];
    expect(box).toHaveAttribute('aria-activedescendant', first.id);
    expect(first).toHaveAttribute('aria-selected', 'true');
    key(box, 'Enter');
    expect(chips()).toHaveLength(1);
    // The arrow keys stayed in the field: the tree selection did not move.
    expect(row('Letter')).toHaveAttribute('aria-pressed', 'true');
  });

  it('a typo or another spelling still finds the term (“weding”, “Bombay” → Mumbai)', async () => {
    const box = await tagBox();
    fireEvent.change(box, { target: { value: 'weding' } });
    expect(await screen.findByRole('option', { name: /Wedding/ })).toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'Bombay' } });
    expect(await screen.findByRole('option', { name: /Mumbai/ })).toBeInTheDocument();
  });

  it('any free text: “Add … as a new tag”, Enter or the Add button', async () => {
    const box = await tagBox();
    fireEvent.change(box, { target: { value: 'Mehndi night' } });
    expect(await screen.findByRole('option', { name: t('staging.details.addNew', { text: 'Mehndi night' }) })).toBeInTheDocument();
    key(box, 'Enter');
    expect(chips()).toEqual(['Mehndi night']);
    fireEvent.change(box, { target: { value: 'Shabbat lamp' } });
    fireEvent.click(within(paneIn('details')).getByRole('button', { name: t('staging.details.addTag') }));
    expect(chips()).toEqual(['Mehndi night', 'Shabbat lamp']);
    expect(within(paneIn('details')).getByText(t('staging.details.tagsHintStaff'))).toBeInTheDocument();
  });

  it('a term typed in full is added as that term, not as a new tag', async () => {
    const box = await tagBox();
    fireEvent.change(box, { target: { value: 'shul' } });
    await screen.findByRole('option', { name: /Synagogue/ });
    expect(screen.queryByRole('option', { name: /as a new tag/ })).toBeNull();
    key(box, 'Enter');
    expect(chips()).toEqual(['Synagogue']);
  });
});
