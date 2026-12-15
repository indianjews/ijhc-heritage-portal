'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { buttonClass } from '@/components/primitives';
import { useMessages } from '@/lib/i18n/provider';

/**
 * "Cancel & delete upload" for one archive batch (15.12.2026). Administrators
 * only: the page renders it for them alone, and the route and the database
 * function refuse anyone else.
 *
 * Two confirmations, and the safe choice is the easy one:
 *   * the dialog opens with focus on "Don't cancel", so Enter or Escape on
 *     arrival deletes nothing;
 *   * "Delete permanently" stays disabled until the person ticks that they
 *     understand the deletion is permanent.
 * Tab and Shift+Tab stay inside the dialog; Escape closes it; focus goes back
 * to the button that opened it.
 */
export function CancelBatchDialog({ batch, unpublished, published }: {
  batch: { id: string; name: string };
  /** Items that will be deleted. */
  unpublished: number;
  /** Items that stay, detached from the batch. */
  published: number;
}) {
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) keep.current?.focus();
  }, [open]);

  function close() {
    if (busy) return;
    setOpen(false);
    setUnderstood(false);
    setError(null);
    // After the dialog is gone from the page.
    requestAnimationFrame(() => opener.current?.focus());
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab' || !dialog.current) return;
    const focusable = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href]'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  async function confirm() {
    if (!understood || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/archive-batches/${batch.id}`, { method: 'DELETE' });
      const result = await response.json().catch(() => null);
      if (!result?.ok) {
        setError(result?.error?.message ?? t('error.didNotGoThrough'));
        setBusy(false);
        return;
      }
      const query = new URLSearchParams({ cancelled: batch.name, deleted: String(result.data.deleted), kept: String(result.data.kept) });
      router.push(`/review/upload-status?${query.toString()}`);
      router.refresh();
    } catch {
      setError(t('error.didNotGoThrough'));
      setBusy(false);
    }
  }

  return (
    <>
      <button ref={opener} type="button" onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-critical px-4 font-medium text-critical transition-colors hover:bg-critical/8">
        <Trash2 size={16} aria-hidden />
        {t('batches.cancel.button')}
        <span className="sr-only">: {batch.name}</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4">
          <div
            ref={dialog}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-body`}
            onKeyDown={onKeyDown}
            className="w-full max-w-lg rounded-2xl border border-rule bg-paper p-5 shadow-xl sm:p-6"
          >
            <h2 id={`${id}-title`} className="flex items-start gap-2 font-display text-xl">
              <AlertTriangle size={22} className="mt-0.5 shrink-0 text-critical" aria-hidden />
              <span dir="auto">{t('batches.cancel.title', { name: batch.name })}</span>
            </h2>
            <div id={`${id}-body`} className="mt-3 space-y-2">
              <p>{t('batches.cancel.body', { count: unpublished })}</p>
              {published > 0 && <p className="text-muted">{t('batches.cancel.kept', { count: published })}</p>}
            </div>

            <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-critical)]" checked={understood}
                disabled={busy} onChange={(e) => setUnderstood(e.target.checked)} />
              <span className="text-start font-medium">{t('batches.cancel.confirm')}</span>
            </label>

            {error && <p role="alert" className="mt-3 text-sm text-critical">{error}</p>}

            <div className="mt-5 flex flex-wrap gap-3">
              {/* The safe choice: first, filled, and where focus starts. */}
              <button ref={keep} type="button" className={buttonClass('primary')} onClick={close} disabled={busy}>
                {t('batches.cancel.keep')}
              </button>
              <button type="button" onClick={confirm} disabled={!understood || busy}
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-5 font-medium text-paper transition-opacity disabled:opacity-50">
                {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Trash2 size={16} aria-hidden />}
                {t('batches.cancel.delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
