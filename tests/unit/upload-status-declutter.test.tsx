import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import { MessagesProvider } from '@/lib/i18n/provider';
import { latestOf, partitionBatches, RECENT_BATCH_MS } from '@/lib/batches/progress';

/** /review/upload-status: finished batches older than 72 hours fold away below the main list. */

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const m = vi.hoisted(() => ({ status: null as unknown }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/review/upload-status', redirect: vi.fn() }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('@/lib/ai/spend', () => ({ readSpendToday: async () => ({ capped: false, usd: 0, capUsd: 50, recorded: true }) }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => ({ id: 'v', role: 'volunteer' }),
  getCurrentVolunteer: async () => ({ id: 'v', role: 'volunteer' }),
}));
vi.mock('@/lib/batches/queries', () => ({ readUploadStatus: async () => m.status }));
vi.mock('@/lib/items/queue-runs', () => ({ readLatestQueueRuns: async () => null }));
const { default: UploadStatusPage } = await import('@/app/review/upload-status/page');

const NOW = new Date('2026-12-21T12:00:00Z');
const hoursAgo = (h: number, from = NOW) => new Date(from.getTime() - h * 3_600_000).toISOString();

describe('partitionBatches', () => {
  const batch = (name: string, waiting: number, lastActivityAt: string | null) => ({ name, waiting, lastActivityAt });

  it('keeps anything still waiting for the AI, however old', () => {
    const { activeOrRecent, olderCompleted } = partitionBatches([batch('old but waiting', 2, hoursAgo(24 * 30))], NOW);
    expect(activeOrRecent.map((b) => b.name)).toEqual(['old but waiting']);
    expect(olderCompleted).toEqual([]);
  });

  it('keeps a finished batch active within the last 72 hours, including at exactly 72', () => {
    const { activeOrRecent } = partitionBatches([batch('yesterday', 0, hoursAgo(24)), batch('edge', 0, hoursAgo(72))], NOW);
    expect(activeOrRecent.map((b) => b.name)).toEqual(['yesterday', 'edge']);
    expect(RECENT_BATCH_MS).toBe(72 * 3_600_000);
  });

  it('folds away a finished batch older than 72 hours, whatever its items’ AI states', () => {
    // waiting counts only queued/reading items: unavailable and failed ones are not waiting.
    const { activeOrRecent, olderCompleted } = partitionBatches([
      batch('old, with unavailable and failed items', 0, hoursAgo(73)),
      batch('recent', 0, hoursAgo(1)),
    ], NOW);
    expect(olderCompleted.map((b) => b.name)).toEqual(['old, with unavailable and failed items']);
    expect(activeOrRecent.map((b) => b.name)).toEqual(['recent']);
  });

  it('keeps a batch whose activity time cannot be read in view', () => {
    expect(partitionBatches([batch('unknown', 0, null), batch('garbled', 0, 'not a date')], NOW).olderCompleted).toEqual([]);
  });

  it('defaults to now', () => {
    expect(partitionBatches([batch('now', 0, new Date().toISOString())]).activeOrRecent).toHaveLength(1);
  });

  it('latestOf picks the newest readable timestamp', () => {
    expect(latestOf(['2026-12-01T00:00:00Z', null, 'x', '2026-12-03T00:00:00Z', undefined])).toBe('2026-12-03T00:00:00Z');
    expect(latestOf([null, ''])).toBeNull();
  });
});

describe('/review/upload-status layout', () => {
  beforeEach(() => { m.status = null; });
  afterEach(() => cleanup());

  const card = (id: string, name: string, waiting: number, lastActivityAt: string, items: Record<string, unknown>[] = []) => ({
    batch: { id, name, source: 'browser', created_by: 'v', created_at: lastActivityAt, is_paused: false, active_from_hour: null, active_until_hour: null, last_processed_at: null },
    uploader: 'Dina', total: items.length, done: 0, waiting, failed: 0, retryable: 0, lastActivityAt, items,
  });
  const old = hoursAgo(24 * 5, new Date());
  const recent = hoursAgo(2, new Date());
  const unavailableItem = { id: 'paper', title: 'Bombay Chronicle 1948', status: 'pending', folderPath: null, state: 'failed', error: null, reading: { kind: 'unavailable', reasonKey: 'recitation' }, retryable: false };
  const render_ = async () => render(<MessagesProvider catalogue={en}>{await UploadStatusPage({ searchParams: Promise.resolve({}) })}</MessagesProvider>);

  it('shows active and recent batches in the main list, and folds older finished ones away, collapsed', async () => {
    m.status = {
      totals: { waiting: 3, done: 0, failed: 1 }, unbatchedWaiting: 0,
      batches: [
        card('11111111-1111-4111-8111-111111111111', 'Still reading', 3, old),
        card('22222222-2222-4222-8222-222222222222', 'This week', 0, recent),
        card('33333333-3333-4333-8333-333333333333', 'Last month', 0, old, [unavailableItem]),
      ],
    };
    await render_();
    const main = screen.getByRole('region', { name: t('batches.heading') });
    const details = main.querySelector('details')!;
    expect(details).not.toHaveAttribute('open');
    const summary = within(details).getByText(t('batches.older', { count: 1 }));
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary).toHaveClass('min-h-11');
    // The older batch's card lives only inside the closed disclosure, its review link intact.
    const olderCard = within(details).getByRole('article', { hidden: true, name: 'Last month' });
    expect(within(olderCard).getByRole('link', { hidden: true, name: `${t('aiStatus.openForReview')}: Bombay Chronicle 1948` })).toHaveAttribute('href', '/review/paper');
    expect(within(details).getByRole('link', { hidden: true, name: t('batches.olderReviewLink') })).toHaveAttribute('href', '/review');
    // The two others are in the main list, outside the disclosure.
    for (const name of ['Still reading', 'This week']) {
      const article = screen.getByRole('article', { name });
      expect(details.contains(article)).toBe(false);
    }
    expect(screen.queryByText(t('batches.noRecent'))).toBeNull();
  });

  it('says so calmly when only older finished batches exist', async () => {
    m.status = { totals: { waiting: 0, done: 2, failed: 0 }, unbatchedWaiting: 0, batches: [card('33333333-3333-4333-8333-333333333333', 'Last month', 0, old)] };
    await render_();
    expect(screen.getByText(t('batches.noRecent'))).toBeVisible();
    expect(screen.getByText(t('batches.older', { count: 1 }))).toBeVisible();
    expect(screen.queryByText(t('batches.none'))).toBeNull();
  });

  it('no disclosure when nothing is old, and the old empty note when there are no batches at all', async () => {
    m.status = { totals: { waiting: 0, done: 0, failed: 0 }, unbatchedWaiting: 0, batches: [card('22222222-2222-4222-8222-222222222222', 'This week', 0, recent)] };
    const { container, unmount } = await render_();
    expect(container.querySelector('details > summary')?.textContent ?? '').not.toMatch(/Older completed/);
    unmount();
    m.status = { totals: { waiting: 0, done: 0, failed: 0 }, unbatchedWaiting: 0, batches: [] };
    await render_();
    expect(screen.getByText(t('batches.none'))).toBeVisible();
    expect(screen.queryByText(t('batches.noRecent'))).toBeNull();
  });
});
