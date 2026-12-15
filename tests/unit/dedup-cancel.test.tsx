import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';

/**
 * 15.12.2026: duplicate filtering on the archive upload (with the
 * administrators' test-mode bypass), the live reading's gate (spend cap and
 * the role rule for AI_DAILY_BUDGET), and cancelling a batch — the route,
 * the dialog and the page. No network, no Gemini, no mail.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);

const m = vi.hoisted(() => ({
  who: null as null | { id: string; email: string; role: string; full_name?: string },
  uploader: null as null | { profile: { id: string; email: string; role: string; full_name: string | null }; access: 'expert' | 'window' },
  /** Checksums on live records, and on readings still queued. */
  onRecords: [] as string[],
  queued: [] as string[],
  rpc: { data: null as unknown, error: null as null | { code?: string; message: string } },
  removed: [] as string[][],
  removeError: null as null | { message: string },
  createItem: vi.fn(async () => ({ id: 'item-1', title: 'x' }) as Record<string, unknown>),
  spend: { capped: false, usd: 3.25, capUsd: 50, recorded: true },
  used: 0 as number | Error,
  push: vi.fn(),
  status: null as unknown,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push, refresh: vi.fn() }), usePathname: () => '/review/upload-status', redirect: vi.fn() }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => m.who,
  getCurrentVolunteer: async () => (m.who && ['volunteer', 'admin'].includes(m.who.role) ? m.who : null),
  getCurrentAdmin: async () => (m.who?.role === 'admin' ? m.who : null),
  createServerSupabase: async () => ({ rpc: async (name: string) => (name === 'cancel_archive_batch' ? m.rpc : { data: null, error: { message: 'unknown' } }) }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      const c = {
        select: () => c, is: () => c, eq: (k: string, v: unknown) => { filters.push([k, v]); return c; },
        in: (k: string, v: unknown) => { filters.push([k, v]); return c; },
        maybeSingle: async () => ({ data: table === 'archive_batches' ? { id: 'b' } : null, error: null }),
        then: (ok: (v: unknown) => unknown) => {
          const wanted = (filters.find(([k]) => k === 'checksum' || k === 'item_files.checksum')?.[1] ?? []) as string[];
          if (table === 'item_files') return Promise.resolve({ data: m.onRecords.filter((x) => wanted.includes(x)).map((checksum) => ({ checksum })), error: null }).then(ok);
          if (table === 'ai_analyses') return Promise.resolve({ data: m.queued.filter((x) => wanted.includes(x)).map((checksum) => ({ item_files: { checksum } })), error: null }).then(ok);
          return Promise.resolve({ data: [], error: null }).then(ok);
        },
      };
      return c;
    },
    storage: { from: () => ({ remove: async (paths: string[]) => { m.removed.push(paths); return { error: m.removeError }; } }) },
  }),
}));
vi.mock('@/lib/upload/archive-access-server', () => ({ getArchiveUploader: async () => m.uploader }));
vi.mock('@/lib/items/mutations', () => ({ createItem: m.createItem }));
vi.mock('@/lib/ai/spend', () => ({
  checkSpendCap: async () => m.spend,
  readSpendToday: async () => ({ ...m.spend, date: '2026-12-15', inputTokens: 0, outputTokens: 0, alertSentAt: null }),
}));
vi.mock('@/lib/items/ai-queue', () => ({ countBudgetedUsageToday: async () => { if (m.used instanceof Error) throw m.used; return m.used; } }));
vi.mock('@/lib/batches/queries', () => ({ readUploadStatus: async () => m.status }));
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key-for-grants');

const { findArchivedChecksums } = await import('@/lib/upload/duplicates');
const { POST: duplicatesRoute } = await import('@/app/api/items/archive-upload/duplicates/route');
const { POST: archiveUpload } = await import('@/app/api/items/archive-upload/route');
const { AllFilesDuplicate } = await import('@/lib/upload/duplicates');
const { liveReadingGate } = await import('@/lib/ai/live-gate');
const { DELETE: cancelRoute } = await import('@/app/api/archive-batches/[id]/route');
const { CancelBatchDialog } = await import('@/components/cancel-batch-dialog');
const { ArchiveUploadFlow } = await import('@/components/archive-upload-flow');
const { default: UploadStatusPage } = await import('@/app/review/upload-status/page');
const { issueGrant } = await import('@/lib/files/grant');

const H = (c: string) => c.repeat(64);
const person = (role: string) => ({ id: `${role}-1`, email: `${role}@example.org`, role, full_name: 'Dina' });
const QUIET = { dailyBudget: 20, reserve: 8, perRun: 4, busyThreshold: 2, recentWindowMs: 20 * 60_000 };

beforeEach(() => {
  cleanup();
  m.who = null; m.uploader = null; m.onRecords = []; m.queued = []; m.removed = []; m.removeError = null;
  m.rpc = { data: null, error: null }; m.spend = { capped: false, usd: 3.25, capUsd: 50, recorded: true }; m.used = 0; m.status = null;
  m.createItem.mockReset(); m.createItem.mockResolvedValue({ id: 'item-1', title: 'x' }); m.push.mockClear();
});

// ── duplicates ─────────────────────────────────────────────────────────────
describe('duplicate files on the archive upload', () => {
  it('finds checksums on live records and on readings still queued — and only those', async () => {
    m.onRecords = [H('a')]; m.queued = [H('b')];
    const found = await findArchivedChecksums([H('a'), H('b'), H('c'), 'not-a-sha']);
    expect([...found].sort()).toEqual([H('a'), H('b')]);
  });

  it('the pre-check answers checksums only, to whoever may archive-upload', async () => {
    const ask = (checksums: string[]) => duplicatesRoute(new NextRequest('https://a.example/api/items/archive-upload/duplicates', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.0.1' }, body: JSON.stringify({ checksums }),
    }));
    expect((await ask([H('a')])).status).toBe(403);
    m.uploader = { profile: { ...person('pending'), full_name: null }, access: 'window' };
    m.onRecords = [H('a')];
    const response = await ask([H('a'), H('c')]);
    expect((await response.json()).data).toEqual({ duplicates: [H('a')] });
    expect((await ask(['nope'])).status).toBe(400);
  });

  describe('the item route', () => {
    const BATCH = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
    const post = (body: Record<string, unknown>) => {
      const path = 'uploads/2026/12/x-a.jpg';
      return archiveUpload(new NextRequest('https://a.example/api/items/archive-upload', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${Math.floor(Math.random() * 250)}` },
        body: JSON.stringify({ name: 'a', hasText: false, batchId: BATCH, periodUnknown: true, creditRequired: false, consentVersion: '2026-09-07',
          files: [{ path, ...issueGrant(path), fileName: 'a.jpg', mimeType: 'image/jpeg', byteSize: 10 }], ...body }),
      }));
    };
    const skip = () => ((m.createItem.mock.calls.at(-1) as unknown[])[0] as { skipDuplicateFiles: boolean }).skipDuplicateFiles;

    it('filters duplicates for everyone by default', async () => {
      m.uploader = { profile: { ...person('admin'), full_name: null }, access: 'expert' };
      await post({});
      expect(skip()).toBe(true);
    });

    it('honours allowDuplicates from an administrator only — never from an expert or a pending account', async () => {
      for (const role of ['volunteer', 'pending'] as const) {
        m.uploader = { profile: { ...person(role), full_name: null }, access: role === 'pending' ? 'window' : 'expert' };
        await post({ allowDuplicates: true });
        expect(skip()).toBe(true);
      }
      m.uploader = { profile: { ...person('admin'), full_name: null }, access: 'expert' };
      await post({ allowDuplicates: true });
      expect(skip()).toBe(false);
    });

    it('reports the files it left out, and answers 409 when nothing is left', async () => {
      m.uploader = { profile: { ...person('volunteer'), full_name: null }, access: 'expert' };
      m.createItem.mockResolvedValueOnce({ id: 'item-2', title: 'x', skippedDuplicates: ['a__2.jpg'] });
      expect((await (await post({})).json()).data.skippedDuplicates).toEqual(['a__2.jpg']);
      m.createItem.mockRejectedValueOnce(new AllFilesDuplicate(['a.jpg']));
      const res = await post({});
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatchObject({ code: 'duplicate', message: t('archive.err.allDuplicates') });
    });
  });

  it('the test-mode box is shown to administrators only, unticked', () => {
    const show = (admin: boolean) => render(<MessagesProvider catalogue={HE}><ArchiveUploadFlow consentVersion="v" expert admin={admin} /></MessagesProvider>);
    show(false);
    expect(screen.queryByLabelText(HE['archive.allowDuplicates'])).toBeNull();
    cleanup();
    show(true);
    const box = screen.getByRole('checkbox', { name: HE['archive.allowDuplicates'] });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(HE['archive.allowDuplicatesHint']);
  });
});

// ── the live reading's gate ────────────────────────────────────────────────
describe('the live reading: spend cap for all, AI_DAILY_BUDGET for anonymous and pending', () => {
  it('the cap stops everyone, administrators included', async () => {
    m.spend.capped = true; m.who = person('admin');
    expect(await liveReadingGate(QUIET)).toBe('cap_reached');
  });

  it('experts and administrators are not held to the budget', async () => {
    m.used = 500;
    for (const role of ['volunteer', 'admin']) { m.who = person(role); expect(await liveReadingGate(QUIET)).toBeNull(); }
  });

  it('anonymous and pending contributors are, at the full budget', async () => {
    m.used = 20;
    m.who = null; expect(await liveReadingGate(QUIET)).toBe('budget_reached');
    m.who = person('pending'); expect(await liveReadingGate(QUIET)).toBe('budget_reached');
    m.used = 19; expect(await liveReadingGate(QUIET)).toBeNull();
  });

  it('an unknown count is not a full one', async () => {
    m.used = new Error('db down');
    expect(await liveReadingGate(QUIET)).toBeNull();
  });
});

// ── cancelling a batch: the route ──────────────────────────────────────────
describe('DELETE /api/archive-batches/[id]', () => {
  const ID = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
  const cancel = (id = ID) => cancelRoute(new NextRequest(`https://a.example/api/archive-batches/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ id }) });

  it('refuses anonymous visitors (401) and pending accounts and content experts (403)', async () => {
    expect((await cancel()).status).toBe(401);
    for (const role of ['pending', 'volunteer']) { m.who = person(role); expect((await cancel()).status).toBe(403); }
    expect(m.removed).toEqual([]);
  });

  it('for an administrator: deletes the unpublished items, removes their files, and counts what was kept', async () => {
    m.who = person('admin');
    m.rpc = { data: { deleted: 3, kept: 1, paths: ['uploads/a.jpg', 'uploads/a.preview.jpg', 'uploads/b.pdf'] }, error: null };
    const response = await cancel();
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ deleted: 3, kept: 1, storageLeft: 0 });
    expect(m.removed).toEqual([['uploads/a.jpg', 'uploads/a.preview.jpg', 'uploads/b.pdf']]);
  });

  it('says what storage could not remove; 404 for no such batch; 403 if the database refuses', async () => {
    m.who = person('admin');
    m.rpc = { data: { deleted: 1, kept: 0, paths: ['uploads/a.jpg'] }, error: null }; m.removeError = { message: 'down' };
    expect((await (await cancel()).json()).data.storageLeft).toBe(1);
    m.rpc = { data: null, error: null };
    expect((await cancel()).status).toBe(404);
    expect((await cancel('nope')).status).toBe(404);
    m.rpc = { data: null, error: { code: '42501', message: 'Only an administrator can cancel an archive batch.' } };
    expect((await cancel()).status).toBe(403);
  });
});

// ── cancelling a batch: the dialog ─────────────────────────────────────────
describe('the cancel dialog', () => {
  const open = () => {
    render(<MessagesProvider catalogue={HE}><CancelBatchDialog batch={{ id: 'b-1', name: 'Family archive' }} unpublished={12} published={2} /></MessagesProvider>);
    const opener = screen.getByRole('button', { name: `${HE['batches.cancel.button']}: Family archive` });
    fireEvent.click(opener);
    return { opener, dialog: screen.getByRole('alertdialog', { name: format(HE['batches.cancel.title'], { name: 'Family archive' }) }) };
  };

  it('opens as a modal alert dialog with focus on “Don’t cancel”, and says exactly what goes', () => {
    const { dialog } = open();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: HE['batches.cancel.keep'] }));
    expect(dialog).toHaveAccessibleDescription(`${format(HE['batches.cancel.body'], { count: 12 })} ${format(HE['batches.cancel.kept'], { count: 2 })}`);
    expect(within(dialog).getByRole('button', { name: HE['batches.cancel.delete'] })).toBeDisabled();
  });

  it('Escape closes it without deleting, and focus returns to the button that opened it', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { opener, dialog } = open();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('“Don’t cancel” closes it too; Tab stays inside', () => {
    const { dialog } = open();
    const keep = within(dialog).getByRole('button', { name: HE['batches.cancel.keep'] });
    const box = within(dialog).getByRole('checkbox', { name: HE['batches.cancel.confirm'] });
    // With delete disabled, the checkbox is first and "Don't cancel" last.
    keep.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(keep);
    fireEvent.click(keep);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('needs the second confirmation, then deletes and reports the counts', async () => {
    const calls: { url: string; method?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method });
      return new Response(JSON.stringify({ ok: true, data: { deleted: 12, kept: 2, storageLeft: 0 } }));
    }));
    const { dialog } = open();
    const remove = within(dialog).getByRole('button', { name: HE['batches.cancel.delete'] });
    fireEvent.click(remove);
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: HE['batches.cancel.confirm'] }));
    expect(remove).toBeEnabled();
    await act(async () => { fireEvent.click(remove); });
    expect(calls).toEqual([{ url: '/api/archive-batches/b-1', method: 'DELETE' }]);
    expect(m.push).toHaveBeenCalledWith('/review/upload-status?cancelled=Family+archive&deleted=12&kept=2');
    vi.unstubAllGlobals();
  });

  it('announces a refusal in the dialog', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { code: 'forbidden', message: 'Only an administrator.' } }), { status: 403 })));
    const { dialog } = open();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: HE['batches.cancel.confirm'] }));
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: HE['batches.cancel.delete'] })); });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Only an administrator.');
    vi.unstubAllGlobals();
  });
});

// ── the status page, per role ──────────────────────────────────────────────
describe('/review/upload-status: spend and the cancel button', () => {
  const status = {
    totals: { waiting: 1, done: 1, failed: 0 }, unbatchedWaiting: 0,
    batches: [{
      batch: { id: 'b-1', name: 'Family archive', source: 'browser', created_by: 'x', created_at: '2026-12-14T09:00:00Z', is_paused: false, active_from_hour: null, active_until_hour: null, last_processed_at: null },
      uploader: 'Dina', total: 3, done: 2, waiting: 1, failed: 0,
      items: [
        { id: 'a', title: 'A', status: 'pending', folderPath: null, state: 'waiting', error: null },
        { id: 'b', title: 'B', status: 'pending', folderPath: null, state: 'done', error: null },
        { id: 'c', title: 'C', status: 'accepted', folderPath: null, state: 'done', error: null },
      ],
    }],
  };
  const show = async (query: Record<string, string> = {}) =>
    render(<MessagesProvider catalogue={en}>{await UploadStatusPage({ searchParams: Promise.resolve(query) })}</MessagesProvider>);

  it('an administrator sees today’s spend and the cancel button, with the counts it will act on', async () => {
    m.who = person('admin'); m.status = status;
    await show();
    expect(screen.getByText(t('spend.amount', { usd: '3.25', cap: '50.00' }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `${t('batches.cancel.button')}: Family archive` }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(t('batches.cancel.body', { count: 2 }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(t('batches.cancel.kept', { count: 1 }));
  });

  it('a content expert sees neither the amounts nor the button — but is told when the cap stops AI', async () => {
    m.who = person('volunteer'); m.status = status;
    await show();
    expect(screen.queryByText(t('batches.cancel.button'), { exact: false })).toBeNull();
    expect(screen.queryByText(/\$3\.25/)).toBeNull();
    cleanup();
    m.spend = { ...m.spend, capped: true, usd: 50.5 };
    await show();
    expect(screen.getByText(t('spend.capReached'))).toHaveAttribute('role', 'status');
    expect(screen.queryByText(/\$50\.50/)).toBeNull();
  });

  it('after a cancel, the outcome is announced and takes focus', async () => {
    m.who = person('admin'); m.status = { ...status, batches: [] };
    await show({ cancelled: 'Family archive', deleted: '2', kept: '1' });
    const notice = screen.getByText(t('batches.cancel.done', { name: 'Family archive', deleted: 2, kept: 1 }));
    expect(notice).toHaveAttribute('role', 'status');
    await waitFor(() => expect(document.activeElement).toBe(notice));
  });
});
