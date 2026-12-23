'use client';

import { useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, UserRound } from 'lucide-react';
import { buttonClass } from '@/components/primitives';
import { useMessages } from '@/lib/i18n/provider';
import { AttributionPicker, type AttributedUser } from './attribution-picker';

/**
 * Who a batch or an item belongs to, changed after the upload (0052): the
 * current attribution, and a disclosure with the picker and Save. For a batch
 * the server applies it to every item in it. Experts and administrators only
 * (the routes check again).
 */
export function AttributionEditor({ endpoint, current, scope }: {
  endpoint: string;
  current: AttributedUser | null;
  scope: 'batch' | 'item';
}) {
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<AttributedUser | null>(current);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(endpoint, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attributedUserId: choice?.id ?? null }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) { setMessage({ text: body?.error?.message ?? t('error.didNotGoThrough'), error: true }); return; }
      setMessage({ text: scope === 'batch' ? t('attr.savedBatch', { count: body.data.items ?? 0 }) : t('attr.saved') });
      setOpen(false);
      toggle.current?.focus();
      router.refresh();
    } catch {
      setMessage({ text: t('error.didNotGoThrough'), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <UserRound size={16} aria-hidden />
        <span>{t(scope === 'batch' ? 'attr.batchFor' : 'attr.itemFor')}:{' '}
          <bdi dir="auto" className="font-medium text-ink">{current ? current.name ?? current.email : t('attr.uploader')}</bdi>
        </span>
        <button ref={toggle} type="button" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => { setChoice(current); setOpen(!open); }}
          className="inline-flex min-h-11 items-center rounded-full px-3 font-medium text-accent underline underline-offset-4">
          {t('attr.change')}
        </button>
      </p>
      <div id={`${id}-panel`} hidden={!open} className="space-y-3 rounded-lg border border-rule bg-paper-2 p-3">
        <AttributionPicker value={choice} onChange={setChoice} disabled={busy}
          hint={t(scope === 'batch' ? 'attr.hintBatch' : 'attr.hintItem')} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass('primary')} disabled={busy} onClick={() => void save()}>
            {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}{t('attr.save')}
          </button>
          <button type="button" className={buttonClass('quiet')} disabled={busy} onClick={() => { setOpen(false); toggle.current?.focus(); }}>{t('staging.dialog.cancel')}</button>
        </div>
      </div>
      {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-critical' : 'text-sm text-ink'}>{message.text}</p>}
    </div>
  );
}
