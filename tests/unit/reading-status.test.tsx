import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyReading, failureText, kindOf, reasonFromError, reasonFromText, READING_REASONS } from '@/lib/ai/reading-status';
import { EmptyModelResponse, emptyResponseDetails, isTransientAiError } from '@/lib/ai/model-errors';
import { readingOutcome } from '@/lib/batches/progress';
import { ReviewQueue } from '@/components/review-queue';
import { ReviewWorkbench } from '@/components/review-workbench';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { ItemDetail, ReviewQueueItem } from '@/lib/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/review' }));
vi.mock('@/components/review-candidates', () => ({ ReviewCandidates: () => null }));
vi.mock('@/components/review-server-actions', () => ({ ReviewServerActions: () => null }));
vi.mock('@/components/review-draft-controls', () => ({ ReviewDraftControls: () => null }));
vi.mock('@/components/file-preview', () => ({ FilePreview: () => null }));
vi.mock('@/components/translation-deck', () => ({ TranslationDeck: () => null }));
afterEach(() => { cleanup(); localStorage.clear(); });

const pdf = { id: 'p', mime_type: 'application/pdf' };
const video = { id: 'v', mime_type: 'video/mp4' };
const failed = (error: string | null, extra: Record<string, unknown> = {}) => ({ id: 'a1', file_id: 'p', status: 'failed', error, created_at: '2026-12-20T10:00:00Z', ...extra });
const recitationError = () => new EmptyModelResponse(emptyResponseDetails({ candidates: [{ finishReason: 'RECITATION' }] }, 'a, b'));

describe('classifyReading', () => {
  it('video_only: every file a video, whatever the readings say', () => {
    expect(classifyReading({ analyses: [], files: [video] })).toEqual({ kind: 'unavailable', reasonKey: 'video_only' });
    expect(classifyReading({ analyses: [failed('Video files are not read by the model. [ai:video_only]', { file_id: 'v' })], files: [video] }))
      .toEqual({ kind: 'unavailable', reasonKey: 'video_only' });
  });

  it.each([
    ['recitation', failureText('E-KPARNW', 'recitation'), 'unavailable'],
    ['recitation', 'Gemini returned an empty response (model x; finishReason RECITATION; blockReason none; candidates 1).', 'unavailable'],
    ['safety', failureText('E-AAAAAA', 'safety'), 'unavailable'],
    ['safety', 'Gemini returned an empty response (model x; finishReason SAFETY; blockReason none; candidates 1).', 'unavailable'],
    ['safety', 'Gemini returned an empty response (model x; finishReason none; blockReason PROHIBITED_CONTENT; candidates 0).', 'unavailable'],
    ['unsupported_or_unreadable', failureText('E-BBBBBB', 'unsupported_or_unreadable'), 'unavailable'],
    ['unsupported_or_unreadable', 'got status: 400 INVALID_ARGUMENT. Unsupported MIME type: image/x-foo', 'unavailable'],
    ['temporary_error', failureText('E-CCCCCC', 'temporary_error'), 'retryable_failure'],
    ['temporary_error', 'got status: 503 UNAVAILABLE. The model is overloaded.', 'retryable_failure'],
    ['unknown_unavailable', 'The reading was longer than one answer can hold. (m; tokens …)', 'unavailable'],
    ['unknown_failure', 'The background reading failed (E-M4NP4Y).', 'retryable_failure'],
  ])('%s from %j', (reasonKey, error, kind) => {
    expect(classifyReading({ analyses: [failed(error)], files: [pdf] })).toEqual({ kind, reasonKey });
  });

  it('has nothing to explain for a read, queued or reading item', () => {
    for (const status of ['succeeded', 'queued', 'pending']) {
      expect(classifyReading({ analyses: [{ ...failed(null), status }], files: [pdf] })).toBeNull();
    }
    expect(classifyReading({ analyses: [], files: [pdf] })).toBeNull();
  });

  it('looks at the newest reading of each file, ignores a video beside readable pages, and lets one retryable failure win', () => {
    const older = failed(failureText('E-1', 'recitation'), { id: 'a', created_at: '2026-12-01T00:00:00Z' });
    const newer = { id: 'b', file_id: 'p', status: 'succeeded', error: null, created_at: '2026-12-02T00:00:00Z' };
    expect(classifyReading({ analyses: [older, newer], files: [pdf] })).toBeNull();
    expect(classifyReading({ analyses: [failed('[ai:video_only]', { file_id: 'v' }), { ...newer, id: 'c' }], files: [video, pdf] })).toBeNull();
    const two = [failed(failureText('E-1', 'recitation')), failed(failureText('E-2', 'temporary_error'), { id: 'a2', file_id: 'q' })];
    expect(classifyReading({ analyses: two, files: [pdf, { id: 'q', mime_type: 'image/jpeg' }] })).toEqual({ kind: 'retryable_failure', reasonKey: 'temporary_error' });
  });

  it('every reason has a kind and plain words in English and Hebrew', () => {
    for (const reason of READING_REASONS) {
      expect(['unavailable', 'retryable_failure']).toContain(kindOf(reason));
      const key = `aiStatus.reason.${reason}` as keyof typeof en;
      expect(en[key]).toBeTruthy();
      expect((he as Record<string, string>)[key]).toBeTruthy();
      // Plain language only: no codes, no model vocabulary.
      expect(en[key]).not.toMatch(/E-[A-Z0-9]{6}|finishReason|RECITATION|\[ai:/);
    }
  });
});

describe('reasonFromError (what the queue tags a failure with)', () => {
  const tag = (error: unknown) => reasonFromError(error, isTransientAiError(error));
  it('names the model’s refusal, a transient fault, or a file it cannot open', () => {
    expect(tag(recitationError())).toBe('recitation');
    expect(tag(new EmptyModelResponse(emptyResponseDetails({ candidates: [{ finishReason: 'SAFETY' }] }, 'm')))).toBe('safety');
    expect(tag(new EmptyModelResponse(emptyResponseDetails({ promptFeedback: { blockReason: 'OTHER' } }, 'm')))).toBe('safety');
    expect(tag(new EmptyModelResponse(emptyResponseDetails({ candidates: [{ finishReason: 'MAX_TOKENS' }] }, 'm')))).toBe('unknown_unavailable');
    expect(tag(new EmptyModelResponse(emptyResponseDetails({ candidates: [{ finishReason: 'STOP' }] }, 'm')))).toBe('temporary_error');
    expect(tag(Object.assign(new Error('quota'), { status: 429 }))).toBe('temporary_error');
    expect(tag(Object.assign(new Error('bad request'), { status: 400 }))).toBe('unsupported_or_unreadable');
    expect(tag(new SyntaxError('Unexpected token'))).toBe('unknown_failure');
  });
  it('the stored text reads back as the same reason', () => {
    for (const reason of READING_REASONS) expect(reasonFromText(failureText('E-ABCDEF', reason))).toBe(reason);
  });
});

describe('Retry AI follows the classification', () => {
  it('is offered for a temporary failure, never for a permanent refusal or a video', () => {
    const item = { status: 'pending' };
    expect(readingOutcome(item, [failed(failureText('E-1', 'temporary_error'))], [pdf])).toEqual({ reading: { kind: 'retryable_failure', reasonKey: 'temporary_error' }, retryable: true });
    expect(readingOutcome(item, [failed(failureText('E-1', 'recitation'))], [pdf]).retryable).toBe(false);
    expect(readingOutcome(item, [failed(failureText('E-1', 'safety'))], [pdf]).retryable).toBe(false);
    expect(readingOutcome(item, [failed('[ai:video_only]', { file_id: 'v' })], [video])).toEqual({ reading: { kind: 'unavailable', reasonKey: 'video_only' }, retryable: false });
    // A published record is no longer requeued (0049), even for a temporary failure.
    expect(readingOutcome({ status: 'accepted' }, [failed(failureText('E-1', 'temporary_error'))], [pdf]).retryable).toBe(false);
  });
});

describe('/review queue rows', () => {
  const row = (extra: Record<string, unknown>) => ({
    id: '11111111-1111-4111-8111-111111111111', title: 'Bombay newspaper', category: null, status: 'pending', access: 'public',
    community: 'bene_israel', keywords: [], contributor_keywords: [], created_at: '2026-12-01', file: null,
    analysis: { id: 'a', status: 'failed', provider: 'gemini', model: 'm', summary: null, keywords: [], created_at: '2026-12-02' },
    ...extra,
  }) as unknown as ReviewQueueItem;

  it('shows "AI unavailable" with the plain reason instead of a red "failed"', () => {
    render(<MessagesProvider catalogue={en}><ReviewQueue items={[row({ aiReading: { kind: 'unavailable', reasonKey: 'recitation' } })]} /></MessagesProvider>);
    const item = screen.getByRole('listitem');
    expect(within(item).getByText(en['aiStatus.unavailableShort'])).toBeVisible();
    expect(within(item).getByText(en['aiStatus.reason.recitation'])).toBeVisible();
    expect(within(item).queryByText(en['queue.failed'])).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(within(screen.getByRole('listitem')).getByText(en['aiStatus.unavailableShort'])).toBeVisible();
  });

  it('a temporary failure says so, in Hebrew too', () => {
    render(<MessagesProvider catalogue={{ ...en, ...he }}><ReviewQueue items={[row({ aiReading: { kind: 'retryable_failure', reasonKey: 'temporary_error' } })]} /></MessagesProvider>);
    expect(screen.getByText('תקלה זמנית בסריקת ה-AI')).toBeVisible();
    expect(screen.getByText((he as Record<string, string>)['aiStatus.reason.temporary_error'])).toBeVisible();
  });

  it('keeps the old labels for an item with nothing to explain', () => {
    render(<MessagesProvider catalogue={en}><ReviewQueue items={[row({ aiReading: null, analysis: null })]} /></MessagesProvider>);
    expect(screen.queryByText(en['aiStatus.unavailableShort'])).toBeNull();
    expect(screen.getByText(en['queue.missing'])).toBeVisible();
  });
});

describe('/review/[id] workbench', () => {
  const detail = (extra: Record<string, unknown>) => ({
    id: 'one', title: 'Bombay newspaper', status: 'pending', category: null, community: null, keywords: [], contributor_keywords: [],
    access: 'public', files: [{ id: 'p', mime_type: 'application/pdf', file_name: 'paper.pdf' }], file: null, fields: [], contributor: null,
    analysis: { id: 'a', file_id: 'p', status: 'failed', provider: 'gemini', model: 'm', error: failureText('E-KPARNW', 'recitation'), keywords: [], summary: null, created_at: '2026-12-02' },
    ...extra,
  }) as unknown as ItemDetail;

  it('explains, where the suggestions would be, why the AI could not scan it, and that the files are intact', () => {
    render(<MessagesProvider catalogue={en}><ReviewWorkbench item={detail({})} vocabulary={[]} families={[]} selectedFamilyIds={[]} siteLanguage="en" /></MessagesProvider>);
    expect(screen.getByText(en['aiStatus.noticeUnavailable'])).toBeVisible();
    expect(screen.getByText(en['aiStatus.unavailable'])).toBeVisible();
    expect(screen.getByText(en['aiStatus.reason.recitation'])).toBeVisible();
    expect(screen.getByText(en['aiStatus.noticeIntact'])).toBeVisible();
    // Never the raw text or its code.
    expect(screen.queryByText(/E-KPARNW|\[ai:/)).toBeNull();
    expect(screen.queryByText(en['wb.noAnalysis'])).toBeNull();
  });

  it('a video-only item says videos are not scanned', () => {
    render(<MessagesProvider catalogue={en}><ReviewWorkbench item={detail({ analysis: null, files: [{ id: 'v', mime_type: 'video/mp4', file_name: 'film.mp4' }] })} vocabulary={[]} families={[]} selectedFamilyIds={[]} siteLanguage="en" /></MessagesProvider>);
    expect(screen.getByText(en['aiStatus.reason.video_only'])).toBeVisible();
  });

  it('a temporary failure offers the retry in words, in Hebrew too', () => {
    render(<MessagesProvider catalogue={{ ...en, ...he }}><ReviewWorkbench item={detail({ analysis: { ...detail({}).analysis, error: failureText('E-1', 'temporary_error') } })} vocabulary={[]} families={[]} selectedFamilyIds={[]} siteLanguage="he" /></MessagesProvider>);
    expect(screen.getByText((he as Record<string, string>)['aiStatus.noticeTemporary'])).toBeVisible();
    expect(screen.getByText((he as Record<string, string>)['aiStatus.reason.temporary_error'])).toBeVisible();
  });
});
