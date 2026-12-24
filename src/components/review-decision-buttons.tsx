'use client';

import { useId, useRef, type ReactNode } from 'react';
import { Check, Loader2, Trash2, X } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { useMessages } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

/**
 * The review decision controls, the same on a /review queue card and in the
 * /review/[id] workbench (24.12.2026):
 *
 * - Approve: a text button, solid green (`bg-positive`; paper-white text 4.85:1);
 * - Move to bin: icon only, quiet and neutral (ink icon 11.8:1 on paper; its
 *   `border-control` edge 4.23:1 on paper, 3.87:1 on the card surface),
 *   named by `aria-label` and `title`;
 * - Reject: a red X, icon only (`critical` 6.26:1 on paper, 5.74:1 on the
 *   card surface; a 2px red edge), named the same way. It never rejects by
 *   itself: it opens a dialog.
 *
 * All are at least 44×44px. The dialog (`DecisionDialog`) is a real
 * `role="dialog"`: focus moves to Cancel (the safe answer), Tab stays inside,
 * Escape closes it, and focus returns to the button that opened it.
 */

const ICON = 'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border transition-colors disabled:pointer-events-none disabled:opacity-50';

export function ApproveButton({ onClick, disabled, busy, children, describedBy }: {
  onClick: () => void; disabled?: boolean; busy?: boolean; children: ReactNode; describedBy?: string;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-describedby={describedBy} data-decision="approve"
      className="inline-flex min-h-11 items-center gap-2 rounded-full bg-positive px-5 font-medium text-paper transition-colors hover:bg-positive/90 disabled:pointer-events-none disabled:opacity-50">
      {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Check size={16} aria-hidden />}
      {children}
    </button>
  );
}

/** Icon only. `label` is the full accessible name (with the item's title on a queue card); `hint` the tooltip. */
export function BinIconButton({ label, hint, onClick, disabled, busy }: {
  label: string; hint: string; onClick: () => void; disabled?: boolean; busy?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={hint} data-decision="bin"
      className={cn(ICON, 'border-control bg-paper text-ink hover:bg-paper-2')}>
      {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Trash2 size={18} aria-hidden />}
    </button>
  );
}

export function RejectIconButton({ label, hint, onClick, disabled, busy }: {
  label: string; hint: string; onClick: () => void; disabled?: boolean; busy?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={hint} data-decision="reject"
      className={cn(ICON, 'border-2 border-critical bg-paper text-critical hover:bg-critical/8')}>
      {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <X size={20} strokeWidth={2.75} aria-hidden />}
    </button>
  );
}

/**
 * "Reject this item?" / "Move this item to the bin?", naming the item.
 * Cancel has focus; the confirming button is red. An error stays inside the
 * dialog, announced, so the reviewer can try again or cancel.
 */
export function DecisionDialog({ kind, itemTitle, busy, error, onConfirm, onClose }: {
  kind: 'reject' | 'bin'; itemTitle: string; busy: boolean; error: string | null;
  onConfirm: () => void; onClose: () => void;
}) {
  const t = useMessages();
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const reject = kind === 'reject';
  return (
    <Modal title={t(reject ? 'review4.rejectTitle' : 'review4.binTitle')} onClose={onClose} describedBy={`${id}-body`} initialFocus={cancel} closeDisabled={busy}>
      <div id={`${id}-body`} className="space-y-2">
        <p className="rounded-lg border border-rule-strong bg-paper-2 px-3 py-2 font-medium break-words" dir="auto">{itemTitle}</p>
        <p>{t(reject ? 'review4.rejectBody' : 'review4.binBody')}</p>
      </div>
      {error && <p role="alert" className="mt-3 text-critical">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-3">
        <button ref={cancel} type="button" onClick={onClose} disabled={busy}
          className="inline-flex min-h-11 items-center rounded-full border border-rule-strong bg-paper px-5 font-medium hover:bg-paper-2 disabled:opacity-50">
          {t('review4.cancel')}
        </button>
        <button type="button" onClick={onConfirm} disabled={busy} data-confirm={kind}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-5 font-medium text-paper disabled:opacity-50">
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : reject ? <X size={16} aria-hidden /> : <Trash2 size={16} aria-hidden />}
          {t(reject ? 'review4.rejectConfirm' : 'review4.binConfirm')}
        </button>
      </div>
    </Modal>
  );
}
