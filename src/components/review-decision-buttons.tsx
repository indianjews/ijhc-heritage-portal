'use client';

import { useId, useRef, type ReactNode } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { useMessages } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

/**
 * The review decision controls, the same on a /review queue card and in the
 * /review/[id] workbench (24.12.2026):
 *
 * - Approve: a text button, solid green (`bg-positive`; paper-white text 4.85:1);
 * - Move to bin: icon only (a recycle bin, RecycleBinIcon), quiet and neutral (ink icon 11.8:1 on paper; its
 *   `border-control` edge 4.23:1 on paper, 3.87:1 on the card surface),
 *   named by `aria-label` and `title`;
 * - Reject: a red X, icon only (`critical` 6.26:1 on paper, 5.74:1 on the
 *   card surface; a 2px red edge), named the same way. It never rejects by
 *   itself: it opens a dialog.
 *
 * On a /review queue card (PR #52, `compact`) all three are the same small
 * white tile instead: 52×44 px, white, a thin soft-blue edge (#6f8bbf: 3.43:1
 * on white, 3.04:1 on the card surface), gentle corners (rounded-md), and the
 * meaning carried by calm colour on the icon and label — Approve green
 * #166534 (7.1:1), the bin indigo #1b2a4a (14.2:1), Reject muted crimson
 * #9f1239 (8.0:1); all ≥ 6:1 on the hover tint too. Approve stacks a small
 * check over a text-xs label so it fits the same width.
 *
 * All are at least 44×44px. The dialog (`DecisionDialog`) is a real
 * `role="dialog"`: focus moves to Cancel (the safe answer), Tab stays inside,
 * Escape closes it, and focus returns to the button that opened it.
 */

const ICON = 'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border transition-colors disabled:pointer-events-none disabled:opacity-50';
/** The card tile (PR #52): one size and one surface for all three decisions. */
export const CARD_TILE = 'inline-flex h-11 min-h-11 w-[3.25rem] min-w-11 shrink-0 items-center justify-center rounded-md border border-[#6f8bbf] bg-white transition-colors hover:bg-[#eef4fb] disabled:pointer-events-none disabled:opacity-50';

export function ApproveButton({ onClick, disabled, busy, children, describedBy, compact = false }: {
  onClick: () => void; disabled?: boolean; busy?: boolean; children: ReactNode; describedBy?: string;
  /** A queue card's slim rail: tighter sides, the same 44 px height. */
  compact?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-describedby={describedBy} data-decision="approve" data-tile={compact ? '' : undefined}
      className={compact
        ? cn(CARD_TILE, 'flex-col gap-0.5 px-1 text-xs font-medium leading-none text-[#166534]')
        : 'inline-flex min-h-11 items-center gap-2 rounded-full bg-positive px-5 font-medium text-paper transition-colors hover:bg-positive/90 disabled:pointer-events-none disabled:opacity-50'}>
      {busy ? <Loader2 size={compact ? 14 : 16} className="animate-spin" aria-hidden /> : <Check size={compact ? 14 : 16} strokeWidth={compact ? 2.5 : 2} aria-hidden />}
      {children}
    </button>
  );
}

/**
 * The recycle bin (24.12.2026): a bin with two recycling arrows inside, so the
 * button says "סל מחזור" — recoverable, an administrator can restore it — and
 * not "throw away". lucide-react has a plain bin and a bare recycle sign but no
 * bin-with-arrows, so it is drawn here in lucide's grid: 24×24, 2 px strokes
 * on currentColor, round caps, crisp at 18–20 px. Decorative: the button names
 * itself.
 */
export function RecycleBinIcon({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg data-icon="recycle-bin" xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      {/* Lid and handle */}
      <path d="M3 6h18" />
      <path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6" />
      {/* Bin body */}
      <path d="M5 6l1.1 13.2A2 2 0 0 0 8.1 21h7.8a2 2 0 0 0 2-1.8L19 6" />
      {/* Two recycling arrows, chasing each other */}
      <path strokeWidth={1.6} d="M9.3 13.1a2.9 2.9 0 0 1 4.9-1.5" />
      <path strokeWidth={1.6} d="M14.4 10.1v1.7h-1.7" />
      <path strokeWidth={1.6} d="M14.7 14.9a2.9 2.9 0 0 1-4.9 1.5" />
      <path strokeWidth={1.6} d="M9.6 17.9v-1.7h1.7" />
    </svg>
  );
}

/** Icon only. `label` is the full accessible name (with the item's title on a queue card); `hint` the tooltip. */
export function BinIconButton({ label, hint, onClick, disabled, busy, compact = false }: {
  label: string; hint: string; onClick: () => void; disabled?: boolean; busy?: boolean; compact?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={hint} data-decision="bin" data-tile={compact ? '' : undefined}
      className={compact ? cn(CARD_TILE, 'text-[#1b2a4a]') : cn(ICON, 'border-control bg-paper text-ink hover:bg-paper-2')}>
      {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <RecycleBinIcon size={20} />}
    </button>
  );
}

export function RejectIconButton({ label, hint, onClick, disabled, busy, compact = false }: {
  label: string; hint: string; onClick: () => void; disabled?: boolean; busy?: boolean; compact?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={hint} data-decision="reject" data-tile={compact ? '' : undefined}
      className={compact ? cn(CARD_TILE, 'text-[#9f1239]') : cn(ICON, 'border-2 border-critical bg-paper text-critical hover:bg-critical/8')}>
      {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <X size={compact ? 18 : 20} strokeWidth={compact ? 2.25 : 2.75} aria-hidden />}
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
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : reject ? <X size={16} aria-hidden /> : <RecycleBinIcon size={16} />}
          {t(reject ? 'review4.rejectConfirm' : 'review4.binConfirm')}
        </button>
      </div>
    </Modal>
  );
}
