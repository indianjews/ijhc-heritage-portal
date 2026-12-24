import { NextRequest } from 'next/server';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import type { Profile } from '@/lib/types';

/**
 * Creating and revoking family share links (0053), and the administrators'
 * sharing controls — API and screen. The token resolution itself is covered
 * end to end in share-viewer.test.tsx.
 */

const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = '0bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const A = '10000000-0000-4000-8000-00000000000a';
const B = '10000000-0000-4000-8000-00000000000b';
const LINK = '30000000-0000-4000-8000-000000000001';

const m = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  admin: null as null | Record<string, unknown>,
  items: [] as Record<string, unknown>[],
  create: vi.fn(),
  revoke: vi.fn(),
  revokeAll: vi.fn(async () => 3),
  setSharing: vi.fn(async () => true),
  list: vi.fn(async () => [] as unknown[]),
}));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (k: MessageKey, v?: Record<string, string | number>) => format(en[k], v), language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile, getCurrentAdmin: async () => m.admin }));
vi.mock('@/lib/sharing/server', () => ({
  readItemsForSharing: async (ids: string[]) => m.items.filter((item) => ids.includes(item.id as string)),
  createShareLink: m.create, revokeShareLink: m.revoke, revokeAllShareLinks: m.revokeAll, listMyShares: m.list,
  withPreviews: async (links: unknown[]) => links,
  // The real loader's shape, over the real rules.
  loadMySharing: async (profile: Record<string, unknown>) => {
    const engine = await import('@/lib/sharing/engine');
    return {
      available: true, canShare: engine.canCreateShareLinks(profile as never), sharingBlocked: profile.sharing_blocked === true,
      canShareUnapproved: engine.canShareUnapprovedItems(profile as never, new Date()),
      unapprovedSharingMode: profile.unapproved_sharing_mode ?? 'disabled', unapprovedSharingExpiresAt: profile.unapproved_sharing_expires_at ?? null,
      links: await m.list(),
    };
  },
}));
vi.mock('@/lib/vocabulary/mutations', () => ({ setAccountSharing: m.setSharing }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const shares = await import('@/app/api/my-shares/route');
const one = await import('@/app/api/my-shares/[id]/route');
const adminRoute = await import('@/app/api/manage/accounts/[id]/sharing/route');
const { SharingControls } = await import('@/components/sharing-controls');
const { AccountManager } = await import('@/components/account-manager');

let ip = 0;
const post = (body: unknown) => shares.POST(new NextRequest('https://a.example/api/my-shares', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.${ip++ % 250}.1` }, body: JSON.stringify(body),
}));
const del = (id = LINK) => one.DELETE(new NextRequest(`https://a.example/api/my-shares/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ id }) });
const patchAdmin = (body: unknown, id = OTHER) => adminRoute.PATCH(new NextRequest(`https://a.example/api/manage/accounts/${id}/sharing`, {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id }) });
const code = async (response: Response) => ((await response.json()) as { error?: { code: string } }).error?.code;

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, status: 'accepted', access: 'public', category: 'documents', deleted_at: null, uploaded_by: ME, attributed_user_id: null,
  title: 't', period: null, origin_place: null, keywords: [], contributor_keywords: [], created_at: '2026-12-01', files: [], ...over,
});

beforeEach(() => {
  m.profile = { id: ME, role: 'volunteer', email: 'me@example.org', sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null };
  m.admin = null;
  m.items = [item(A), item(B, { status: 'pending', category: null })];
  m.create.mockReset().mockImplementation(async (input: Record<string, unknown>) => ({ id: LINK, path: `/share/${'x'.repeat(43)}`, mode: input.mode }));
  m.revoke.mockReset().mockResolvedValue('revoked');
  m.revokeAll.mockClear();
  m.setSharing.mockReset().mockResolvedValue(true);
});

describe('GET /api/my-shares', () => {
  it('401 signed out; the capability summary and links, never cached', async () => {
    m.profile = null;
    expect((await shares.GET()).status).toBe(401);
    m.profile = { id: ME, role: 'volunteer', sharing_blocked: false, unapproved_sharing_mode: 'temporary', unapproved_sharing_expires_at: '2099-01-01T00:00:00Z' };
    const response = await shares.GET();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect((await response.json()).data).toEqual({
      canShare: true, sharingBlocked: false, canShareUnapproved: true, unapprovedSharingMode: 'temporary',
      unapprovedSharingExpiresAt: '2099-01-01T00:00:00Z', links: [],
    });
  });
});

describe('POST /api/my-shares', () => {
  it('401 signed out; 403 for a blocked account (contributor or expert), with plain words', async () => {
    m.profile = null;
    expect((await post({ mode: 'single', itemId: A })).status).toBe(401);
    for (const role of ['pending', 'volunteer']) {
      m.profile = { id: ME, role, sharing_blocked: true };
      const blocked = await post({ mode: 'single', itemId: A });
      expect(blocked.status).toBe(403);
      expect(await code(blocked)).toBe('sharing_blocked');
      expect((await post({ mode: 'single', itemId: A }).then((r) => r.json())).error.message).toBe(en['share.err.blocked']);
    }
    expect(m.create).not.toHaveBeenCalled();
  });

  it('a contributor’s pending account shares its published items; its pending ones need the permission', async () => {
    m.profile = { id: ME, role: 'pending', sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null };
    expect((await post({ mode: 'single', itemId: A })).status).toBe(201);
    expect(m.create).toHaveBeenLastCalledWith({ ownerId: ME, title: null, mode: 'single', itemIds: [A] });
    expect(await code(await post({ mode: 'single', itemId: B }))).toBe('unapproved_needs_permission');
    m.profile = { ...m.profile, unapproved_sharing_mode: 'temporary', unapproved_sharing_expires_at: new Date(Date.now() + 86_400_000).toISOString() };
    expect((await post({ mode: 'single', itemId: B })).status).toBe(201);
  });

  it('only the three shapes; an owner id or anything extra is refused', async () => {
    for (const body of [{ mode: 'single' }, { mode: 'single', itemId: A, ownerId: OTHER }, { mode: 'selection', itemIds: [] }, { mode: 'tags', tagFilters: [] }, { mode: 'all' }]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(m.create).not.toHaveBeenCalled();
  });

  it('every selected item must be the caller’s: 404 for unknown or binned, 403 for someone else’s', async () => {
    expect((await post({ mode: 'selection', itemIds: [A, '10000000-0000-4000-8000-00000000000c'] })).status).toBe(404);
    m.items.push(item('10000000-0000-4000-8000-00000000000d', { deleted_at: '2026-12-01' }));
    expect((await post({ mode: 'single', itemId: '10000000-0000-4000-8000-00000000000d' })).status).toBe(404);
    m.items.push(item('10000000-0000-4000-8000-00000000000e', { uploaded_by: ME, attributed_user_id: OTHER }));
    expect((await post({ mode: 'selection', itemIds: [A, '10000000-0000-4000-8000-00000000000e'] })).status).toBe(403);
    expect(m.create).not.toHaveBeenCalled();
  });

  it('only pending items, without the permission: 403 that explains, and no dead link', async () => {
    const response = await post({ mode: 'single', itemId: B });
    expect(response.status).toBe(403);
    expect(await code(response)).toBe('unapproved_needs_permission');
    expect((await post({ mode: 'single', itemId: B }).then((r) => r.json())).error.message).toBe(en['share.err.unapproved']);
    expect(m.create).not.toHaveBeenCalled();
  });

  it('creates a link: published + pending mixed (pending hidden for now), pending with permission, and tags', async () => {
    const mixed = await post({ mode: 'selection', itemIds: [A, B], title: '  For the cousins ' });
    expect(mixed.status).toBe(201);
    expect((await mixed.json()).data.hiddenNow).toBe(1);
    expect(m.create).toHaveBeenLastCalledWith({ ownerId: ME, title: 'For the cousins', mode: 'selection', itemIds: [A, B] });
    m.profile = { ...m.profile, unapproved_sharing_mode: 'permanent' };
    expect((await post({ mode: 'single', itemId: B })).status).toBe(201);
    expect((await post({ mode: 'tags', tagFilters: ['Wedding', 'Bombay'], tagMatchMode: 'or' })).status).toBe(201);
    expect(m.create).toHaveBeenLastCalledWith({ ownerId: ME, title: null, mode: 'tags', tagFilters: ['Wedding', 'Bombay'], tagMatchMode: 'or' });
  });
});

describe('DELETE /api/my-shares/[id]', () => {
  it('401 signed out; 404 unknown; 403 someone else’s; revokes the caller’s own', async () => {
    m.profile = null;
    expect((await del()).status).toBe(401);
    m.profile = { id: ME, role: 'volunteer' };
    expect((await del('nope')).status).toBe(404);
    m.revoke.mockResolvedValueOnce('not_found');
    expect((await del()).status).toBe(404);
    m.revoke.mockResolvedValueOnce('not_yours');
    expect((await del()).status).toBe(403);
    expect((await del()).status).toBe(200);
    expect(m.revoke).toHaveBeenLastCalledWith(LINK, ME);
  });
});

describe('PATCH /api/manage/accounts/[id]/sharing', () => {
  const future = () => new Date(Date.now() + 7 * 86_400_000).toISOString();

  it('administrators only: 401 signed out, 403 for an expert or a contributor', async () => {
    m.profile = null;
    expect((await patchAdmin({ sharingBlocked: true })).status).toBe(401);
    m.profile = { id: ME, role: 'volunteer' };
    expect((await patchAdmin({ sharingBlocked: true })).status).toBe(403);
    m.profile = { id: ME, role: 'pending' };
    expect((await patchAdmin({ unapprovedMode: 'permanent' })).status).toBe(403);
    expect(m.setSharing).not.toHaveBeenCalled();
  });

  it('blocks and unblocks, and can revoke every link with the block', async () => {
    m.admin = { id: ME, role: 'admin' };
    expect((await patchAdmin({ sharingBlocked: true, revokeLinks: true })).status).toBe(200);
    expect(m.setSharing).toHaveBeenLastCalledWith(OTHER, { sharingBlocked: true, unapprovedMode: undefined, unapprovedExpiresAt: null }, ME);
    expect(m.revokeAll).toHaveBeenCalledWith(OTHER);
    expect((await patchAdmin({ sharingBlocked: false })).status).toBe(200);
    expect(m.setSharing).toHaveBeenLastCalledWith(OTHER, expect.objectContaining({ sharingBlocked: false }), ME);
  });

  it('sets the pending-item permission: off, temporary until a future date, permanent', async () => {
    m.admin = { id: ME, role: 'admin' };
    const until = future();
    expect((await patchAdmin({ unapprovedMode: 'temporary', unapprovedExpiresAt: until })).status).toBe(200);
    expect(m.setSharing).toHaveBeenLastCalledWith(OTHER, { sharingBlocked: undefined, unapprovedMode: 'temporary', unapprovedExpiresAt: until }, ME);
    expect((await patchAdmin({ unapprovedMode: 'permanent' })).status).toBe(200);
    expect((await patchAdmin({ unapprovedMode: 'disabled' })).status).toBe(200);
  });

  it('a temporary permission needs a future end within a year; the others have none; unknown fields and accounts are refused', async () => {
    m.admin = { id: ME, role: 'admin' };
    expect((await patchAdmin({ unapprovedMode: 'temporary' })).status).toBe(400);
    const past = await patchAdmin({ unapprovedMode: 'temporary', unapprovedExpiresAt: '2020-01-01T00:00:00Z' });
    expect(past.status).toBe(400);
    expect((await past.json()).error.message).toBe(en['share.admin.err.expiry.past']);
    expect((await patchAdmin({ unapprovedMode: 'temporary', unapprovedExpiresAt: new Date(Date.now() + 400 * 86_400_000).toISOString() })).status).toBe(400);
    expect((await patchAdmin({ unapprovedMode: 'permanent', unapprovedExpiresAt: future() })).status).toBe(400);
    expect((await patchAdmin({ unapprovedExpiresAt: future() })).status).toBe(400);
    expect((await patchAdmin({ sharingBlocked: true, role: 'admin' })).status).toBe(400);
    expect((await patchAdmin({ sharingBlocked: true }, 'nope')).status).toBe(404);
    m.setSharing.mockResolvedValueOnce(false);
    expect((await patchAdmin({ sharingBlocked: true })).status).toBe(404);
  });
});

describe('SharingControls (Account Management)', () => {
  const profile = (over: Partial<Profile> = {}): Profile => ({
    id: OTHER, email: 'ruth@example.org', full_name: 'Ruth Levi', role: 'volunteer', created_at: '2026-01-01',
    sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null, ...over,
  } as Profile);
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { saved: true } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    refresh.mockClear();
  });
  const NOW = new Date('2026-12-24T12:00:00Z');

  it('shows the status pills: blocked, temporary until a date, expired, permanent, and the active links', () => {
    const { rerender, container } = render(<SharingControls profile={profile({ sharing_blocked: true })} activeLinks={2} now={NOW} />);
    expect(screen.getByText('Sharing blocked')).toBeTruthy();
    expect(screen.getByText('2 active links')).toBeTruthy();
    expect(screen.getByText('Pending-item sharing: off')).toBeTruthy();
    rerender(<SharingControls profile={profile({ unapproved_sharing_mode: 'temporary', unapproved_sharing_expires_at: '2027-01-10T00:00:00Z' })} activeLinks={0} now={NOW} />);
    expect(screen.getByText(/^Pending-item sharing: until /)).toBeTruthy();
    rerender(<SharingControls profile={profile({ unapproved_sharing_mode: 'temporary', unapproved_sharing_expires_at: '2026-12-01T00:00:00Z' })} activeLinks={0} now={NOW} />);
    expect(screen.getByText('Pending-item sharing: expired')).toBeTruthy();
    rerender(<SharingControls profile={profile({ unapproved_sharing_mode: 'permanent' })} activeLinks={0} now={NOW} />);
    expect(screen.getByText('Pending-item sharing: permanent')).toBeTruthy();
    expect(container.querySelector('[class*="outline-none"]')).toBeNull();
  });

  it('a named disclosure; blocking with active links asks first, and can revoke them too', async () => {
    render(<SharingControls profile={profile()} activeLinks={2} now={NOW} />);
    const toggle = screen.getByRole('button', { name: 'Manage sharing: Ruth Levi' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(en['share.admin.blockExplain'])).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Block sharing' })[0]);
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('This person has 2 active links. They will stop working immediately.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Block sharing' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/manage/accounts/${OTHER}/sharing`);
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ sharingBlocked: true, revokeLinks: true });
    expect((await screen.findByRole('status')).textContent).toBe(en['share.admin.blockedDone']);
  });

  it('grants a temporary permission from a preset; a past date is announced as an error, not sent', async () => {
    render(<SharingControls profile={profile()} activeLinks={0} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing: Ruth Levi' }));
    const group = screen.getByRole('group', { name: 'Sharing items not yet reviewed' });
    fireEvent.click(within(group).getByRole('radio', { name: 'Temporary' }));
    const date = screen.getByLabelText('Until (inclusive)') as HTMLInputElement;
    fireEvent.change(date, { target: { value: '2001-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save permission' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en['share.admin.err.expiry.past']);
    expect(date.getAttribute('aria-invalid')).toBe('true');
    expect(date.getAttribute('aria-describedby')).toBe(alert.id);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save permission' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(body.unapprovedMode).toBe('temporary');
    expect(Date.parse(body.unapprovedExpiresAt)).toBeGreaterThan(Date.now() + 29 * 86_400_000);
  });

  it('an error from the server is announced', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: { message: 'Only administrators can change sharing permissions.' } }), { status: 403 }));
    render(<SharingControls profile={profile({ sharing_blocked: true })} activeLinks={0} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing: Ruth Levi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Unblock sharing' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Only administrators can change sharing permissions.');
  });
});

describe('AccountManager: sharing controls on every account', () => {
  it('contributors (pending), experts and administrators each get pills, a link count and "Manage sharing"', () => {
    const account = (id: string, role: string, email: string): Profile => ({ id, email, full_name: email.split('@')[0], role, created_at: '2026-01-01' } as Profile);
    const { container } = render(<AccountManager
      accounts={[account(OTHER, 'pending', 'donor@example.org'), account(B, 'volunteer', 'expert@example.org'), account(ME, 'admin', 'me@example.org')]}
      currentId={ME} shareCounts={{ [OTHER]: 4 }} />);
    expect(container.querySelectorAll('[data-sharing-controls]')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Manage sharing: donor' })).toBeTruthy();
    expect(screen.getByText('4 active links')).toBeTruthy();
  });
});
