import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import { MessagesProvider } from '@/lib/i18n/provider';
import type { Profile } from '@/lib/types';

/**
 * Archive batches (0044), at the edges people meet: /review with records
 * still waiting for their reading, /review/upload-status and its permissions,
 * the batch routes, the Archive menu, and the folder path that must never
 * reach a public page or a public query.
 */

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);

const m = vi.hoisted(() => ({
  volunteer: null as Profile | null,
  profile: null as Profile | null,
  uploader: null as null | { profile: Profile; access: 'expert' | 'window' },
  queue: [] as Record<string, unknown>[],
  status: null as unknown,
  update: vi.fn(async () => true),
  create: vi.fn(async (input: { name: string }) => ({ id: 'batch-1', name: input.name })),
  tables: [] as string[],
  redirect: vi.fn((to: string) => { throw new Error(`redirect:${to}`); }),
}));

vi.mock('next/navigation', () => ({ redirect: m.redirect, useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/review/upload-status' }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentVolunteer: async () => m.volunteer,
  getCurrentProfile: async () => m.profile,
  getCurrentAdmin: async () => (m.volunteer?.role === 'admin' ? m.volunteer : null),
  // A recording client: which tables a read touched, answering with one published row.
  createServerSupabase: async () => ({
    from: (table: string) => {
      m.tables.push(table);
      const row = table === 'items'
        ? { id: 'pub-1', title: 'Wedding, 1954', status: 'accepted', access: 'public', category: 'documents', archive_batch_id: 'batch-1', item_files: [], item_fields: [], ai_analyses: [] }
        : table === 'item_archive_paths' ? { folder_path: '1954/Bombay/Wedding' } : null;
      const chain = {
        select: () => chain, eq: () => chain, is: () => chain, in: () => chain, order: () => chain, range: () => chain,
        maybeSingle: async () => ({ data: row, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock('@/lib/items/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/items/queries')>()),
  listReviewQueue: async () => m.queue,
  listUncataloguedPublished: async () => [],
  listReviewDrafts: async () => [],
}));
vi.mock('@/lib/batches/queries', () => ({ readUploadStatus: async () => m.status }));
vi.mock('@/lib/batches/mutations', () => ({ updateArchiveBatch: m.update, createArchiveBatch: m.create, ownsArchiveBatch: vi.fn(), markBatchesProcessed: vi.fn() }));
vi.mock('@/lib/upload/archive-access-server', () => ({ getArchiveUploader: async () => m.uploader }));

const { default: ReviewPage } = await import('@/app/review/page');
const { default: UploadStatusPage } = await import('@/app/review/upload-status/page');
const { AwaitingApproval } = await import('@/components/awaiting-approval');
const { PATCH } = await import('@/app/api/archive-batches/[id]/route');
const { POST } = await import('@/app/api/archive-batches/route');
const { ArchiveNav } = await import('@/components/site-nav');
const { getPublishedItem, getItemDetail } = await import('@/lib/items/queries');

/** What Next passes a page with no query string. */
const NO_QUERY = { searchParams: Promise.resolve({}) };
const person = (role: Profile['role']) => ({ id: `${role}-1`, email: `${role}@example.org`, full_name: 'Dina', role }) as Profile;
const show = async (page: Promise<React.ReactNode>) => render(<MessagesProvider catalogue={en}>{await page}</MessagesProvider>);

beforeEach(() => {
  cleanup();
  m.volunteer = null; m.profile = null; m.uploader = null; m.queue = []; m.status = null; m.tables = [];
  m.update.mockClear(); m.update.mockResolvedValue(true); m.create.mockClear(); m.redirect.mockClear();
});

// ── /review ────────────────────────────────────────────────────────────────
describe('/review while archive items wait for their reading', () => {
  const record = (id: string, primary: string | null, ...others: string[]) => ({
    id, title: `Record ${id}`, status: 'pending', created_at: '2026-12-01T10:00:00Z', category: null, community: null,
    file: null, analysis: primary ? { status: primary, summary: null, provider: 'gemini' } : null, otherReadings: others,
    contributor_keywords: [], keywords: [],
  });

  it('hides queued records, keeps failed and unread ones, and says how many wait, linking to the status screen', async () => {
    m.volunteer = person('volunteer');
    m.queue = [record('q1', 'queued'), record('q2', 'succeeded', 'queued'), record('f1', 'failed'), record('v1', null), record('ok', 'succeeded'), record('mixed', 'queued', 'failed')];
    await show(ReviewPage());
    const banner = screen.getAllByRole('status').find((el) => el.textContent?.includes(t('queue.awaitingAi', { count: 2 })))!;
    expect(banner).toBeTruthy();
    expect(within(banner).getByRole('link', { name: t('queue.awaitingAiLink') })).toHaveAttribute('href', '/review/upload-status');
    for (const hidden of ['Record q1', 'Record q2']) expect(screen.queryByText(hidden)).toBeNull();
    for (const shown of ['Record f1', 'Record v1', 'Record ok', 'Record mixed']) expect(screen.getAllByText(shown).length).toBeGreaterThan(0);
    // The failed reading is labelled as such.
    expect(screen.getAllByText(t('queue.failed')).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: t('nav.uploadStatus') })).toHaveAttribute('href', '/review/upload-status');
  });

  it('shows no banner when nothing waits', async () => {
    m.volunteer = person('admin');
    m.queue = [record('ok', 'succeeded')];
    await show(ReviewPage());
    expect(screen.queryByText(t('queue.awaitingAiLink'))).toBeNull();
  });
});

// ── /review/upload-status ──────────────────────────────────────────────────
describe('/review/upload-status', () => {
  const batch = { id: 'b-1', name: 'Family archive', source: 'browser', created_by: 'volunteer-1', created_at: '2026-12-08T09:00:00Z', is_paused: false, active_from_hour: 22, active_until_hour: 7, last_processed_at: null };
  const status = {
    totals: { waiting: 5, done: 1, failed: 1 },
    unbatchedWaiting: 3,
    batches: [{
      batch, uploader: 'Dina', total: 4, done: 1, waiting: 2, failed: 1,
      items: [
        { id: 'w', title: 'Waiting scan', status: 'pending', folderPath: '1954/Bombay', state: 'waiting', error: null },
        { id: 'w2', title: 'Second waiting scan', status: 'pending', folderPath: null, state: 'waiting', error: null },
        { id: 'f', title: 'Failed scan', status: 'pending', folderPath: '1954/Bombay', state: 'failed', error: 'The background reading failed (E-ABC123) [ai:temporary_error].', reading: { kind: 'retryable_failure', reasonKey: 'temporary_error' }, retryable: false },
        { id: 'd', title: 'Read scan', status: 'pending', folderPath: '1955', state: 'done', error: null },
      ],
    }],
  };

  it.each(['volunteer', 'admin'] as const)('a %s sees the counters, each batch, its controls and its items', async (role) => {
    m.volunteer = person(role); m.status = status;
    await show(UploadStatusPage(NO_QUERY));
    expect(screen.getByRole('heading', { level: 1, name: t('batches.title') })).toBeInTheDocument();
    // The queue runs hourly (GitHub Actions): the schedule says so and names the system's caps.
    expect(screen.getByText(t('batches.schedule', { perRun: 4, daily: 12 }))).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/once a night|23:30|every hour/);
    expect(document.body.textContent).toContain('every 10 minutes');
    const summary = screen.getByRole('heading', { level: 2, name: t('batches.summary') }).closest('section')!;
    expect(within(summary).getByText(t('batches.count.waiting')).nextElementSibling).toHaveTextContent('5');
    expect(within(summary).getByText(t('batches.count.done')).nextElementSibling).toHaveTextContent('1');
    expect(within(summary).getByText(t('batches.count.failed')).nextElementSibling).toHaveTextContent('1');
    expect(within(summary).getByText(t('batches.unbatched', { count: 3 }))).toBeInTheDocument();

    const card = screen.getByRole('article', { name: 'Family archive' });
    expect(within(card).getByText(t('batches.progress', { done: 1, total: 4 }))).toBeInTheDocument();
    expect(within(card).getByText(t('batches.state.closed', { from: '22:00', until: '07:59' }).split(' · ')[0], { exact: false })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: t('batches.pause', { name: 'Family archive' }) })).toBeInTheDocument();
    expect(within(card).getByText(t('batches.items', { count: 4 })).tagName).toBe('SUMMARY');
    // Failed and read items link to the workbench; waiting ones do not.
    expect(within(card).getByRole('link', { name: 'Failed scan' })).toHaveAttribute('href', '/review/f');
    expect(within(card).getByRole('link', { name: 'Read scan' })).toHaveAttribute('href', '/review/d');
    expect(within(card).queryByRole('link', { name: 'Waiting scan' })).toBeNull();
    // Plain words and a way in, never the raw error or its code.
    expect(within(card).getByText(en['aiStatus.temporary'])).toBeInTheDocument();
    expect(within(card).getByText(en['aiStatus.reason.temporary_error'])).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: `${en['aiStatus.openForReview']}: Failed scan` })).toHaveAttribute('href', '/review/f');
    expect(within(card).queryByText(/E-ABC123|\[ai:/)).toBeNull();
    expect(within(card).getAllByText('1954/Bombay')).toHaveLength(2);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('a pending account — even one with an archive-upload window — is told it awaits approval', async () => {
    m.profile = { ...person('pending'), archive_upload_from: '2026-12-01', archive_upload_until: '2026-12-31' } as Profile;
    const page = await UploadStatusPage(NO_QUERY);
    expect((page as React.ReactElement).type).toBe(AwaitingApproval);
  });

  it('an anonymous visitor is sent to sign in', async () => {
    await expect(UploadStatusPage(NO_QUERY)).rejects.toThrow('redirect:/login');
  });

  it('before 0044 it says so instead of failing', async () => {
    m.volunteer = person('volunteer');
    vi.doMock('@/lib/batches/queries', () => ({ readUploadStatus: async () => { throw Object.assign(new Error('no table'), { code: '42P01' }); } }));
    vi.resetModules();
    const { default: Fresh } = await import('@/app/review/upload-status/page');
    await show(Fresh(NO_QUERY));
    expect(screen.getByRole('status')).toHaveTextContent(t('batches.migration'));
    vi.doUnmock('@/lib/batches/queries');
  });
});

// ── the routes ─────────────────────────────────────────────────────────────
describe('PATCH /api/archive-batches/[id]', () => {
  const ID = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
  const patch = (body: unknown, id = ID) => PATCH(new NextRequest(`https://a.example/api/archive-batches/${id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });

  it('refuses anonymous visitors and pending accounts', async () => {
    expect((await patch({ isPaused: true })).status).toBe(403);
    m.profile = person('pending');
    expect((await patch({ isPaused: true })).status).toBe(403);
    expect(m.update).not.toHaveBeenCalled();
  });

  it.each(['volunteer', 'admin'] as const)('lets a %s pause, set hours and go back to 24/7', async (role) => {
    m.volunteer = person(role);
    expect((await patch({ isPaused: true })).status).toBe(200);
    expect(m.update).toHaveBeenLastCalledWith(ID, { is_paused: true });
    expect((await patch({ hours: { from: 22, until: 7 } })).status).toBe(200);
    expect(m.update).toHaveBeenLastCalledWith(ID, { active_from_hour: 22, active_until_hour: 7 });
    expect((await patch({ hours: { from: null, until: null } })).status).toBe(200);
    expect(m.update).toHaveBeenLastCalledWith(ID, { active_from_hour: null, active_until_hour: null });
  });

  it('refuses bad hours, other columns, and an unknown batch', async () => {
    m.volunteer = person('volunteer');
    const half = await patch({ hours: { from: 9, until: null } });
    expect(half.status).toBe(400);
    expect((await half.json()).error.fields).toEqual({ hours: 'batches.err.hoursBoth' });
    expect((await patch({ hours: { from: 9, until: 24 } })).status).toBe(400);
    expect((await patch({ last_processed_at: '2026-01-01' })).status).toBe(400);
    expect((await patch({ isPaused: true }, 'not-a-uuid')).status).toBe(404);
    m.update.mockResolvedValueOnce(false);
    expect((await patch({ isPaused: true })).status).toBe(404);
  });
});

describe('POST /api/archive-batches', () => {
  const post = (body: unknown) => POST(new NextRequest('https://a.example/api/archive-batches', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.4.0.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify(body),
  }));

  it('only for whoever may use the archive upload', async () => {
    expect((await post({ name: 'Box 1' })).status).toBe(403);
    m.uploader = { profile: { ...person('pending'), id: 'p-1' }, access: 'window' };
    const res = await post({ name: '  Box 1 ' });
    expect(res.status).toBe(201);
    expect(m.create).toHaveBeenCalledWith({ name: 'Box 1', createdBy: 'p-1', attributedUserId: null });
    expect((await post({ name: '' })).status).toBe(400);
  });
});

// ── navigation ─────────────────────────────────────────────────────────────
describe('the Archive menu', () => {
  it.each(['volunteer', 'admin'] as const)('a %s finds Upload status there', (role) => {
    render(<MessagesProvider catalogue={en}><ArchiveNav profile={person(role)} queueCount={0} layout="bar" /></MessagesProvider>);
    const link = screen.getByRole('link', { name: t('nav.uploadStatus') });
    expect(link).toHaveAttribute('href', '/review/upload-status');
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: t('nav.review') })).not.toHaveAttribute('aria-current');
  });

  it('a pending account gets no Archive menu at all', () => {
    const { container } = render(<MessagesProvider catalogue={en}><ArchiveNav profile={person('pending')} queueCount={0} layout="bar" /></MessagesProvider>);
    expect(container).toBeEmptyDOMElement();
  });
});

// ── the folder path stays internal ─────────────────────────────────────────
describe('internal_folder_path never reaches the public', () => {
  it('the public record read neither asks for it nor returns it', async () => {
    const item = await getPublishedItem('pub-1');
    expect(item?.title).toBe('Wedding, 1954');
    expect(m.tables).not.toContain('item_archive_paths');
    expect(item).not.toHaveProperty('internal_folder_path');
    expect(JSON.stringify(item)).not.toContain('Bombay/Wedding');
  });

  it('the expert workbench read does', async () => {
    const detail = await getItemDetail('pub-1');
    expect(detail?.internal_folder_path).toBe('1954/Bombay/Wedding');
  });

  it('only expert code reads the table, and no public page or component names the path', () => {
    const root = path.join(process.cwd(), 'src');
    const files: string[] = [];
    const walk = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) files.push(p); } };
    walk(root);
    const rel = (p: string) => path.relative(process.cwd(), p).split(path.sep).join('/');
    const readers = files.filter((f) => fs.readFileSync(f, 'utf8').includes("'item_archive_paths'")).map(rel).sort();
    expect(readers).toEqual([
      'src/lib/batches/queries.ts', 'src/lib/items/ai-queue.ts', 'src/lib/items/mutations.ts', 'src/lib/items/queries.ts',
    ]);
    // In items/queries.ts, only the two expert reads touch it: getItemDetail (the
    // workbench) and listReviewQueue (the /review list's source line). Both run
    // as the expert's session, so RLS (is_volunteer) still decides.
    const queries = fs.readFileSync(path.join(root, 'lib/items/queries.ts'), 'utf8');
    const readersIn = [...queries.matchAll(/'item_archive_paths'/g)].map((m) => {
      const start = queries.lastIndexOf('export async function', m.index);
      return queries.slice(start).match(/export async function (\w+)/)![1];
    });
    expect(readersIn.length).toBeGreaterThan(0);
    expect(new Set(readersIn)).toEqual(new Set(['getItemDetail', 'listReviewQueue']));
    const publicFiles = files.map(rel).filter((f) => f.startsWith('src/app/portal/') || f.startsWith('src/app/api/records/') || /src\/components\/(record|portal|related)/.test(f));
    expect(publicFiles.length).toBeGreaterThan(3);
    for (const f of publicFiles) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/internal_folder_path|item_archive_paths|folderPath/);
  });

  it('the migration keeps it off `items`, out of anon’s reach, and experts-only', () => {
    const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/0044_archive_batches_and_path.sql'), 'utf8')
      .split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
    expect(sql).not.toMatch(/alter table public\.items[\s\S]*?internal_folder_path/);
    expect(sql).toMatch(/revoke all on public\.item_archive_paths from anon, authenticated;/);
    expect(sql).toMatch(/create policy item_archive_paths_expert_read[\s\S]*?using \(public\.is_volunteer\(\)\)/);
    expect(sql).toMatch(/revoke all on public\.archive_batches from anon, authenticated;/);
    expect(sql).toMatch(/grant update \(name, is_paused, active_from_hour, active_until_hour\) on public\.archive_batches to authenticated;/);
    expect(sql).toMatch(/active_from_hour between 0 and 23 and active_until_hour between 0 and 23/);
  });
});
