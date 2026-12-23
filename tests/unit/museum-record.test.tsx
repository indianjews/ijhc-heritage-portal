import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { facetOptions } from '@/lib/items/portal-facets';

/**
 * The record page in the museum design (PR #33): the way back (search and
 * home) and a breadcrumb, the framed viewer, the indigo category badge, tag
 * chips that open the search, and every feature the page already had.
 */

const m = vi.hoisted(() => ({ code: 'en', expert: null as null | { id: string }, translated: false }));
const related = facetOptions([]);
related.period = [{ value: '1950s', label: '1950s', count: 2 }];
const page2 = { id: 'f2', mime_type: 'image/jpeg', byte_size: 2048, width: 800, height: 600, duration_ms: null, preview_path: null };
const record = {
  id: 'r1', title: 'Ketubah of Sarah and David', description: 'A marriage contract.', category: 'documents', community: 'cochin',
  source: 'Sarah Levi', collector_name: null, source_url: null, provenance: 'Family papers', period: '1950s', origin_place: 'Kochi',
  language: 'Hebrew', created_at: '2026-01-01T00:00:00Z', reviewed_at: '2026-02-01T00:00:00Z',
  file: { ...page2, id: 'f1' }, files: [{ ...page2, id: 'f1' }, page2], keywords: ['Wedding', 'Synagogue'],
  fields: [{ id: 'one', field_key: 'material', value: 'Parchment' }],
};
vi.mock('@/lib/supabase/server', () => ({ getCurrentVolunteer: async () => m.expert }));
vi.mock('@/lib/items/public-tokens', () => ({ publicToken: () => 'token' }));
vi.mock('@/components/record-feedback', () => ({ RecordFeedback: ({ expert }: { expert: boolean }) => <section aria-label="feedback" data-expert={expert} /> }));
vi.mock('@/components/record-edit-link', () => ({ RecordEditLink: () => <span data-edit-link>edit</span> }));
vi.mock('@/components/translation-request', () => ({ TranslationRequest: () => <button type="button">translate</button> }));
vi.mock('@/lib/items/queries', () => ({
  readRecordComments: async () => [], readRecordCorrections: async () => [], readApproverName: async () => 'Ruth',
  getPublishedItem: async () => record, getRelatedValueCounts: async () => related, getKeywordLabels: async () => (m.code === 'he' ? { Wedding: 'חתונה' } : {}),
}));
vi.mock('@/lib/vocabulary/queries', () => ({ listItemFamilies: async () => [{ id: 'fam', name: 'Levi family' }] }));
vi.mock('@/lib/translate/render', () => ({
  present: async () => ({ item: record, language: { code: m.code, label_native: m.code === 'he' ? 'עברית' : 'English' }, translated: m.translated, wanted: m.translated, showingOriginal: false }),
}));
vi.mock('@/lib/i18n', () => ({
  getMessages: async () => {
    const catalogue = m.code === 'he' ? { ...en, ...(he as Record<string, string>) } : (en as Record<string, string>);
    return { language: { code: m.code }, t: (key: MessageKey, vars?: Record<string, string | number>) => format(catalogue[key] ?? en[key], vars) };
  },
}));
vi.mock('@/components/reveal', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));
vi.mock('@/components/community-mark', () => ({ CommunityMark: () => <span>Cochin</span> }));
vi.mock('@/components/file-preview', () => ({ FilePreview: ({ file, alt }: { file: { id: string } | null; alt: string }) => <span data-file={file?.id} data-alt={alt} /> }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), usePathname: () => '/portal/r1' }));

const { default: RecordPage } = await import('@/app/portal/[id]/page');
const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const show = async () => render(await RecordPage({ params: Promise.resolve({ id: 'r1' }), searchParams: Promise.resolve({}) }));

beforeEach(() => { m.code = 'en'; m.expert = null; m.translated = false; });
afterEach(() => cleanup());

describe('the record page in the museum design', () => {
  it('two ways back and a breadcrumb that marks this record as the current page', async () => {
    await show();
    const nav = screen.getByRole('navigation', { name: t('record.breadcrumb') });
    const back = within(nav).getByRole('link', { name: t('record.backToPortal') });
    expect(back).toHaveAttribute('href', '/portal');
    expect(back).toHaveClass('min-h-11');
    expect(back.querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    expect(within(nav).getByRole('link', { name: t('nav.home') })).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: t('rd.portal.title') })).toHaveAttribute('href', '/portal');
    expect(within(nav).getByText(record.title)).toHaveAttribute('aria-current', 'page');
  });

  it('one h1; the indigo category badge and tag chips open the search; the viewer is framed', async () => {
    const { container } = await show();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(record.title);
    const badge = screen.getByRole('link', { name: t('record.related', { field: t('filters.category'), value: t('category.documents') }) });
    expect(badge).toHaveAttribute('href', '/portal?category=documents');
    expect(badge).toHaveClass('bg-[var(--rd-indigo)]', 'text-white', 'min-h-11');
    const tags = screen.getByRole('list', { name: t('rd.portal.tags') });
    // Every tag links, even one no other record shares (this record is always a result).
    expect(within(tags).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/portal?keyword=Wedding', '/portal?keyword=Synagogue']);
    for (const chip of within(tags).getAllByRole('link')) expect(chip).toHaveClass('min-h-11');
    // The main viewer and every page of the record.
    expect([...container.querySelectorAll('[data-file]')].map((el) => el.getAttribute('data-file'))).toEqual(['f1', 'f1', 'f2']);
    expect(container.querySelector('[data-file="f1"]')!.closest('div.rounded-2xl')!.className).toContain('bg-[var(--rd-card)]');
  });

  it('keeps everything the page had: fields, credit, approval, edit link, feedback, translation', async () => {
    m.expert = { id: 'e' };
    m.translated = true;
    await show();
    for (const label of ['record.provenance', 'record.contributor', 'record.period', 'record.placeOfOrigin', 'record.language', 'record.added', 'record.file', 'record.dimensions'] as const) {
      expect(screen.getByText(t(label))).toBeInTheDocument();
    }
    expect(screen.getByText('Parchment')).toBeInTheDocument();
    expect(screen.getByText('800 × 600 px')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: t('record.personLink', { name: 'Sarah Levi' }) }).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: t('credit.terms') })).toHaveAttribute('href', '/terms');
    expect(screen.getByText(t('public.approved', { name: 'Ruth', date: new Date(record.reviewed_at).toLocaleDateString('en', { timeZone: 'UTC' }) }))).toBeInTheDocument();
    expect(document.querySelector('[data-edit-link]')).not.toBeNull();
    expect(screen.getByRole('region', { name: 'feedback' })).toHaveAttribute('data-expert', 'true');
    expect(screen.getByRole('link', { name: t('public.review') })).toHaveAttribute('href', '/review/corrections');
    expect(screen.getByRole('link', { name: t('translation.showOriginal') })).toHaveAttribute('href', '/portal/r1?original=1');
    expect(screen.getByRole('button', { name: 'translate' })).toBeInTheDocument();
    expect(screen.getByText('Levi family')).toBeInTheDocument();
    // The period is shared with another record, so it still links into the search.
    expect(screen.getByRole('link', { name: t('record.related', { field: t('filters.period'), value: '1950s' }) })).toHaveAttribute('href', '/portal?period=1950s');
  });

  it('reads in Hebrew: the way back, home, and the translated tag', async () => {
    m.code = 'he';
    await show();
    expect(screen.getByRole('link', { name: 'חזרה לחיפוש' })).toHaveAttribute('href', '/portal');
    expect(screen.getByRole('link', { name: 'דף הבית' })).toHaveAttribute('href', '/');
    expect(screen.getByText('חתונה').closest('a')).toHaveAttribute('href', '/portal?keyword=Wedding');
  });
});
