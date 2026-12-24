import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';
import { duplicateMarks, liveFilePairs, textKind, type PairRecord } from '@/lib/duplicates/file-pairs';
import type { Profile } from '@/lib/types';

/**
 * Identical files reach a reviewer (24.12.2026). The same picture sent twice
 * with no words at all — the second time through "Upload it anyway" — is
 * paired when the record is created (createItem → flag_item_duplicates) and
 * now shows on /review/duplicates and as a badge on /review; a rejected or
 * binned record raises no alert.
 *
 * One in-memory database stands behind both the admin client (createItem)
 * and the expert's client (the pages); `flag_item_duplicates` is its 0034
 * behaviour for identical checksums: pair every other record that is not in
 * the bin and holds a file with the same SHA-256.
 */

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const HE = he as Record<string, string>;
const SUM = 'a'.repeat(64);
const OTHER_SUM = 'b'.repeat(64);

type Row = Record<string, unknown> & { id: string };
const m = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  n: 0,
  sums: {} as Record<string, string>,
  volunteer: null as Profile | null,
  ownMatches: [] as unknown[],
}));

function store(name: string) { return (m.tables[name] ??= []); }
function flagDuplicates(itemId: string) {
  const items = store('items');
  const live = (id: string) => !items.find((i) => i.id === id)?.deleted_at;
  if (!live(itemId)) return;
  for (const a of store('item_files').filter((f) => f.item_id === itemId && f.checksum)) {
    for (const b of store('item_files').filter((f) => f.item_id !== itemId && f.checksum === a.checksum && live(f.item_id as string))) {
      const [x, y] = [a.item_id as string, b.item_id as string].sort();
      if (!store('item_duplicates').some((p) => p.item_id === x && p.other_item_id === y)) {
        store('item_duplicates').push({ id: `pair-${++m.n}`, item_id: x, other_item_id: y, reason: 'same_content', resolved_at: null });
      }
    }
  }
}
function client() {
  return {
    storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) },
    rpc: async (fn: string, args: { p_item_id: string }) => { if (fn === 'flag_item_duplicates') flagDuplicates(args.p_item_id); return { data: null, error: null }; },
    from(name: string) {
      let inserted: Row[] | null = null;
      let head = false;
      let span: [number, number] | null = null;
      const filters: ((row: Row) => boolean)[] = [];
      const result = () => {
        let rows = store(name).filter((row) => filters.every((f) => f(row)));
        if (span) rows = rows.slice(span[0], span[1] + 1);
        return name === 'items' ? rows.map((row) => ({ ...row, item_files: store('item_files').filter((f) => f.item_id === row.id) })) : rows;
      };
      const q = {
        insert(value: Row | Row[]) {
          inserted = (Array.isArray(value) ? value : [value]).map((row) => ({
            created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, ++m.n)).toISOString(), deleted_at: null, ...row, id: (row.id as string) ?? `${name}-${m.n}`,
          }));
          store(name).push(...inserted);
          return q;
        },
        select(_columns?: string, options?: { head?: boolean }) { if (options?.head) head = true; return q; },
        eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return q; },
        is(column: string, value: unknown) { filters.push((row) => (row[column] ?? null) === value); return q; },
        in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return q; },
        or(expression: string) {
          const ids = /\(([^)]*)\)/.exec(expression)![1].split(',');
          filters.push((row) => ids.includes(row.item_id as string) || ids.includes(row.other_item_id as string));
          return q;
        },
        order: () => q, limit: () => q, update: () => q, upsert: () => q, delete: () => q,
        range(from: number, to: number) { span = [from, to]; return q; },
        single: async () => ({ data: (inserted ?? result())[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: (inserted ?? result())[0] ?? null, error: null }),
        then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
          return Promise.resolve(head ? { count: result().length, data: null, error: null } : { data: inserted ?? result(), error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({ createAdminSupabase: () => client() }));
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => client(),
  getCurrentVolunteer: async () => m.volunteer,
  getCurrentProfile: async () => m.volunteer,
  getCurrentAdmin: async () => null,
}));
vi.mock('@/lib/files/server-hash', () => ({ storedChecksum: async (path: string) => m.sums[path] }));
// The uploader's own earlier copy is found (PR #42) — the second upload goes ahead only with "Upload it anyway".
vi.mock('@/lib/items/duplicate-queries', async (original) => ({
  ...(await original<typeof import('@/lib/items/duplicate-queries')>()),
  findOwnDuplicates: async () => m.ownMatches,
}));
vi.mock('@/lib/vocabulary/mutations', () => ({ recordCandidates: async () => {}, recordContributorCandidates: async () => {}, acceptCandidate: vi.fn(), declineCandidate: vi.fn() }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/review' }));
vi.mock('@/components/file-preview', () => ({ FilePreview: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));
vi.mock('@/lib/items/queries', async (original) => ({
  ...(await original<typeof import('@/lib/items/queries')>()),
  // The queue as /review lists it: pending records, oldest first, with what a card shows.
  listReviewQueue: async () => store('items').filter((i) => i.status === 'pending' && !i.deleted_at).map((i) => ({
    ...i, category: null, community: null, keywords: [], contributor_keywords: [], file: null, analysis: null, aiReading: null,
    ai_status: 'unavailable', contributor_delete_requested: false, contributor_delete_note: null,
  })),
  listUncataloguedPublished: async () => [],
  listReviewDrafts: async () => [],
}));

const { createItem, OwnDuplicateRefused } = await import('@/lib/items/mutations');
const { default: DuplicatesPage } = await import('@/app/review/duplicates/page');
const { default: ReviewPage } = await import('@/app/review/page');
const { FileDuplicatePair } = await import('@/components/file-duplicate-pair');

const ME = { id: 'expert-1', role: 'volunteer', email: 'expert@example.org', full_name: 'Expert' } as unknown as Profile;
const upload = (path: string, over: Record<string, unknown> = {}) => createItem({
  uploadedBy: 'contributor-1', title: 'Ketubah', source: null, sourceUrl: null, contributorEmail: null, contributorFullName: null,
  consentVersion: 'v', contributorDescription: null, contributorKeywords: [], contributorFields: [], collectorName: null, collectorCreditRequired: false,
  ownDuplicateOwner: { id: 'contributor-1', role: 'pending' },
  files: [{ storagePath: path, previewPath: null, fileName: 'ketubah.jpg', mimeType: 'image/jpeg', byteSize: 10, width: null, height: null, durationMs: null, analysis: null, analysisError: null }],
  ...over,
} as never);

beforeEach(() => {
  m.tables = {}; m.n = 0; m.volunteer = ME;
  m.sums = { 'uploads/1.jpg': SUM, 'uploads/2.jpg': SUM, 'uploads/3.jpg': OTHER_SUM };
  m.ownMatches = [];
});
afterEach(cleanup);

async function twiceWithNoText() {
  const first = await upload('uploads/1.jpg');
  m.ownMatches = [{ checksum: SUM, itemId: first.id, state: 'pending', href: '/my-space' }];
  // Without the choice the server refuses it (PR #42)…
  await expect(upload('uploads/2.jpg')).rejects.toBeInstanceOf(OwnDuplicateRefused);
  // …with "Upload it anyway" it is created, still with no words.
  const second = await upload('uploads/2.jpg', { allowOwnDuplicates: true });
  return { first, second };
}
const page = async (node: Promise<React.ReactNode>) => render(<MessagesProvider catalogue={en}>{await node}</MessagesProvider>);

describe('the same file twice, with no text, through “Upload it anyway”', () => {
  it('is paired when created, and /review/duplicates shows it as “identical file only”, the original first', async () => {
    const { first, second } = await twiceWithNoText();
    expect(store('item_duplicates')).toHaveLength(1);
    await page(DuplicatesPage());
    const section = screen.getByRole('region', { name: t('dup.files.heading') });
    const card = within(section).getByRole('article');
    expect(card).toHaveAttribute('data-file-pair', 'file_only');
    expect(within(card).getByText(t('dup.files.fileOnly'))).toBeInTheDocument();
    const [original, duplicate] = [card.querySelector('[data-pair-side="original"]')!, card.querySelector('[data-pair-side="duplicate"]')!];
    expect(within(original as HTMLElement).getByRole('link', { name: 'Ketubah' })).toHaveAttribute('href', `/review/${first.id}`);
    expect(within(duplicate as HTMLElement).getByRole('link', { name: 'Ketubah' })).toHaveAttribute('href', `/review/${second.id}`);
    // Pictures first: both sides show their file.
    expect(within(card).getAllByRole('img', { name: 'Ketubah' })).toHaveLength(2);
    expect(within(card).getByRole('button', { name: t('dup.files.keepBoth') })).toBeEnabled();
  });

  it('/review marks both cards “Duplicate file”, linking to the pair, and says how many', async () => {
    await twiceWithNoText();
    await page(ReviewPage());
    const pair = store('item_duplicates')[0].id;
    const badges = screen.getAllByRole('link', { name: /^Duplicate file: Ketubah$/ });
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      expect(badge).toHaveAttribute('href', `/review/duplicates#pair-${pair}`);
      expect(badge.className).toMatch(/min-h-11/);
    }
    expect(document.querySelector('[data-file-duplicates-banner]')).toHaveTextContent(t('dup.files.banner', { count: 1 }));
  });

  it('a copy that brings words is “new text to compare”, with its words shown', async () => {
    await upload('uploads/1.jpg');
    await upload('uploads/2.jpg', { allowOwnDuplicates: true, contributorDescription: 'Grandmother’s wedding, Kochi 1912' });
    await page(DuplicatesPage());
    const card = screen.getByRole('article', { name: t('dup.files.pairTitle', { title: 'Ketubah' }) });
    expect(card).toHaveAttribute('data-file-pair', 'new_text');
    expect(within(card).getByText('Grandmother’s wedding, Kochi 1912')).toHaveAttribute('dir', 'auto');
  });

  it.each([
    ['rejected', (id: string) => { store('items').find((i) => i.id === id)!.status = 'rejected'; }],
    ['shadow gallery', (id: string) => { store('items').find((i) => i.id === id)!.status = 'shadow_gallery'; }],
    ['in the bin', (id: string) => { store('items').find((i) => i.id === id)!.deleted_at = '2026-12-20T00:00:00Z'; }],
  ])('no false alert when one record is %s', async (_name, change) => {
    const { first } = await twiceWithNoText();
    change(first.id);
    await page(DuplicatesPage());
    expect(screen.getByText(t('dup.files.none'))).toBeInTheDocument();
    cleanup();
    await page(ReviewPage());
    expect(screen.queryByRole('link', { name: /Duplicate file/ })).toBeNull();
    expect(document.querySelector('[data-file-duplicates-banner]')).toBeNull();
  });

  it('a different file, or a resolved pair, raises nothing', async () => {
    await upload('uploads/1.jpg');
    await upload('uploads/3.jpg');
    expect(store('item_duplicates')).toHaveLength(0);
    await upload('uploads/2.jpg', { allowOwnDuplicates: true });
    store('item_duplicates')[0].resolved_at = '2026-12-21T00:00:00Z';
    await page(DuplicatesPage());
    expect(screen.getByText(t('dup.files.none'))).toBeInTheDocument();
  });
});

describe('the rule (pure)', () => {
  const rec = (id: string, over: Partial<PairRecord> = {}): PairRecord => ({
    id, title: id, status: 'pending', created_at: `2026-12-0${id.length}T00:00:00Z`, deleted_at: null, description: null, contributor_description: null,
    item_files: [{ checksum: SUM }], ...over,
  });
  it('original is the older; words the same as the original count as no new text; weak name/size matches are not shown', () => {
    const pairs = liveFilePairs([
      { id: 'p1', item_id: 'bb', other_item_id: 'a', reason: 'same_content' },
      { id: 'p2', item_id: 'a', other_item_id: 'ccc', reason: 'same_name_type_size' },
    ], [rec('a', { description: 'Wedding' }), rec('bb', { contributor_description: '  wedding ' }), rec('ccc')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ pairId: 'p1', text: 'file_only' });
    expect(pairs[0].original.id).toBe('a');
    expect(textKind(rec('a'), rec('b', { description: 'New words' }))).toBe('new_text');
    expect([...duplicateMarks(pairs)]).toEqual([['a', 'p1'], ['bb', 'p1']]);
  });
  it('records that no longer share a checksum (a merge moved the file) are dropped', () => {
    expect(liveFilePairs([{ id: 'p', item_id: 'a', other_item_id: 'bb', reason: 'same_content' }], [rec('a'), rec('bb', { item_files: [{ checksum: OTHER_SUM }] })])).toEqual([]);
  });
});

describe('deciding a pair, in Hebrew', () => {
  const fetchMock = vi.fn();
  beforeEach(() => { fetchMock.mockReset(); fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true, data: {} }))); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());
  const side = (id: string) => ({ id, title: 'כתובה', status: 'pending' as const, createdAt: '2026-12-01T00:00:00Z', media: null });
  const show = (canDecide = true) => render(
    <MessagesProvider catalogue={{ ...en, ...HE }}><div dir="rtl" lang="he">
      <FileDuplicatePair pairId="p1" original={side('orig')} duplicate={side('copy')} text="file_only" duplicateText={null} canDecide={canDecide} />
    </div></MessagesProvider>,
  );

  it('bin asks first, then bins the copy with the original named as the reason', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: HE['dup.files.binDuplicate'] }));
    const dialog = screen.getByRole('dialog', { name: HE['review4.binTitle'] });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: HE['review4.binConfirm'] })); });
    expect(fetchMock).toHaveBeenCalledWith('/api/items/copy/review', expect.objectContaining({ method: 'DELETE', body: JSON.stringify({ reason: 'Duplicate of orig' }) }));
    expect(screen.getByRole('status')).toHaveTextContent(HE['dup.files.binned']);
  });

  it('reject asks first, then rejects the copy as stored', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: HE['dup.files.rejectDuplicate'] }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: HE['review4.rejectConfirm'] })); });
    expect(fetchMock).toHaveBeenCalledWith('/api/items/copy/reject', { method: 'POST' });
  });

  it('keep both resolves the pair as not a duplicate', async () => {
    show();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: HE['dup.files.keepBoth'] })); });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ pairId: 'p1', resolution: 'not_duplicate' });
    expect(screen.getByRole('status')).toHaveTextContent(HE['dup.files.kept']);
  });

  it('an expert who may not change the copy can only keep both, and is told why', () => {
    show(false);
    expect(screen.getByRole('button', { name: HE['dup.files.binDuplicate'] })).toBeDisabled();
    expect(screen.getByRole('button', { name: HE['dup.files.rejectDuplicate'] })).toBeDisabled();
    expect(screen.getByRole('button', { name: HE['dup.files.keepBoth'] })).toBeEnabled();
    expect(screen.getByText(HE['dup.files.readOnly'])).toBeInTheDocument();
  });
});
