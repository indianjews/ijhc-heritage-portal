'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, RotateCcw } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

/**
 * "Retry AI" on /review/upload-status (0049): sends one item's failed
 * readings — or, without `item`, every failed one in the batch — back to the
 * queue for the next 10-minute run. The outcome is announced on the page
 * (the button itself is gone once the item is waiting again).
 */
export function RetryAiButton({ batchId, item, count }: {
  batchId: string;
  /** One item; without it, the whole batch. */
  item?: { id: string; title: string };
  /** Failed items in the batch, for the batch button's label. */
  count?: number;
}) {
  const t = useMessages();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function retry() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/archive-batches/${batchId}/retry`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item ? { itemId: item.id } : {}),
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok) {
        setError(result?.error?.message ?? t('error.didNotGoThrough'));
        return;
      }
      router.push(`/review/upload-status?retried=${result.data.requeued}`);
      router.refresh();
    } catch {
      setError(t('error.didNotGoThrough'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className={cn('inline-flex flex-wrap items-center gap-2', !item && 'mt-3')}>
      <button
        type="button"
        onClick={retry}
        disabled={busy}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-control px-3 font-medium transition-colors hover:border-accent-strong hover:bg-accent-wash disabled:opacity-50',
          item ? 'min-h-11 text-sm' : 'min-h-11 px-4',
        )}
      >
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RotateCcw size={14} aria-hidden />}
        {item ? t('retryAi.one') : t('retryAi.all', { count: count ?? 0 })}
        {item && <span className="sr-only">: {item.title}</span>}
      </button>
      {error && <span role="alert" className="text-sm text-critical">{error}</span>}
    </span>
  );
}
