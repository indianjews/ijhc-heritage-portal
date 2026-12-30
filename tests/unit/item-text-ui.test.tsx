import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';
import { ItemTextSection } from '@/components/item-text-section';
import { ItemTextEditor } from '@/components/item-text-editor';
import { ReviewerTranslation } from '@/components/reviewer-translation';
import { normalizeReadingTranslations } from '@/lib/ai/reading-translations';

/** PR #56: the three new pieces of screen — names, roles, announcements, and what they never do on their own. */

const HEB = { ...en, ...he } as typeof en;
const labels = (c: typeof en) => ({ heading: c['itemText.publicHeading'], translatedNote: c['itemText.translatedNote'], showOriginal: c['itemText.showOriginal'], asWritten: c['itemText.asWritten'] });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

describe('/portal/[id] “Text in this item”', () => {
  it('in Hebrew: the translation leads, the text as written is in a native disclosure with its language', () => {
    const html = renderToStaticMarkup(<ItemTextSection original="Dear Sarah, greetings from Cochin" originalLang="en" translated="שרה היקרה, ברכות מקוצ׳ין" readerLang="he" labels={labels(HEB)} />);
    expect(html).toContain('<h2 id="item-text-heading"');
    expect(html).toContain('טקסט מתוך הפריט');
    expect(html).toMatch(/<p lang="he" dir="auto"[^>]*data-item-text-translated[^>]*>שרה היקרה/);
    expect(html).toMatch(/<details[^>]*><summary[^>]*>הצגת הטקסט כפי שנכתב<\/summary><p lang="en" dir="auto"[^>]*>Dear Sarah/);
  });
  it('in English with no translation (or one equal to the text): the text as written alone, no disclosure', () => {
    const html = renderToStaticMarkup(<ItemTextSection original="שלום" originalLang="Hebrew" translated={null} readerLang="en" labels={labels(en)} />);
    expect(html).toContain('Text in this item');
    expect(html).not.toContain('<details');
    expect(html).toMatch(/<p dir="auto"[^>]*data-item-text-original[^>]*>שלום/); // "Hebrew" is not a language code: no lang attribute
  });
  it('nothing at all when the record has no text', () => {
    expect(renderToStaticMarkup(<ItemTextSection original="  " translated="x" readerLang="en" labels={labels(en)} />)).toBe('');
  });
});

describe('/review/[id] item text editor', () => {
  it('copies the reading only when the button is pressed; labelled, with a hint', () => {
    const onChange = vi.fn();
    render(<MessagesProvider catalogue={en}><ItemTextEditor value="" lang="" onChange={onChange} readText="Dear Sarah" readLang="English" /></MessagesProvider>);
    const box = screen.getByLabelText('Text in this item');
    expect(box).toHaveValue('');
    expect(box).toHaveAttribute('dir', 'auto');
    expect(box).toHaveAccessibleDescription(/Nothing is added unless you put it here/);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use the text read from the file' }));
    expect(onChange).toHaveBeenCalledWith({ value: 'Dear Sarah', lang: 'English' });
  });
  it('no reading text: no copy button; text present: a remove button and a labelled language field', () => {
    render(<MessagesProvider catalogue={en}><ItemTextEditor value="Mine" lang="he" onChange={vi.fn()} readText={null} readLang={null} /></MessagesProvider>);
    expect(screen.queryByRole('button', { name: 'Use the text read from the file' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove the text' })).toBeInTheDocument();
    expect(screen.getByLabelText('Language it is written in')).toHaveValue('he');
  });
});

describe('/review/[id] the record in the reviewer’s language', () => {
  const reading = normalizeReadingTranslations({ he: { summary: 'מכתב מקוצ׳ין', ocrText: 'שרה היקרה' } }, { summary: 'A letter from Cochin', ocrText: 'Dear Sarah' });
  const props = { itemId: 'i1', originals: { title: 'A letter', summary: 'A letter from Cochin', transcript: 'Dear Sarah' }, readingTranslations: reading, readingOcr: 'Dear Sarah' };
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  let fetcher: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher); });

  it('shows the reading’s own translations at once; “הצג מקור” is a pressed button that swaps back', async () => {
    fetcher.mockImplementation(() => json({ ok: true, data: { values: {}, missing: [] } }));
    render(<MessagesProvider catalogue={HEB}><ReviewerTranslation lang="he" {...props} /></MessagesProvider>);
    expect(screen.getByText('שרה היקרה')).toHaveAttribute('lang', 'he');
    const toggle = screen.getByRole('button', { name: 'הצג מקור' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Dear Sarah')).toBeInTheDocument();
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1)); // only the GET: nothing missing, no model call
  });

  it('missing fields: one POST for this language only, once per tab; past the cap, a quiet status', async () => {
    fetcher.mockImplementation((_url: string, init?: RequestInit) => init?.method === 'POST'
      ? json({ ok: true, data: { values: { title: 'מכתב' }, missing: [], cap: true, unavailable: true } })
      : json({ ok: true, data: { values: {}, missing: ['title'] } }));
    const { unmount } = render(<MessagesProvider catalogue={HEB}><ReviewerTranslation lang="he" {...props} /></MessagesProvider>);
    expect(await screen.findByRole('status')).toHaveTextContent('מכסת ה-AI להיום נוצלה');
    const post = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(post).toHaveLength(1);
    expect(JSON.parse(post[0][1].body)).toEqual({ lang: 'he' });
    expect(screen.getByText('מכתב')).toBeInTheDocument();
    unmount();
    render(<MessagesProvider catalogue={HEB}><ReviewerTranslation lang="he" {...props} /></MessagesProvider>);
    await waitFor(() => expect(fetcher.mock.calls.filter(([, init]) => !init?.method)).toHaveLength(2));
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1); // not again on reopening
  });

  it('a language other than Hebrew or English: nothing, and no request', () => {
    const { container } = render(<MessagesProvider catalogue={en}><ReviewerTranslation lang="mr" {...props} /></MessagesProvider>);
    expect(container).toBeEmptyDOMElement();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
