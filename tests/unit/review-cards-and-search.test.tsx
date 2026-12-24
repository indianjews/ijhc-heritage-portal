import fs from 'node:fs';
import path from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';
import type { ReviewQueueItem } from '@/lib/types';

/**
 * The /review queue cards and the site's search boxes (24.12.2026):
 * the source in its own frame beside the summary's; the three decisions in a
 * column at the card's writing end; "Show all" only when the summary is
 * really clamped; and every search box reading from the right in Hebrew.
 */

vi.mock('next/navigation', () => ({ usePathname: () => '/review', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/file-preview', () => ({ FilePreview: () => null }));

const { ReviewQueue } = await import('@/components/review-queue');
const { SearchInput } = await import('@/components/search-input');

const HE = he as Record<string, string>;
const LONG = 'כתובה מבית הכנסת בקוצ׳ין, כתובה בדיו על קלף, עם עיטורי פרחים בשוליים ושמות החתן והכלה. '.repeat(4);
const item = (over: Partial<ReviewQueueItem> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111', title: 'כתובה', category: 'documents', status: 'pending', access: 'public', community: 'cochin',
  keywords: [], contributor_keywords: [], created_at: '2026-12-01', file: null, analysis: { summary: LONG, keywords: [] },
  contributor_description: null, aiReading: null, contributor_delete_requested: false, contributor_delete_note: null,
  source: 'אוסף משפחת לוי', collector_name: null, contributor_name: 'שרה לוי', archive_batch_name: null, internal_folder_path: null, ...over,
}) as unknown as ReviewQueueItem;

/* jsdom lays nothing out: a clamped paragraph "overflows" when its text is long. */
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return (this.textContent?.length ?? 0) > 120 ? 240 : 40; } });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return this.className?.includes?.('line-clamp') ? 60 : 240; } });
});
afterEach(() => {
  if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scroll);
  if (client) Object.defineProperty(HTMLElement.prototype, 'clientHeight', client);
  localStorage.clear();
});

const renderQueue = (items = [item()]) => render(
  <MessagesProvider catalogue={{ ...en, ...HE }}><div dir="rtl" lang="he"><ReviewQueue items={items} /></div></MessagesProvider>,
);

describe('the outer /review card, in Hebrew', () => {
  it.each(['grid', 'list'])('%s: the summary and the source each in their own frame, told apart by their edge and label', (view) => {
    const { container } = renderQueue();
    if (view === 'list') fireEvent.click(screen.getByRole('button', { name: HE['review3.list'] }));
    const summary = container.querySelector('[data-summary-frame]') as HTMLElement;
    const source = container.querySelector('[data-source-frame]') as HTMLElement;
    expect(within(summary).getByText(HE['review4.summary'])).toBeInTheDocument();
    expect(within(source).getByText(HE['queue.source'])).toBeInTheDocument();
    expect(source).toHaveTextContent('אוסף משפחת לוי · שרה לוי');
    expect(source.querySelectorAll('bdi[dir="auto"]')).toHaveLength(2);
    // Ochre for the content, deep blue for where it came from; both frames, neither containing the other.
    expect(summary.className).toMatch(/border-s-accent/);
    expect(source.className).toMatch(/border-s-primary-strong/);
    for (const frame of [summary, source]) { expect(frame.className).toMatch(/\brounded-xl\b/); expect(frame.className).toMatch(/border-s-\[3px\]/); expect(frame.className).toMatch(/\bbg-paper\b/); }
    expect(summary.contains(source) || source.contains(summary)).toBe(false);
  });

  it('an unknown source: the frame stays, with a quiet dash read as “Not recorded”', () => {
    const { container } = renderQueue([item({ source: null, contributor_name: null } as Partial<ReviewQueueItem>)]);
    const source = container.querySelector('[data-source-frame]') as HTMLElement;
    expect(within(source).getByText('—')).toHaveAttribute('aria-hidden');
    expect(within(source).getByText(HE['record.notRecorded'])).toHaveClass('sr-only');
  });

  it.each(['grid', 'list'])('%s: Approve, Bin and Reject stacked in a column at the writing end, all 44px', (view) => {
    const { container } = renderQueue();
    if (view === 'list') fireEvent.click(screen.getByRole('button', { name: HE['review3.list'] }));
    const column = container.querySelector('[data-decision-column]') as HTMLElement;
    expect(column).toHaveAttribute('role', 'group');
    expect(column.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-col', 'shrink-0']));
    // The last item of a row: the far side, which flex places on the left in Hebrew and the right in English.
    expect(column.parentElement!.lastElementChild).toBe(column);
    expect(column.parentElement!.className).toMatch(/\bflex\b/);
    expect(column.parentElement!.className).not.toMatch(/flex-row-reverse|\bjustify-end\b/);
    const buttons = within(column).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('data-decision'))).toEqual(['approve', 'bin', 'reject']);
    for (const button of buttons) expect(button.className).toMatch(/min-h-11/);
  });

  it('Approve stays disabled for a card whose contributor asked for deletion; the dialogs still open', () => {
    const { container } = renderQueue([item({ contributor_delete_requested: true, contributor_delete_note: 'נא למחוק' } as Partial<ReviewQueueItem>)]);
    const column = container.querySelector('[data-decision-column]') as HTMLElement;
    expect(within(column).getByRole('button', { name: new RegExp(HE['review4.approve']) })).toBeDisabled();
    fireEvent.click(within(column).getByRole('button', { name: new RegExp(HE['review4.reject']) }));
    expect(screen.getByRole('dialog', { name: HE['review4.rejectTitle'] })).toBeInTheDocument();
  });

  it('a long summary: “הצג הכל” opens it in place and “הצג פחות” closes it; nothing navigates', () => {
    const { container } = renderQueue();
    const frame = container.querySelector('[data-summary-frame]') as HTMLElement;
    const text = frame.querySelector('p[dir="auto"]') as HTMLElement;
    expect(text.className).toMatch(/line-clamp-3/);
    const toggle = within(frame).getByRole('button', { name: HE['review5.showAll'] });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', text.id);
    expect(toggle.className).toMatch(/min-h-11/);
    expect(toggle.closest('a')).toBeNull();
    fireEvent.click(toggle);
    expect(text.className).not.toMatch(/line-clamp/);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent(HE['review5.showLess']);
    fireEvent.click(toggle);
    expect(text.className).toMatch(/line-clamp-3/);
    expect(toggle).toHaveTextContent(HE['review5.showAll']);
  });

  it('a short summary that fits: no toggle at all', () => {
    const { container } = renderQueue([item({ analysis: { summary: 'כתובה, 1890.', keywords: [] } } as unknown as Partial<ReviewQueueItem>)]);
    const frame = container.querySelector('[data-summary-frame]') as HTMLElement;
    expect(within(frame).queryByRole('button')).toBeNull();
  });
});

describe('search boxes read from the right in Hebrew', () => {
  it('empty: the page’s direction (no dir), logical alignment; typed: dir="auto" — controlled', () => {
    function Box() {
      const [value, setValue] = useState('');
      return <SearchInput aria-label="חיפוש" placeholder="חיפוש בארכיון…" value={value} onChange={(e) => setValue(e.target.value)} />;
    }
    render(<div dir="rtl" lang="he"><Box /></div>);
    const box = screen.getByRole('searchbox', { name: 'חיפוש' });
    expect(box).not.toHaveAttribute('dir');
    expect(box.className).toMatch(/\btext-start\b/);
    expect(box.className).toMatch(/rtl:text-right/);
    expect(box.className).not.toMatch(/text-left|\bpl-\d|\bpr-\d/);
    fireEvent.change(box, { target: { value: 'Bombay' } });
    expect(box).toHaveAttribute('dir', 'auto');
    fireEvent.change(box, { target: { value: '' } });
    expect(box).not.toHaveAttribute('dir');
  });

  it('uncontrolled (a plain GET form, like the home page’s): the same, from what is typed', () => {
    render(<form dir="rtl"><SearchInput aria-label="q" name="q" /></form>);
    const box = screen.getByRole('searchbox', { name: 'q' });
    expect(box).not.toHaveAttribute('dir');
    fireEvent.input(box, { target: { value: 'בומביי' } });
    expect(box).toHaveAttribute('dir', 'auto');
    render(<SearchInput aria-label="r" defaultValue="קוצ׳ין" />);
    expect(screen.getByRole('searchbox', { name: 'r' })).toHaveAttribute('dir', 'auto');
  });

  it('every search box in the app is a SearchInput (home, portal, My Space, banner picker, /review, pickers)', () => {
    const root = path.join(process.cwd(), 'src');
    const files: string[] = [];
    const walk = (dir: string) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full); else if (full.endsWith('.tsx')) files.push(full);
    } };
    walk(root);
    const rel = (f: string) => path.relative(process.cwd(), f);
    // No raw search input left anywhere but in the component itself.
    const raw = files.filter((f) => !f.endsWith('search-input.tsx') && /<input[^>]*type="search"/.test(fs.readFileSync(f, 'utf8')));
    expect(raw.map(rel)).toEqual([]);
    const using = files.filter((f) => fs.readFileSync(f, 'utf8').includes('<SearchInput')).map(rel).sort();
    expect(using).toEqual(expect.arrayContaining([
      'src/components/attribution-picker.tsx', 'src/components/my-space/my-space-banner.tsx', 'src/components/my-space/my-space-list.tsx',
      'src/components/my-space/share-dialog.tsx', 'src/components/redesign/portal/portal-search.tsx', 'src/components/redesign/redesign-home.tsx',
      'src/components/review-queue.tsx', 'src/components/staging/details-pane.tsx', 'src/components/tag-picker.tsx',
    ]));
    // And none of them pins a search box to the left.
    for (const file of using) {
      const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
      for (const tag of source.match(/<SearchInput[\s\S]*?\/>/g) ?? []) expect(tag).not.toMatch(/text-left|\bpl-\d|\bpr-\d|dir="(ltr|auto)"/);
    }
  });
});
