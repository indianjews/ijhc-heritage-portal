'use client';

import { useId, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { RecycleBinIcon } from '@/components/review-decision-buttons';
import { useMessages } from '@/lib/i18n/provider';

/**
 * "Reject 4 items?" / "Move 4 items to the recycle bin?" — the bulk versions
 * of the card decisions on /review (PR #55). Names the count and the first
 * titles; Cancel has focus, Escape closes, focus goes back to the bar button.
 * Reject takes no note (the single Reject takes none); the bin takes one
 * optional reason for all, as the single bin route already accepts.
 *
 * The parent sends the request (POST /api/items/bulk-decide) and closes the
 * dialog with the outcome; a request that fails outright stays here as an
 * alert so the reviewer can try again or cancel.
 */
const SHOWN = 8;

export function BulkDecisionDialog({ kind, titles, busy, error, onConfirm, onClose }: {
  kind: 'reject' | 'bin';
  titles: string[];
  busy: boolean;
  error: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const t = useMessages();
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState('');
  const reject = kind === 'reject';
  const count = titles.length;
  return (
    <Modal alert title={t(reject ? 'bulk4.rejectTitle' : 'bulk4.binTitle', { count })} onClose={onClose}
      describedBy={`${id}-body`} initialFocus={cancel} closeDisabled={busy}>
      <div id={`${id}-body`} className="space-y-3" data-bulk-dialog={kind}>
        <p>{t(reject ? 'bulk4.rejectBody' : 'bulk4.binBody', { count })}</p>
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-rule-strong bg-paper-2 px-3 py-2" aria-label={t('bulk4.selectedList')}>
          {titles.slice(0, SHOWN).map((title, index) => <li key={`${title}-${index}`} dir="auto" className="break-words">{title}</li>)}
          {count > SHOWN && <li className="text-muted">{t('bulk4.more', { count: count - SHOWN })}</li>}
        </ul>
      </div>
      {!reject && (
        <div className="mt-3 space-y-1.5">
          <label htmlFor={`${id}-reason`} className="block font-medium">{t('bulk4.reason')}</label>
          <textarea id={`${id}-reason`} dir="auto" rows={2} maxLength={300} value={reason} disabled={busy}
            aria-describedby={`${id}-reason-hint`} onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-control bg-paper px-3 py-2 text-start" />
          <p id={`${id}-reason-hint`} className="text-sm text-muted">{t('bulk4.reasonHint')}</p>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-critical">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-3">
        <button ref={cancel} type="button" onClick={onClose} disabled={busy}
          className="inline-flex min-h-11 items-center rounded-full border border-rule-strong bg-paper px-5 font-medium hover:bg-paper-2 disabled:opacity-50">
          {t('review4.cancel')}
        </button>
        <button type="button" onClick={() => onConfirm(reason.trim())} disabled={busy} data-confirm={`bulk-${kind}`}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-5 font-medium text-paper disabled:opacity-50">
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : reject ? <X size={16} aria-hidden /> : <RecycleBinIcon size={16} />}
          {t(reject ? 'bulk4.rejectConfirm' : 'bulk4.binConfirm', { count })}
        </button>
      </div>
    </Modal>
  );
}
