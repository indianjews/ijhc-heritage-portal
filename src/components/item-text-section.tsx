import { ScrollText } from 'lucide-react';

/**
 * "Text in this item / טקסט מתוך הפריט" on /portal/[id] (0059, PR #56).
 *
 * Only `items.item_text` — the words a content expert adopted into the
 * published record — never the machine's reading (`ai_analyses`, experts
 * only). When a translation into the visitor's language exists, it leads, and
 * the text as written is one disclosure away; otherwise the text as written is
 * shown alone. Nothing at all when the record has no item text.
 *
 * Server-rendered: the disclosure is a native <details>, so it works with the
 * keyboard and without JavaScript.
 */
export function ItemTextSection({ original, originalLang, translated, readerLang, labels }: {
  original: string | null | undefined;
  /** The language the text is written in, as the reviewer recorded it (a name or a code). */
  originalLang?: string | null;
  /** The text in the visitor's language, when a translation exists and differs. */
  translated?: string | null;
  readerLang: string;
  labels: { heading: string; translatedNote: string; showOriginal: string; asWritten: string };
}) {
  const text = original?.trim();
  if (!text) return null;
  const lead = translated?.trim() && translated.trim() !== text ? translated.trim() : null;
  // A BCP-47 code when the recorded language is one (he, en, mr…); otherwise the browser decides from the script.
  const langAttr = originalLang && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(originalLang) ? originalLang : undefined;
  return (
    <section aria-labelledby="item-text-heading" className="mt-10 rounded-2xl border border-[var(--rd-gold)]/50 bg-[var(--rd-card)] p-5 sm:p-6" data-item-text>
      <h2 id="item-text-heading" className="flex items-center gap-2 font-display text-2xl text-[var(--rd-indigo)]">
        <ScrollText size={22} aria-hidden />{labels.heading}
      </h2>
      {lead ? (
        <>
          <p className="mt-1 text-sm text-[var(--rd-muted)]">{labels.translatedNote}</p>
          <p lang={readerLang} dir="auto" className="mt-4 whitespace-pre-wrap leading-relaxed sm:text-lg" data-item-text-translated>{lead}</p>
          <details className="mt-5 rounded-lg border border-[var(--color-control)] px-4">
            <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-[var(--rd-indigo)]">{labels.showOriginal}</summary>
            <p lang={langAttr} dir="auto" className="whitespace-pre-wrap pb-4 leading-relaxed" data-item-text-original>{text}</p>
          </details>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-[var(--rd-muted)]">{labels.asWritten}</p>
          <p lang={langAttr} dir="auto" className="mt-4 whitespace-pre-wrap leading-relaxed sm:text-lg" data-item-text-original>{text}</p>
        </>
      )}
    </section>
  );
}
