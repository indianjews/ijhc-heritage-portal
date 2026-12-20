import { AlertTriangle, Info } from 'lucide-react';
import type { MessageKey } from '@/lib/i18n/messages';
import type { ReadingKind, ReadingReason } from '@/lib/ai/reading-status';
import { cn } from '@/lib/utils';

/**
 * The words and badge for an item the AI has no reading for (reading-status.ts).
 * Presentational only, so server pages and client screens share it: the
 * caller translates. "Unavailable" is information, not an alarm (neutral,
 * with an info icon); a temporary failure is a fault (critical, with a warning
 * icon). Both meet 4.5:1 text and 3:1 edge contrast on paper and paper-2.
 */

export function readingReasonKey(reason: ReadingReason): MessageKey {
  return `aiStatus.reason.${reason}` as MessageKey;
}

/** The badge's label: full ("AI reading unavailable") or short for dense lists ("AI unavailable"). */
export function readingKindKey(kind: ReadingKind, short = false): MessageKey {
  if (kind === 'unavailable') return short ? 'aiStatus.unavailableShort' : 'aiStatus.unavailable';
  return 'aiStatus.temporary';
}

export function ReadingBadge({ kind, label, className }: { kind: ReadingKind; label: string; className?: string }) {
  const Icon = kind === 'unavailable' ? Info : AlertTriangle;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium',
        kind === 'unavailable' ? 'border-control bg-paper-2 text-ink' : 'border-critical bg-paper text-critical',
        className,
      )}
    >
      <Icon size={14} className="shrink-0" aria-hidden />
      {label}
    </span>
  );
}
