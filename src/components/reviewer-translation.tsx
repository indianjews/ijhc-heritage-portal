'use client';

import { useEffect, useId, useState } from 'react';
import { Languages, Loader2 } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { readingTranslation } from '@/lib/ai/reading-translations';

/**
 * The record in the reviewer's own language, with no button to press (PR #56).
 *
 * Shown at once: the reading's own Hebrew / English of its summary and of the
 * text read from the file (made in the same model call, 0059). Then, from
 * GET /api/items/[id]/reviewer-translation, whatever is stored for this
 * language; and if anything is still missing, ONE request (once per tab) makes
 * it for this language only — cached, metered, never repeated on the next open.
 * Past the daily cap, or if the translator is down, a quiet note says so and
 * the original stays.
 *
 * "Show original / הצג מקור" (a pressed button) swaps every line back to the
 * words as written, for checking. Experts and administrators only: the page
 * that renders this is /review/[id].
 */
type Line = { key: string; label: string; translated: string | null; original: string };

/** Only a plain field → text object is taken from the server; anything else counts as nothing stored. */
function textMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

export function ReviewerTranslation({ itemId, lang, originals, readingTranslations, readingOcr }: {
  itemId: string;
  /** The reviewer's language; only Hebrew and English are offered. */
  lang: string;
  originals: { title?: string | null; description?: string | null; summary?: string | null; transcript?: string | null; itemText?: string | null };
  /** ai_analyses.translations of the shown reading. */
  readingTranslations?: unknown;
  /** The text the reading's translation was made from (the machine's OCR text). */
  readingOcr?: string | null;
}) {
  const t = useMessages();
  const id = useId();
  const supported = lang === 'he' || lang === 'en';
  const [values, setValues] = useState<Record<string, string>>({});
  const [state, setState] = useState<'idle' | 'working' | 'cap' | 'unavailable'>('idle');
  const [original, setOriginal] = useState(false);

  useEffect(() => {
    if (!supported) return;
    let live = true;
    const key = `ijhc.autotr.${itemId}.${lang}`;
    (async () => {
      const got = await fetch(`/api/items/${itemId}/reviewer-translation?lang=${lang}`).then((r) => r.json()).catch(() => null);
      if (!live || !got?.ok) return;
      setValues(textMap(got.data?.values));
      // Something still missing, and not tried in this tab yet: make it now, for this language only.
      let tried = false;
      try { tried = sessionStorage.getItem(key) === '1'; } catch { /* private mode: try anyway */ }
      const missing = Array.isArray(got.data?.missing) ? got.data.missing : [];
      if (!missing.length || tried) return;
      try { sessionStorage.setItem(key, '1'); } catch { /* ignore */ }
      setState('working');
      const made = await fetch(`/api/items/${itemId}/reviewer-translation`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }),
      }).then((r) => r.json()).catch(() => null);
      if (!live) return;
      if (made?.ok) setValues(textMap(made.data?.values));
      setState(!made?.ok ? 'unavailable' : made.data?.cap ? 'cap' : made.data?.unavailable ? 'unavailable' : 'idle');
    })();
    return () => { live = false; };
  }, [itemId, lang, supported]);

  if (!supported) return null;
  const ocrFromReading = readingTranslation(readingTranslations, lang, 'ocrText', readingOcr);
  const summaryFromReading = readingTranslation(readingTranslations, lang, 'summary', originals.summary);
  const lines: Line[] = [
    { key: 'title', label: t('autotr.title'), translated: values.title ?? null, original: originals.title ?? '' },
    { key: 'summary', label: t('autotr.summary'), translated: summaryFromReading, original: originals.summary ?? '' },
    { key: 'description', label: t('autotr.description'), translated: values.description ?? null, original: originals.description ?? '' },
    { key: 'transcript', label: t('autotr.textRead'), translated: ocrFromReading ?? values.transcript ?? null, original: originals.transcript ?? '' },
    { key: 'item_text', label: t('autotr.itemText'), translated: values.item_text ?? null, original: originals.itemText ?? '' },
  ].filter((line) => line.original.trim() && line.translated && line.translated.trim() !== line.original.trim());

  if (!lines.length && state === 'idle') return null;
  return (
    <section aria-labelledby={`${id}-h`} className="mt-4 rounded-xl border border-rule bg-paper p-4" data-reviewer-translation>
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${id}-h`} className="me-auto flex items-center gap-2 font-medium"><Languages size={16} aria-hidden />{t('autotr.heading')}</h3>
        {lines.length > 0 && (
          <button type="button" aria-pressed={original} onClick={() => setOriginal((v) => !v)}
            className="inline-flex min-h-11 items-center rounded-full border border-control bg-paper px-4 text-sm font-medium text-ink hover:bg-surface">
            {t('autotr.showOriginal')}
          </button>
        )}
      </div>
      {state === 'working' && <p role="status" className="mt-2 inline-flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" aria-hidden />{t('autotr.working')}</p>}
      {state === 'cap' && <p role="status" className="mt-2 text-sm text-ink">{t('autotr.cap')}</p>}
      {state === 'unavailable' && <p role="status" className="mt-2 text-sm text-ink">{t('autotr.unavailable')}</p>}
      {lines.length > 0 && (
        <dl className="mt-3 space-y-3 text-sm">
          {lines.map((line) => (
            <div key={line.key}>
              <dt className="font-medium text-muted">{line.label}</dt>
              <dd dir="auto" lang={original ? undefined : lang} className="mt-0.5 whitespace-pre-wrap text-ink" data-line={line.key}>
                {original ? line.original : line.translated}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
