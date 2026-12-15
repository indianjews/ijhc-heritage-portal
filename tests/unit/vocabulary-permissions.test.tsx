import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import { MessagesProvider } from '@/lib/i18n/provider';

/**
 * The vocabulary (0047): content experts place, merge and split terms as
 * administrators do; deleting stays an administrator's; a merge is one
 * database call that moves every record; and no write reports success when
 * nothing changed. Against a session client that applies 0047's rules.
 */

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const ID = { bombay: '10000000-0000-4000-8000-000000000001', mumbai: '10000000-0000-4000-8000-000000000002', gone: '10000000-0000-4000-8000-000000000099' };

const m = vi.hoisted(() => ({
  who: null as null | { id: string; role: string },
  /** Before 0047: only an administrator could update `keywords`. */
  adminOnlyUpdate: false,
  /** The 0021 trigger refusing this merge. */
  triggerRefuses: false,
  mergeMissing: false,
  calls: [] as { table: string; op: string; values?: unknown }[],
  rpc: [] as { name: string; args: Record<string, unknown> }[],
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/manage/vocabulary' }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => {
  const expert = () => m.who?.role === 'volunteer' || m.who?.role === 'admin';
  const known = (id: unknown) => id === ID.bombay || id === ID.mumbai;
  return {
    getCurrentVolunteer: async () => (expert() ? m.who : null),
    getCurrentAdmin: async () => (m.who?.role === 'admin' ? m.who : null),
    getCurrentProfile: async () => m.who,
    createServerSupabase: async () => ({
      from: (table: string) => {
        const q: { op: string; values?: unknown; filters: [string, unknown][] } = { op: 'select', filters: [] };
        const c = {
          update: (values: unknown) => { q.op = 'update'; q.values = values; return c; },
          delete: () => { q.op = 'delete'; return c; },
          eq: (k: string, v: unknown) => { q.filters.push([k, v]); return c; },
          not: () => c,
          select: async () => {
            m.calls.push({ table, op: q.op, values: q.values });
            const id = q.filters.find(([k]) => k === 'id')?.[1];
            // RLS, as 0047 has it: update for experts (or, before it, administrators only); delete for administrators.
            const allowed = q.op === 'delete' ? m.who?.role === 'admin' : m.adminOnlyUpdate ? m.who?.role === 'admin' : expert();
            return { data: allowed && known(id) ? [{ id }] : [], error: null };
          },
        };
        return c;
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        m.rpc.push({ name, args });
        if (m.mergeMissing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
        if (!expert()) return { data: null, error: { code: '42501', message: 'Only a content expert or an administrator can merge terms.' } };
        if (m.triggerRefuses) return { data: null, error: { code: 'P0001', message: 'A term that already has variants cannot itself become one' } };
        if (!known(args.p_from) || !known(args.p_into)) return { data: null, error: null };
        return { data: { from: 'Mumbai', into: 'Bombay', records: 7 }, error: null };
      },
    }),
  };
});

const { PATCH, DELETE } = await import('@/app/api/manage/keywords/route');
const { buildVocabulary } = await import('@/lib/vocabulary/thesaurus');
const { VocabularyManager } = await import('@/components/vocabulary-manager');

const patch = (body: unknown) => PATCH(new NextRequest('https://a.example/api/manage/keywords', {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}));
const remove = (id: string) => DELETE(new NextRequest(`https://a.example/api/manage/keywords?id=${id}`, { method: 'DELETE' }));
const place = (id = ID.bombay) => patch({ action: 'place', id, branchKey: 'map.geo.cities_villages' });
const merge = (id = ID.mumbai, intoId = ID.bombay) => patch({ action: 'merge', id, intoId });
const split = (id = ID.mumbai) => patch({ action: 'split', id });
const as = (role: string | null) => { m.who = role ? { id: `${role}-1`, role } : null; };

beforeEach(() => {
  cleanup();
  m.who = null; m.adminOnlyUpdate = false; m.triggerRefuses = false; m.mergeMissing = false; m.calls = []; m.rpc = [];
});

describe('who may do what with a term', () => {
  it.each(['volunteer', 'admin'] as const)('a %s places, merges and splits — and each really changes a row', async (role) => {
    as(role);
    expect((await place()).status).toBe(200);
    const merged = await merge();
    expect(merged.status).toBe(200);
    expect((await merged.json()).data).toEqual({ action: 'merge', merged: { from: 'Mumbai', into: 'Bombay', records: 7 } });
    expect((await split()).status).toBe(200);
  });

  it('deleting is an administrator’s alone', async () => {
    as('volunteer');
    expect((await remove(ID.bombay)).status).toBe(403);
    expect(m.calls.filter((c) => c.op === 'delete')).toEqual([]);
    as('admin');
    expect((await remove(ID.bombay)).status).toBe(200);
    expect((await remove(ID.gone)).status).toBe(404);
  });

  it.each([null, 'pending'] as const)('%s: refused everything, and nothing reaches the database', async (role) => {
    as(role);
    for (const response of [await place(), await merge(), await split()]) expect(response.status).toBe(401);
    expect((await remove(ID.bombay)).status).toBe(403);
    expect(m.calls).toEqual([]);
    expect(m.rpc).toEqual([]);
  });
});

describe('no silent success', () => {
  it('a change the database refuses or cannot find is a 404, never an OK (the bug before 0047)', async () => {
    as('volunteer');
    m.adminOnlyUpdate = true; // the database as it was before 0047
    const placed = await place();
    expect(placed.status).toBe(404);
    expect((await placed.json()).error.message).toBe(t('vocab.err.notFound'));
    expect((await split()).status).toBe(404);
    m.adminOnlyUpdate = false;
    expect((await place(ID.gone)).status).toBe(404);
    expect((await merge(ID.gone)).status).toBe(404);
  });

  it('merge is one database call — no record is touched from here, so it cannot stop halfway', async () => {
    as('volunteer');
    await merge();
    expect(m.rpc).toEqual([{ name: 'merge_keyword', args: { p_from: ID.mumbai, p_into: ID.bombay } }]);
    expect(m.calls).toEqual([]);
  });

  it('a refused merge says why: the trigger (409), the database’s role check (403), the missing migration (503)', async () => {
    as('volunteer');
    m.triggerRefuses = true;
    const refused = await merge();
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toMatch(/already has variants/);
    m.triggerRefuses = false;
    m.mergeMissing = true;
    expect((await merge()).status).toBe(503);
    expect((await patch({ action: 'merge', id: ID.bombay, intoId: ID.bombay })).status).toBe(400);
  });
});

describe('the vocabulary as the screen gets it', () => {
  it('keeps each real variant row with its id — never a translation label', () => {
    const terms = buildVocabulary([
      { id: ID.bombay, term: 'Bombay', preferred_id: null, branch_key: 'map.geo.cities_villages', community: null, external_id: null },
      { id: ID.mumbai, term: 'Mumbai', preferred_id: ID.bombay, branch_key: null, community: null, external_id: null },
    ] as never);
    expect(terms).toHaveLength(1);
    expect(terms[0]).toMatchObject({ term: 'Bombay', variants: ['Mumbai'], spellings: [{ id: ID.mumbai, term: 'Mumbai' }] });
  });
});

describe('/manage/vocabulary for a content expert', () => {
  const terms = [
    // "मुंबई" is a translation label in `variants` (as load.ts adds them), not a variant row.
    { id: ID.bombay, term: 'Bombay', variants: ['Mumbai', 'मुंबई'], spellings: [{ id: ID.mumbai, term: 'Mumbai' }], branchKey: 'map.geo.cities_villages', community: null, externalId: null },
    { id: '10000000-0000-4000-8000-000000000003', term: 'Calcutta', variants: ['কলকাতা'], spellings: [], branchKey: 'map.geo.cities_villages', community: null, externalId: null },
    { id: '10000000-0000-4000-8000-000000000004', term: 'Bom-bay', variants: [], spellings: [], branchKey: 'map.geo.cities_villages', community: null, externalId: null },
  ];
  const show = (isAdmin: boolean) => render(<MessagesProvider catalogue={en}><VocabularyManager terms={terms as never} candidates={[]} isAdmin={isAdmin} /></MessagesProvider>);
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it('offers split for each real variant, merge into any other term, and no delete', () => {
    show(false);
    expect(screen.getByRole('button', { name: t('vocab.split', { variant: 'Mumbai', term: 'Bombay' }) })).toBeInTheDocument();
    // A translation label is not a variant row: nothing to split.
    expect(screen.queryByRole('button', { name: /मुंबई/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Merge Bom-bay into another term' }));
    const target = screen.getByRole('combobox', { name: t('vocab.mergeTarget', { term: 'Bom-bay' }) });
    // Terms with variants or translations are valid targets (they used to be left out).
    expect(within(target).getAllByRole('option').map((o) => o.textContent)).toEqual([t('vocab.spellingOf'), 'Bombay', 'Calcutta']);
  });

  it('an administrator also gets delete', () => {
    show(true);
    expect(screen.getAllByRole('button', { name: /^Remove / }).length).toBeGreaterThan(0);
  });

  it('split sends the variant row’s id; merge announces how many records moved', async () => {
    const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(reply({ ok: true, data: { action: 'split' } }))
      .mockResolvedValueOnce(reply({ ok: true, data: { action: 'merge', merged: { from: 'Bom-bay', into: 'Bombay', records: 3 } } }))
      .mockResolvedValueOnce(reply({ ok: false, error: { code: 'not_found', message: t('vocab.err.notFound') } }, 404));
    vi.stubGlobal('fetch', fetchSpy);
    show(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('vocab.split', { variant: 'Mumbai', term: 'Bombay' }) })); });
    expect(JSON.parse(fetchSpy.mock.calls[0][1]!.body as string)).toEqual({ action: 'split', id: ID.mumbai });

    fireEvent.click(screen.getByRole('button', { name: 'Merge Bom-bay into another term' }));
    await act(async () => {
      fireEvent.change(screen.getByRole('combobox', { name: t('vocab.mergeTarget', { term: 'Bom-bay' }) }), { target: { value: ID.bombay } });
    });
    expect(screen.getByText(t('vocab.merged', { from: 'Bom-bay', into: 'Bombay', count: 3 }))).toHaveAttribute('role', 'status');

    // A refusal is an alert, not a quiet success.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('vocab.split', { variant: 'Mumbai', term: 'Bombay' }) })); });
    expect(screen.getByRole('alert')).toHaveTextContent(t('vocab.err.notFound'));
    vi.unstubAllGlobals();
  });
});

describe('migration 0047', () => {
  const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/0047_vocabulary_expert_edits.sql'), 'utf8')
    .split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');

  it('lets experts update, keeps delete for administrators, and limits the columns', () => {
    expect(sql).toMatch(/drop policy if exists keywords_admin_update on public\.keywords;/);
    expect(sql).toMatch(/create policy keywords_expert_update on public\.keywords\s+for update to authenticated using \(public\.is_volunteer\(\)\) with check \(public\.is_volunteer\(\)\);/);
    expect(sql).not.toMatch(/keywords_admin_delete/);
    expect(sql).toMatch(/grant update \(branch_key, preferred_id\) on public\.keywords to authenticated;/);
  });

  it('merges in one function that checks the role and moves every record, audited', () => {
    expect(sql).toMatch(/create function public\.merge_keyword\(p_from uuid, p_into uuid\)[\s\S]*security definer/);
    expect(sql).toMatch(/if not public\.is_volunteer\(\) then\s+raise exception [^;]+errcode = '42501'/);
    expect(sql).toMatch(/where i\.keywords @> array\[v_from\]/);
    expect(sql).toMatch(/insert into item_events/);
    expect(sql).toMatch(/revoke all on function public\.merge_keyword\(uuid, uuid\) from public, anon;/);
  });
});
