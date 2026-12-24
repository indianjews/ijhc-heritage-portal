import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewQueue } from '@/components/review-queue';
import { FieldRow } from '@/components/review-workbench';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { confidencePercent, queueSnippet, sourceParts } from '@/lib/items/queue-display';
import type { ReviewQueueItem } from '@/lib/types';

vi.mock('next/navigation', () => ({ usePathname: () => '/review', useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
afterEach(() => { localStorage.clear(); });

const analysis = (extra: Record<string, unknown> = {}) => ({
  id: 'a1', file_id: null, provider: 'gemini', model: 'm', status: 'succeeded', summary: 'A wedding in Bombay, 1954, with the bride’s family on the steps of the synagogue.',
  keywords: ['wedding'], confidence: 0.874, off_topic: false, off_topic_reason: null, created_at: '2026-01-02', ...extra,
});
const queueItem = (extra: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111', title: 'Wedding photograph', category: null, status: 'pending', access: 'public',
  community: 'bene_israel', keywords: [], contributor_keywords: ['Bombay'], created_at: '2026-01-01', file: null,
  contributor_description: 'My grandmother’s wedding.', source: 'Levi family', collector_name: 'levi family',
  contributor_name: 'Sara Levi', archive_batch_name: 'Box 1', internal_folder_path: 'box 1',
  analysis: analysis(), ...extra,
}) as unknown as ReviewQueueItem;

function renderQueue(items: ReviewQueueItem[], catalogue: Record<string, string> = en) {
  return render(<MessagesProvider catalogue={catalogue}><ReviewQueue items={items} /></MessagesProvider>);
}

describe('queue display helpers', () => {
  it('shows a percentage only for a finished reading with a real rating', () => {
    expect(confidencePercent({ status: 'succeeded', confidence: 0.874 })).toBe(87);
    expect(confidencePercent({ status: 'succeeded', confidence: 1 })).toBe(100);
    expect(confidencePercent({ status: 'succeeded', confidence: 0 })).toBeNull();
    expect(confidencePercent({ status: 'succeeded', confidence: null })).toBeNull();
    expect(confidencePercent({ status: 'failed', confidence: 0.9 })).toBeNull();
    expect(confidencePercent({ status: 'queued', confidence: 0.9 })).toBeNull();
    expect(confidencePercent(null)).toBeNull();
    // PostgREST returns numeric columns as numbers, but a string must not break it.
    expect(confidencePercent({ status: 'succeeded', confidence: '0.95' as unknown as number })).toBe(95);
  });
  it('prefers the reading summary and falls back to the contributor’s words', () => {
    expect(queueSnippet({ analysis: analysis() as never, contributor_description: 'Mine' })).toMatch(/^A wedding/);
    expect(queueSnippet({ analysis: analysis({ summary: '  ' }) as never, contributor_description: ' Mine ' })).toBe('Mine');
    expect(queueSnippet({ analysis: null, contributor_description: null })).toBeNull();
  });
  it('lists each origin once, case-insensitively, in a stable order', () => {
    expect(sourceParts(queueItem())).toEqual(['Levi family', 'Sara Levi', 'Box 1']);
    expect(sourceParts(queueItem({ source: ' ', collector_name: null, contributor_name: null, archive_batch_name: null, internal_folder_path: null }))).toEqual([]);
    expect(sourceParts(queueItem({ internal_folder_path: '1954/Bombay/Wedding' }))).toEqual(['Levi family', 'Sara Levi', 'Box 1', '1954/Bombay/Wedding']);
  });
});

describe('/review list view', () => {
  it('adds confidence, a clamped summary and one source line, keeping every existing field', () => {
    renderQueue([queueItem()]);
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    const row = screen.getByRole('listitem');
    expect(row.tagName).toBe('LI');
    expect(row.closest('a')).toBeNull();
    // The title stays the row's only link.
    expect(within(row).getAllByRole('link')).toHaveLength(1);
    expect(within(row).getByRole('link', { name: 'Wedding photograph' })).toHaveAttribute('href', '/review/11111111-1111-4111-8111-111111111111');
    expect(within(row).getByText('AI confidence 87%')).toBeVisible();
    const summary = within(row).getByText(/^A wedding in Bombay/);
    expect(summary).toHaveClass('line-clamp-2');
    expect(summary).toHaveAttribute('dir', 'auto');
    // The source in its own frame since 24.12.2026 (was one "Source:" line).
    const source = row.querySelector('[data-source-frame]')!;
    expect(within(source as HTMLElement).getByText('Source')).toBeVisible();
    expect(source.lastElementChild!.textContent).toBe('Levi family · Sara Levi · Box 1');
    // Existing fields are still there, once each.
    expect(within(row).getAllByText(/Waiting \d+ days/)).toHaveLength(1);
    expect(within(row).getByText('Bombay, wedding')).toBeVisible();
    expect(within(row).getByRole('checkbox', { name: /^Select: Wedding photograph$/ })).toBeInTheDocument();
    expect(within(row).getAllByText(/Bene Israel/)).toHaveLength(1);
  });
  it('omits what is not there, and keeps the grid view as it was', () => {
    renderQueue([queueItem({ analysis: analysis({ status: 'failed', summary: null, confidence: null }), contributor_description: null,
      source: null, collector_name: null, contributor_name: null, archive_batch_name: null, internal_folder_path: null })]);
    expect(screen.queryByText(/AI confidence/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    const row = screen.getByRole('listitem');
    expect(within(row).queryByText(/AI confidence/)).toBeNull();
    // Nothing known: the frame stays, with a quiet dash read as "Not recorded".
    const source = row.querySelector('[data-source-frame]') as HTMLElement;
    expect(source.lastElementChild!.textContent).toBe('—Not recorded');
    expect(within(source).getByText('—')).toHaveAttribute('aria-hidden');
    // No summary paragraph (the cover card's own label, a span, may clamp).
    expect(row.querySelector('p.line-clamp-2')).toBeNull();
    expect(row.querySelector('[data-summary-frame]')).toBeNull();
  });
  it('grid view: no confidence, but the summary and source frames as in the list', () => {
    renderQueue([queueItem()]);
    expect(screen.queryByText('AI confidence 87%')).toBeNull();
    expect(document.querySelector('[data-summary-frame]')).not.toBeNull();
    expect(document.querySelector('[data-source-frame]')!.lastElementChild!.textContent).toBe('Levi family · Sara Levi · Box 1');
  });
  it('reads in Hebrew', () => {
    renderQueue([queueItem()], { ...en, ...he });
    fireEvent.click(screen.getByRole('button', { name: 'רשימה' }));
    expect(screen.getByText('ביטחון ה-AI: 87%')).toBeVisible();
    expect(within(document.querySelector('[data-source-frame]') as HTMLElement).getByText('מקור')).toBeVisible();
  });
});

function Field({ label, suggestion }: { label: string; suggestion: string }) {
  const [value, setValue] = useState('');
  return <FieldRow label={label} suggestion={suggestion} onAdopt={() => setValue(suggestion)} adopted={value === suggestion}>
    <textarea value={value} onChange={(e) => setValue(e.target.value)} />
  </FieldRow>;
}

describe('workbench suggestion box', () => {
  function renderFields(catalogue: Record<string, string> = en) {
    return render(<MessagesProvider catalogue={catalogue}>
      <Field label="Description" suggestion="A wedding in Bombay" />
      <Field label="Period" suggestion="1950s" />
    </MessagesProvider>);
  }
  it('frames the suggestion with a named, full-size Add button', () => {
    renderFields();
    const add = screen.getByRole('button', { name: 'Add the AI suggestion to Description' });
    expect(add).toHaveAttribute('type', 'button');
    expect(add).toHaveClass('min-h-11');
    expect(add.className).not.toMatch(/outline-none/);
    expect(add).toHaveTextContent('Add');
    // Each field's button has its own name.
    expect(screen.getByRole('button', { name: 'Add the AI suggestion to Period' })).toBeInTheDocument();
    const box = add.parentElement!;
    expect(box).toHaveClass('border-control');
    expect(within(box).getByText('AI suggestion')).toBeVisible();
    expect(within(box).getByText('A wedding in Bombay')).toHaveAttribute('dir', 'auto');
    // The old detached header control is gone.
    expect(screen.queryByText(/use suggestion/i)).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });
  it('adds the value, then shows Added, keeping focus on the button', () => {
    renderFields();
    const add = screen.getByRole('button', { name: 'Add the AI suggestion to Description' });
    add.focus();
    fireEvent.click(add);
    expect(screen.getByLabelText('Description')).toHaveValue('A wedding in Bombay');
    const added = screen.getByRole('button', { name: 'Added to Description' });
    expect(added).toBe(add);
    expect(added).toHaveAttribute('aria-disabled', 'true');
    expect(added).toHaveTextContent('Added');
    expect(document.activeElement).toBe(added);
    // A second click changes nothing.
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'A wedding in Bombay' } });
    fireEvent.click(added);
    expect(screen.getByLabelText('Description')).toHaveValue('A wedding in Bombay');
    // Editing away from the suggestion offers it again.
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Something else' } });
    expect(screen.getByRole('button', { name: 'Add the AI suggestion to Description' })).not.toHaveAttribute('aria-disabled');
    // The other field is untouched.
    expect(screen.getByLabelText('Period')).toHaveValue('');
  });
  it('reads in Hebrew', () => {
    renderFields({ ...en, ...he });
    const add = screen.getByRole('button', { name: 'הוסף את הצעת הבינה המלאכותית לשדה Description' });
    expect(add).toHaveTextContent('הוסף');
    fireEvent.click(add);
    expect(screen.getByRole('button', { name: 'נוסף לשדה Description' })).toHaveTextContent('נוסף');
    expect(screen.getAllByText('הצעת הבינה המלאכותית')).toHaveLength(2);
  });
});
