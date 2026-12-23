import { AlertOctagon } from 'lucide-react';
import type { MessageKey } from '@/lib/i18n/messages';

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/**
 * A contributor asked for their pending item to be deleted (0052). Crimson
 * with white type (#b91c1c: 6.5:1) so it cannot be missed, in two sizes:
 * the full banner at the top of the review screen, with the whole note, when
 * it was sent and a jump to the decision buttons; and a strip on the queue
 * card with the first lines of the note.
 */
export function DeletionRequestBanner({ note, requestedAt, when, t, decisionHref }: {
  note: string; requestedAt: string | null; when: (iso: string) => string; t: T; decisionHref?: string;
}) {
  return (
    <section aria-labelledby="deletion-request-heading" className="mb-6 overflow-hidden rounded-xl border-2 border-critical bg-paper shadow-sm">
      <h2 id="deletion-request-heading" className="flex items-center gap-2 bg-critical px-4 py-3 text-lg font-medium text-white">
        <AlertOctagon size={20} aria-hidden />{t('del.title')}
      </h2>
      <div className="space-y-3 px-4 py-4">
        <p className="text-sm text-muted">
          {t('del.explain')}
          {requestedAt && <> {t('del.sent')} <time dateTime={requestedAt}>{when(requestedAt)}</time>.</>}
        </p>
        <blockquote dir="auto" className="whitespace-pre-wrap border-s-4 border-critical ps-4 text-base text-ink">{note}</blockquote>
        {decisionHref && (
          <a href={decisionHref} className="inline-flex min-h-11 items-center rounded-full border-2 border-critical px-5 font-medium text-critical hover:bg-critical/8">
            {t('del.toDecision')}
          </a>
        )}
      </div>
    </section>
  );
}

export function DeletionRequestStrip({ note, t }: { note: string; t: T }) {
  return (
    <div className="mt-2 overflow-hidden rounded-lg border-2 border-critical bg-paper" data-deletion-request>
      <p className="flex items-center gap-1.5 bg-critical px-3 py-1.5 text-sm font-medium text-white">
        <AlertOctagon size={15} aria-hidden />{t('del.title')}
      </p>
      <p dir="auto" className="line-clamp-2 px-3 py-2 text-sm text-ink">{note}</p>
    </div>
  );
}
