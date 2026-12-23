import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import he from '@/lib/i18n/locales/he.json';
import { en, format, type MessageKey } from '@/lib/i18n/messages';

/**
 * The family share viewer end to end (0053): the real `loadShare`, the real
 * file route and the real page, over an in-memory copy of the three tables
 * the service role reads. What a visitor holding a token can reach, and what
 * never reaches them.
 */

const OWNER = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = '0bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TOKEN = 'A'.repeat(43);
const REVOKED = 'R'.repeat(43);
const TAGS = 'T'.repeat(43);
const ids = { pub: '10000000-0000-4000-8000-000000000001', pend: '10000000-0000-4000-8000-000000000002', gone: '10000000-0000-4000-8000-000000000003' };
const files = {
  pub: '20000000-0000-4000-8000-000000000001', pend1: '20000000-0000-4000-8000-000000000002', pend2: '20000000-0000-4000-8000-000000000003',
  gone: '20000000-0000-4000-8000-000000000004', stranger: '20000000-0000-4000-8000-000000000005',
};

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  missing: false,
  lang: 'en' as 'en' | 'he',
  signed: [] as string[],
}));

function seed() {
  const item = (id: string, over: Row): Row => ({
    id, status: 'accepted', access: 'public', category: 'photographs', deleted_at: null, uploaded_by: OWNER, attributed_user_id: null,
    title: 'Wedding of Sara and Elijah', period: '1950s', origin_place: 'Bombay', keywords: ['Wedding'], contributor_keywords: [],
    created_at: '2026-12-01T00:00:00Z', contributor_description: 'PRIVATE contributor notes', ai_text: 'PRIVATE ai text', contributor_delete_note: null, ...over,
  });
  db.tables = {
    profiles: [
      { id: OWNER, role: 'volunteer', full_name: 'Ruth Levi', email: 'ruth@example.org', sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null },
      { id: OTHER, role: 'volunteer', full_name: 'Someone Else', email: 'else@example.org', sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null },
    ],
    share_links: [
      { id: 'l1', token: TOKEN, owner_id: OWNER, title: 'For the cousins', mode: 'selection', tag_filters: [], tag_match_mode: 'and', revoked_at: null },
      { id: 'l2', token: REVOKED, owner_id: OWNER, title: 'Old', mode: 'single', tag_filters: [], tag_match_mode: 'and', revoked_at: '2026-12-02T00:00:00Z' },
      { id: 'l3', token: TAGS, owner_id: OWNER, title: null, mode: 'tags', tag_filters: ['wedding'], tag_match_mode: 'and', revoked_at: null },
    ],
    share_link_items: [
      { share_link_id: 'l1', item_id: ids.pub, sort_order: 0 },
      { share_link_id: 'l1', item_id: ids.pend, sort_order: 1 },
      { share_link_id: 'l1', item_id: ids.gone, sort_order: 2 },
      { share_link_id: 'l2', item_id: ids.pub, sort_order: 0 },
    ],
    items: [
      item(ids.pub, {}),
      item(ids.pend, {
        status: 'pending', category: null, title: 'SECRET-TITLE grandmother letter', period: 'SECRET-PERIOD', origin_place: 'SECRET-PLACE',
        keywords: ['SECRET-ARCHIVE-TAG'], contributor_keywords: ['Wedding', 'SECRET-SUGGESTION'], contributor_description: 'SECRET-NOTES',
        contributor_delete_requested: true, contributor_delete_note: 'SECRET-DELETE-NOTE',
      }),
      item(ids.gone, { attributed_user_id: OTHER, title: 'Given away' }),
    ],
    item_files: [
      { id: files.pub, item_id: ids.pub, mime_type: 'image/jpeg', position: 0, preview_path: null, storage_path: 'items/pub/photo.jpg', file_name: 'photo.jpg' },
      { id: files.pend1, item_id: ids.pend, mime_type: 'application/pdf', position: 0, preview_path: 'items/pend/p1.webp', storage_path: 'items/pend/SECRET-FILENAME-letter.pdf', file_name: 'SECRET-FILENAME-letter.pdf' },
      { id: files.pend2, item_id: ids.pend, mime_type: 'audio/mpeg', position: 1, preview_path: null, storage_path: 'items/pend/voice.mp3', file_name: 'voice.mp3' },
      { id: files.gone, item_id: ids.gone, mime_type: 'image/jpeg', position: 0, preview_path: null, storage_path: 'items/gone/x.jpg', file_name: 'x.jpg' },
      { id: files.stranger, item_id: 'not-in-any-link', mime_type: 'image/jpeg', position: 0, preview_path: null, storage_path: 'items/other.jpg', file_name: 'other.jpg' },
    ],
  };
}

/** Just enough of the query builder for the reads loadShare makes. */
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from(table: string) {
      let rows = [...(db.tables[table] ?? [])];
      const builder = {
        select: () => builder,
        eq: (col: string, value: unknown) => { rows = rows.filter((r) => r[col] === value); return builder; },
        in: (col: string, values: unknown[]) => { rows = rows.filter((r) => values.includes(r[col])); return builder; },
        is: (col: string, value: unknown) => { rows = rows.filter((r) => (r[col] ?? null) === value); return builder; },
        or: (filter: string) => {
          const owner = /attributed_user_id\.eq\.([0-9a-f-]+)/.exec(filter)![1];
          rows = rows.filter((r) => (r.attributed_user_id ?? r.uploaded_by) === owner);
          return builder;
        },
        order: () => builder,
        range: (from: number, to: number) => { rows = rows.slice(from, to + 1); return builder; },
        maybeSingle: async () => (db.missing ? { data: null, error: { code: '42P01' } } : { data: rows[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => unknown) => resolve(db.missing ? { data: null, error: { code: '42P01' } } : {
          data: table === 'items' ? rows.map((r) => ({ ...r, item_files: db.tables.item_files.filter((f) => f.item_id === r.id) })) : rows,
          error: null,
        }),
      };
      return builder;
    },
    storage: {
      from: () => ({
        createSignedUrl: async (path: string, seconds: number) => {
          db.signed.push(path);
          return { data: { signedUrl: `https://storage.example/sign/${path}?ttl=${seconds}` }, error: null };
        },
      }),
    },
  }),
}));
vi.mock('@/lib/i18n', () => ({
  getMessages: async () => {
    const table: Record<string, string> = db.lang === 'he' ? { ...en, ...(he as Record<string, string>) } : en;
    return { t: (k: MessageKey, v?: Record<string, string | number>) => format(table[k] ?? en[k], v), language: { code: db.lang } };
  },
}));
const notFound = vi.hoisted(() => vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }));
vi.mock('next/navigation', () => ({ notFound, useRouter: () => ({ refresh: vi.fn() }) }));

const { loadShare } = await import('@/lib/sharing/server');
const { GET } = await import('@/app/api/shares/[token]/files/[fileId]/route');
const page = await import('@/app/share/[token]/page');

const owner = () => db.tables.profiles[0];
const getFile = (fileId: string, token = TOKEN, query = '') => GET(new NextRequest(`https://a.example/api/shares/${token}/files/${fileId}${query}`), { params: Promise.resolve({ token, fileId }) });
const render = async (token = TOKEN) => renderToStaticMarkup(await page.default({ params: Promise.resolve({ token }) }));
const SECRETS = ['SECRET', 'PRIVATE', `/portal/${ids.pend}`, ids.pend, 'items/', 'storage.example'];

beforeEach(() => {
  seed();
  db.missing = false;
  db.lang = 'en';
  db.signed = [];
  notFound.mockClear();
});

describe('loadShare', () => {
  it('unknown, malformed or revoked tokens resolve to nothing', async () => {
    expect(await loadShare('B'.repeat(43))).toBeNull();
    expect(await loadShare('short')).toBeNull();
    expect(await loadShare(REVOKED)).toBeNull();
  });

  it('a blocked owner, or one whose account is gone, switches every link off at once', async () => {
    owner().sharing_blocked = true;
    expect(await loadShare(TOKEN)).toBeNull();
    owner().sharing_blocked = false;
    db.tables.profiles = db.tables.profiles.filter((p) => p.id !== OWNER);
    expect(await loadShare(TOKEN)).toBeNull();
  });

  it('a contributor’s pending account resolves too — its published items only, by default', async () => {
    owner().role = 'pending';
    const share = (await loadShare(TOKEN))!;
    expect(share.entries.map((e) => e.kind)).toEqual(['published']);
    for (const secret of SECRETS) expect(JSON.stringify(share.entries)).not.toContain(secret);
  });

  it('before 0053 is applied it resolves to nothing rather than failing', async () => {
    db.missing = true;
    expect(await loadShare(TOKEN)).toBeNull();
  });

  it('by default only the published item shows; the pending one and the reassigned one leave no trace', async () => {
    const share = (await loadShare(TOKEN))!;
    expect(share.entries).toHaveLength(1);
    expect(share.entries[0]).toMatchObject({ kind: 'published', id: ids.pub, href: `/portal/${ids.pub}` });
    for (const secret of [...SECRETS, ids.gone, 'Given away']) expect(JSON.stringify(share.entries)).not.toContain(secret);
  });

  it('a tags link finds the owner’s items by tag (a pending item by its suggestion, once permitted)', async () => {
    expect((await loadShare(TAGS))!.entries.map((e) => e.kind)).toEqual(['published']);
    owner().unapproved_sharing_mode = 'permanent';
    expect((await loadShare(TAGS))!.entries.map((e) => e.kind).sort()).toEqual(['files-only', 'published']);
  });
});

describe('GET /api/shares/[token]/files/[fileId]', () => {
  const expectDenied = async (response: Response) => {
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  };

  it('a file of a visible item: a 2-minute signed URL, never cached, never indexed', async () => {
    const response = await getFile(files.pub);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://storage.example/sign/items/pub/photo.jpg?ttl=120');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('denies files outside the link, of a reassigned item, of a revoked link, or under a bad id — all the same 404', async () => {
    await expectDenied(await getFile(files.stranger));
    await expectDenied(await getFile(files.gone));
    await expectDenied(await getFile(files.pub, REVOKED));
    await expectDenied(await getFile('not-a-uuid'));
    await expectDenied(await getFile(files.pub, 'C'.repeat(43)));
    expect(db.signed).toEqual([]);
  });

  it('denies every file once the owner is blocked', async () => {
    owner().sharing_blocked = true;
    await expectDenied(await getFile(files.pub));
  });

  it('pending files only while the permission lasts — the moment it expires they are gone', async () => {
    await expectDenied(await getFile(files.pend1));
    owner().unapproved_sharing_mode = 'temporary';
    owner().unapproved_sharing_expires_at = new Date(Date.now() + 60_000).toISOString();
    expect((await getFile(files.pend1)).status).toBe(302);
    expect((await getFile(files.pend1, TOKEN, '?rendition')).headers.get('location')).toContain('items/pend/p1.webp');
    owner().unapproved_sharing_expires_at = new Date(Date.now() - 1000).toISOString();
    await expectDenied(await getFile(files.pend1));
    await expectDenied(await getFile(files.pend2));
  });
});

describe('/share/[token]', () => {
  it('is never indexed: robots metadata, and the proxy adds X-Robots-Tag and no-store', async () => {
    const meta = await page.generateMetadata();
    expect(meta.robots).toMatchObject({ index: false, follow: false });
    const proxy = await import('node:fs').then((fs) => fs.readFileSync('src/proxy.ts', 'utf8'));
    expect(proxy).toMatch(/startsWith\('\/share\/'\)[\s\S]{0,200}X-Robots-Tag', 'noindex, nofollow'[\s\S]{0,120}private, no-store/);
    const robots = await import('node:fs').then((fs) => fs.readFileSync('src/app/robots.ts', 'utf8'));
    expect(robots).toContain("'/share/'");
  });

  it('invalid, revoked or blocked: the calm 404, saying nothing about why', async () => {
    await expect(render('nope')).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(render(REVOKED)).rejects.toThrow('NEXT_NOT_FOUND');
    owner().sharing_blocked = true;
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
    const { default: Gone } = await import('@/app/share/[token]/not-found');
    const html = renderToStaticMarkup(await Gone());
    expect(html).toContain('This share link is no longer available');
    expect(html).not.toMatch(/blocked|revoked|owner/i);
  });

  it('renders the published item as a museum card, with its record link and token-bound media', async () => {
    const html = await render();
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('For the cousins');
    expect(html).toContain('Shared by');
    expect(html).toContain('Ruth Levi');
    expect(html).toContain('Wedding of Sara and Elijah');
    expect(html).toContain(`href="/portal/${ids.pub}"`);
    expect(html).toContain(`src="/api/shares/${TOKEN}/files/${files.pub}"`);
    expect(html).not.toContain('awaiting archive review');
  });

  it('STRICT REDACTION: a pending item is its files and an opaque label — no title, notes, tags, AI text, deletion note, file name or record link, in the payload or the HTML', async () => {
    owner().unapproved_sharing_mode = 'permanent';
    const share = (await loadShare(TOKEN))!;
    const payload = JSON.stringify(share.entries);
    const html = await render();
    for (const secret of SECRETS) {
      expect(payload).not.toContain(secret);
      expect(html).not.toContain(secret);
    }
    expect(html).toContain('data-files-only');
    expect(html).toContain('Item 2');
    expect(html).toContain('Files preview — awaiting archive review');
    expect(html).toContain('shown as files only');
    expect(html).toContain(`/api/shares/${TOKEN}/files/${files.pend1}?rendition`);
    expect(html).toContain('Page 1 of 2');
    // The PDF: its first-page preview, and "Open the file" to the original — never a frame onto Storage.
    expect(html).toContain(`href="/api/shares/${TOKEN}/files/${files.pend1}"`);
    expect(html).not.toContain('<iframe');
  });

  it('a valid link with nothing to show now: a calm empty state', async () => {
    db.tables.share_link_items = db.tables.share_link_items.filter((row) => row.item_id !== ids.pub);
    const html = await render();
    expect(html).toContain('No items are currently available in this link.');
    expect(html).not.toContain('SECRET');
  });

  it('in Hebrew too, with the owner’s words isolated for direction', async () => {
    db.lang = 'he';
    owner().unapproved_sharing_mode = 'permanent';
    const html = await render();
    expect(html).toContain('שותף על ידי');
    expect(html).toContain('תצוגת קבצים — ממתין לבדיקת הארכיון');
    expect(html).toContain('<bdi dir="auto"');
    for (const secret of SECRETS) expect(html).not.toContain(secret);
  });
});
