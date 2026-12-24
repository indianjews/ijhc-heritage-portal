import fs from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';

/**
 * Collection Upload, tidied (PR #50): no intro under the heading; one "Add
 * files" window; the year and "Date unknown" on one row; the attribution box
 * beside the consent; how files become items in a closed disclosure at the
 * bottom. And the drafts split by role (0058): staff on "Draft uploads",
 * everyone their own in My Space — in Hebrew (RTL) and English (LTR).
 */

const m = vi.hoisted(() => ({
  redirect: vi.fn((to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }); }),
  volunteer: null as null | { id: string },
  profile: null as null | { id: string; email: string; role: string },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/archive-upload', redirect: m.redirect }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars), language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile, getCurrentVolunteer: async () => m.volunteer }));
vi.mock('@/components/file-preview', () => ({ FilePreview: () => null, MediaCover: () => null, MediaBadge: () => null }));

const { ArchiveUploadFlow } = await import('@/components/archive-upload-flow');
const { default: DraftUploadsPage } = await import('@/app/archive-upload/drafts/page');
const { MySpace } = await import('@/components/my-space/my-space');
const { ArchiveNav } = await import('@/components/site-nav');

const HE = { ...en, ...(he as Record<string, string>) };
const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const tHe = (key: MessageKey) => HE[key];

function flow(expert: boolean, lang: 'he' | 'en') {
  return render(
    <MessagesProvider catalogue={lang === 'he' ? HE : en}>
      <div dir={lang === 'he' ? 'rtl' : 'ltr'} lang={lang}><ArchiveUploadFlow consentVersion="v1" expert={expert} /></div>
    </MessagesProvider>,
  );
}

beforeEach(() => { m.redirect.mockClear(); m.volunteer = null; m.profile = null; vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { drafts: [] } })))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe.each(['he', 'en'] as const)('the Collection Upload form (%s)', (lang) => {
  const say = (key: MessageKey) => (lang === 'he' ? tHe(key) : t(key));

  it('the year and “Date unknown” sit on one row, labelled and described', () => {
    const { container } = flow(true, lang);
    const row = container.querySelector('[data-dating-row]') as HTMLElement;
    expect(row.className).toMatch(/\bflex-row\b/);
    expect(row.className).toMatch(/\bitems-center\b/);
    const year = within(row).getByRole('textbox', { name: say('bulk.dating') });
    expect(year).toHaveAccessibleDescription(say('bulk.datingHint'));
    expect(year).toHaveAttribute('dir', 'ltr');
    expect(within(row).getByRole('checkbox', { name: say('bulk.dateUnknown') })).toBeInTheDocument();
    // The row is the whole field: no stacked label line between the legend and the input.
    expect(row.closest('fieldset')!.querySelectorAll(':scope > label')).toHaveLength(0);
  });

  it('experts: a compact attribution box beside the consent, two columns from tablet width', () => {
    const { container } = flow(true, lang);
    const pair = container.querySelector('[data-attribution-consent]') as HTMLElement;
    expect(pair.className).toMatch(/\bgrid\b/);
    expect(pair.className).toMatch(/md:grid-cols-2/);
    const [first, second] = [...pair.children] as HTMLElement[];
    expect(first).toHaveAttribute('data-attribution-box');
    expect(second).toHaveAttribute('data-consent-box');
    // Compact: the short hint, and no "nobody chosen" line.
    expect(within(first).getByText(say('attr.hintShort'))).toBeInTheDocument();
    expect(within(first).queryByText(say('attr.none'))).toBeNull();
    expect(within(first).getByRole('group', { name: say('attr.label') })).toBeInTheDocument();
    expect(within(second).getByRole('checkbox', { name: new RegExp(say('bulk.consent').slice(0, 12)) })).toBeInTheDocument();
  });

  it('a permitted uploader: the consent alone, full width (no attribution)', () => {
    const { container } = flow(false, lang);
    const pair = container.querySelector('[data-attribution-consent]') as HTMLElement;
    expect(pair.className).not.toMatch(/md:grid-cols-2/);
    expect(pair.querySelector('[data-attribution-box]')).toBeNull();
    expect(pair.querySelector('[data-consent-box]')).not.toBeNull();
  });

  it('how files become one item: a disclosure at the very bottom, closed until opened', () => {
    const { container } = flow(true, lang);
    const help = container.querySelector('[data-grouping-help]') as HTMLDetailsElement;
    expect(help.tagName).toBe('DETAILS');
    expect(help).not.toHaveAttribute('open');
    const summary = help.querySelector('summary')!;
    expect(summary).toHaveTextContent(say('archive.grouping.summary'));
    expect(summary.className).toMatch(/min-h-11/);
    // Below the send area, and outside the upload window.
    const send = screen.getByRole('heading', { level: 2, name: say('bulk.submitHeading') });
    expect(send.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('[data-upload-window]')!.contains(help)).toBe(false);
    expect(help.parentElement!.lastElementChild).toBe(help);
    fireEvent.click(summary);
    expect(help).toHaveAttribute('open');
    expect(within(help).getByText(say('archive.grouping.pages'))).toBeVisible();
    expect(within(help).getByText(say('archive.grouping.text'))).toBeVisible();
    expect(within(help).getByText(say('archive.grouping.drive'))).toBeInTheDocument();
  });

  it('the Drive paragraph is for experts only (they alone have Drive)', () => {
    const { container } = flow(false, lang);
    const help = container.querySelector('[data-grouping-help]') as HTMLElement;
    expect(within(help).queryByText(say('archive.grouping.drive'))).toBeNull();
  });

  it('one window for the files, with a single h2; the old intro and per-source explanations are gone', () => {
    const { container } = flow(true, lang);
    expect(container.querySelectorAll('[data-upload-window]')).toHaveLength(1);
    const window_ = container.querySelector('[data-upload-window]') as HTMLElement;
    expect(within(window_).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([say('archive.addFiles')]);
    expect(window_.textContent).not.toContain('__1');
    const modes = within(window_).getByRole('group', { name: say('archive.mode.label') });
    for (const b of within(modes).getAllByRole('button')) expect(b.className).toMatch(/min-h-11/);
  });
});

describe('/archive-upload/drafts — “Draft uploads”, staff only', () => {
  it('experts and administrators: one h1 and every draft', async () => {
    m.volunteer = { id: 'v' };
    render(<MessagesProvider catalogue={en}>{await DraftUploadsPage()}</MessagesProvider>);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([t('staging.draftsPage.title')]);
    expect(document.querySelector('[data-drafts-scope="staff"]')).not.toBeNull();
    expect(fetch).toHaveBeenCalledWith('/api/staging/drafts', undefined);
  });

  it('a permitted uploader is sent to their own drafts in My Space; signed out → sign in', async () => {
    m.profile = { id: 'p', email: 'p@example.org', role: 'pending' };
    await expect(DraftUploadsPage()).rejects.toMatchObject({ to: '/my-space#my-drafts' });
    m.profile = null;
    await expect(DraftUploadsPage()).rejects.toMatchObject({ to: '/login?next=/archive-upload/drafts' });
  });

  it('is in the staff menu, lit on its own page; never in a pending account’s', () => {
    render(<MessagesProvider catalogue={HE}><ArchiveNav profile={{ id: 'v', role: 'volunteer', email: 'v@example.org' } as never} queueCount={0} layout="bar" /></MessagesProvider>);
    expect(screen.getByRole('link', { name: 'העלאות טיוטה' })).toHaveAttribute('href', '/archive-upload/drafts');
    cleanup();
    const { container } = render(<MessagesProvider catalogue={HE}><ArchiveNav profile={{ id: 'p', role: 'pending', email: 'p@example.org' } as never} queueCount={0} layout="bar" /></MessagesProvider>);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('My Space: my draft uploads', () => {
  const sharing = { available: true, canShare: false, sharingBlocked: false, canShareUnapproved: false, unapprovedSharingMode: 'disabled', unapprovedSharingExpiresAt: null, links: [] } as never;

  it('shown to someone who may use Collection Upload, asking only for their own', async () => {
    render(<MessagesProvider catalogue={HE}><MySpace items={[]} sharing={sharing} collectionUpload /></MessagesProvider>);
    const section = await screen.findByRole('region', { name: 'העלאות הטיוטה שלי' });
    expect(section).toHaveAttribute('id', 'my-drafts');
    expect(fetch).toHaveBeenCalledWith('/api/staging/drafts?mine=1', undefined);
    expect(await within(section).findByText(tHe('staging.drafts.mineNone'))).toBeInTheDocument();
  });

  it('hidden — and never asked for — for everyone else', () => {
    render(<MessagesProvider catalogue={en}><MySpace items={[]} sharing={sharing} /></MessagesProvider>);
    expect(screen.queryByRole('region', { name: t('staging.drafts.mineHeading') })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('0058 — owner-scoped staging drafts', () => {
  const sql = fs.readFileSync('supabase/migrations/0058_own_staging_drafts.sql', 'utf8');
  it('adds only owner policies (created_by = auth.uid(), while can_archive_upload()), no grants', () => {
    expect(sql).toMatch(/^begin;/m);
    expect(sql).toMatch(/^commit;/m);
    expect(sql).toContain('created_by = auth.uid()');
    expect(sql).toContain('public.can_archive_upload()');
    expect(sql).not.toMatch(/^\s*grant (select|insert|update|delete|all)/im);
    for (const policy of ['staging_drafts_owner_read', 'staging_drafts_owner_update', 'staging_folders_owner_all', 'staging_items_owner_all', 'staging_files_owner_update']) {
      expect(sql).toContain(`create policy ${policy}`);
    }
    // Owners never re-own a draft or change its status: no new column grants.
    expect(sql).not.toContain('grant update (created_by');
  });
  it('the runbook has its undo', () => {
    const row = fs.readFileSync('docs/RUNBOOK.md', 'utf8').split('\n').find((line) => line.startsWith('| 0058 |'))!;
    expect(row).toContain('drop policy if exists staging_drafts_owner_read');
    expect(row).toContain('drop function if exists public.owns_staging_draft');
  });
});
