'use client';

import { useId } from 'react';
import { ClipboardCopy, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';

/**
 * "Text in this item" on /review/[id] (0059, PR #56): what the published
 * record will show as the words written in the photograph or document.
 *
 * AGENTS.md rule 1: nothing here is filled by the machine on its own. The
 * reviewer presses "Use the text read" to copy the reading's text (their own
 * correction first) into the box, edits it if needed, or types it; clearing the
 * box removes it from the record. It is saved with the decision, and only when
 * it differs from what the record holds.
 */
export function ItemTextEditor({ value, lang, onChange, readText, readLang, disabled }: {
  value: string;
  lang: string;
  onChange: (next: { value: string; lang: string }) => void;
  /** The reading's text, corrected first; null when the reading read none. */
  readText: string | null;
  readLang: string | null;
  disabled?: boolean;
}) {
  const t = useMessages();
  const id = useId();
  return (
    <section aria-labelledby={`${id}-h`} className="mt-6 space-y-3 rounded-xl border border-rule bg-paper p-4" data-item-text-editor>
      <h3 id={`${id}-h`} className="font-display text-lg">{t('itemText.heading')}</h3>
      <p id={`${id}-hint`} className="text-sm text-muted">{t('itemText.hint')}</p>
      <div className="flex flex-wrap gap-2">
        {readText && (
          <button type="button" disabled={disabled} onClick={() => onChange({ value: readText, lang: readLang ?? lang })} data-adopt-item-text
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-control bg-paper px-4 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50">
            <ClipboardCopy size={16} aria-hidden />{t('itemText.useRead')}
          </button>
        )}
        {value.trim() && (
          <button type="button" disabled={disabled} onClick={() => onChange({ value: '', lang: '' })}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-control bg-paper px-4 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50">
            <X size={16} aria-hidden />{t('itemText.clear')}
          </button>
        )}
      </div>
      <label htmlFor={`${id}-text`} className="block font-medium">{t('itemText.label')}</label>
      <textarea id={`${id}-text`} dir="auto" rows={6} maxLength={60000} value={value} disabled={disabled}
        aria-describedby={`${id}-hint`} onChange={(e) => onChange({ value: e.target.value, lang })}
        className="w-full resize-y rounded-lg border border-control bg-paper px-3 py-2 text-start" />
      {value.trim() && (
        <div className="space-y-1">
          <label htmlFor={`${id}-lang`} className="block text-sm font-medium">{t('itemText.lang')}</label>
          <input id={`${id}-lang`} dir="auto" maxLength={40} value={lang} disabled={disabled} onChange={(e) => onChange({ value, lang: e.target.value })}
            className="min-h-11 w-full max-w-xs rounded-lg border border-control bg-paper px-3 text-start" />
        </div>
      )}
    </section>
  );
}
