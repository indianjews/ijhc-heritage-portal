import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';
import type { ReviewQueueItem } from '@/lib/types';

/**
 * The relevance score (0057) where reviewers see it: a compact strip on each
 * /review card, an advisory card on /review/[id], and a filter — in Hebrew
 * (right to left) and English. Never colour alone; nothing noisy without a score.
 */

vi.mock('next/navigation', () => ({ usePathname: () => '/review', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/file-preview', () => ({ FilePreview: () => null, MediaCover: () => null, MediaBadge: () => null }));

const { RelevanceAssessment, RelevanceStrip } = await import('@/components/relevance-indicator');
const { ReviewQueue } = await import('@/components/review-queue');

const HE = he as Record<string, string>;
const r = (score: number, decision: 'ACCEPT' | 'REVIEW' | 'REJECT', community: string, reason: string, reasonHe: string) =>
  ({ score, decision, community, reason, reasonHe }) as const;
const SAMPLES = [
  r(92, 'ACCEPT', 'Cochin', 'Paradesi synagogue ketubah', 'כתובה מבית הכנסת פרדסי'),
  r(54, 'REVIEW', 'General', 'Indian-Jewish coexistence exhibition', 'תערוכה על דו-קיום יהודי-הודי'),
  r(18, 'REJECT', 'None', 'Hindu temple, no Jewish link', 'מקדש הינדי, בלי קשר יהודי'),
] as never[];
const inHebrew = (node: React.ReactNode) => render(<MessagesProvider catalogue={{ ...en, ...HE }}><div dir="rtl" lang="he">{node}</div></MessagesProvider>);
const inEnglish = (node: React.ReactNode) => render(<MessagesProvider catalogue={en}><div dir="ltr" lang="en">{node}</div></MessagesProvider>);
afterEach(() => localStorage.clear());

describe('the strip on a /review card', () => {
  it.each([
    [0, '92%', 'מתאים', 'Suitable', 'ACCEPT', 'bg-[#dcfce7]', 'lucide-circle-check', 'יהודי קוצ\'ין', 'Cochin'],
    [1, '54%', 'לבדיקה', 'Needs check', 'REVIEW', 'bg-[#fef3c7]', 'lucide-triangle-alert', 'כללי', 'General'],
    [2, '18%', 'ספק רלוונטיות', 'Doubtful relevance', 'REJECT', 'bg-[#ffe4e6]', 'lucide-circle-x', null, null],
  ])('band %i: score, words, icon and colour; the community; the reason in the reader’s language', (i, score, heBand, enBand, decision, colour, icon, heCommunity, enCommunity) => {
    const sample = SAMPLES[i] as { reason: string; reasonHe: string };
    const hebrew = inHebrew(<RelevanceStrip relevance={SAMPLES[i]} />);
    const pill = hebrew.container.querySelector(`[data-relevance-band="${decision}"]`) as HTMLElement;
    expect(pill).toHaveTextContent(`${HE['review6.label']}: ${score} · ${heBand}`);
    expect(pill.className).toContain(colour);
    expect(pill.querySelector(`svg.${icon}`)).toHaveAttribute('aria-hidden', 'true');
    if (heCommunity) expect(hebrew.container.querySelector('[data-relevance-community]')).toHaveTextContent(heCommunity);
    else expect(hebrew.container.querySelector('[data-relevance-community]')).toBeNull(); // 'None' shows no badge
    expect(within(hebrew.container).getByText(sample.reasonHe)).toHaveAttribute('dir', 'auto');
    expect(within(hebrew.container).queryByText(sample.reason)).toBeNull();
    hebrew.unmount();
    const english = inEnglish(<RelevanceStrip relevance={SAMPLES[i]} />);
    expect(english.container.querySelector('[data-relevance-band]')).toHaveTextContent(`AI relevance: ${score} · ${enBand}`);
    if (enCommunity) expect(english.container.querySelector('[data-relevance-community]')).toHaveTextContent(enCommunity);
    expect(within(english.container).getByText(sample.reason)).toBeInTheDocument();
  });

  it('no score: nothing at all', () => {
    const { container } = inHebrew(<RelevanceStrip relevance={null} />);
    expect(container.innerHTML).toBe('<div dir="rtl" lang="he"></div>');
  });
});

describe('the advisory card on /review/[id]', () => {
  it('labelled, says it is advisory, and lists score, community and reason — in Hebrew', () => {
    inHebrew(<RelevanceAssessment relevance={SAMPLES[0]} />);
    const card = screen.getByRole('region', { name: HE['review6.heading'] });
    expect(card).toHaveTextContent(HE['review6.advisory']);
    expect(within(card).getByText(HE['review6.score']).tagName).toBe('DT');
    expect(card).toHaveTextContent('יהודי קוצ\'ין');
    expect(card).toHaveTextContent('כתובה מבית הכנסת פרדסי');
  });
  it('no score yet: a quiet note, in English', () => {
    inEnglish(<RelevanceAssessment relevance={null} />);
    expect(screen.getByRole('region', { name: 'AI Relevance Assessment' })).toHaveTextContent(en['review6.none']);
  });
  it('“None” community: said in words, not left blank', () => {
    inEnglish(<RelevanceAssessment relevance={SAMPLES[2]} />);
    expect(screen.getByText(en['review6.community.none'])).toBeInTheDocument();
  });
});

describe('the /review queue', () => {
  const item = (id: string, title: string, score: number | null) => ({
    id, title, category: 'documents', status: 'pending', access: 'public', community: 'cochin', keywords: [], contributor_keywords: [], created_at: '2026-12-01', file: null,
    analysis: score === null ? { summary: 'x', keywords: [] } : { summary: 'x', keywords: [], ai_relevance_score: score, ai_relevance_community: 'Cochin', ai_relevance_reason: 'reason', ai_relevance_reason_he: 'סיבה' },
    contributor_description: null, aiReading: null, contributor_delete_requested: false, contributor_delete_note: null,
  }) as unknown as ReviewQueueItem;
  const items = [item('a', 'Ketubah', 92), item('b', 'Exhibition', 54), item('c', 'Temple', 18), item('d', 'Old record', null)];

  it('each card shows its own band; a card without a score shows none', () => {
    const { container } = inHebrew(<ReviewQueue items={items} />);
    const bands = [...container.querySelectorAll('[data-queue-card]')].map((card) => card.querySelector('[data-relevance-band]')?.getAttribute('data-relevance-band') ?? null);
    expect(bands).toEqual(['ACCEPT', 'REVIEW', 'REJECT', null]);
  });

  it('the relevance filter narrows the queue to one band, or to the unassessed; and clears', () => {
    inHebrew(<ReviewQueue items={items} />);
    const filter = screen.getByRole('combobox', { name: HE['review6.filter'] });
    const titles = () => screen.queryAllByRole('link').map((a) => a.textContent).filter((text) => ['Ketubah', 'Exhibition', 'Temple', 'Old record'].includes(text ?? ''));
    expect(within(filter).getAllByRole('option').map((o) => o.textContent)).toEqual([HE['filters.all'], HE['review6.filter.accept'], HE['review6.filter.review'], HE['review6.filter.reject'], HE['review6.filter.none']]);
    fireEvent.change(filter, { target: { value: 'review' } });
    expect(titles()).toEqual(['Exhibition']);
    fireEvent.change(filter, { target: { value: 'reject' } });
    expect(titles()).toEqual(['Temple']);
    fireEvent.change(filter, { target: { value: 'none' } });
    expect(titles()).toEqual(['Old record']);
    fireEvent.click(screen.getByRole('button', { name: HE['filters.clear'] }));
    expect(titles()).toEqual(['Ketubah', 'Exhibition', 'Temple', 'Old record']);
  });
});
