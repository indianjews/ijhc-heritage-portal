'use client';

import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { buttonClass } from '@/components/primitives';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import { cardErrors } from '@/lib/items/bulk-upload';
import type { DraftMetadata } from '@/lib/staging/schema';
import { cn } from '@/lib/utils';
import { Modal } from './modal';
import { AttributionPicker, type AttributedUser } from '@/components/attribution-picker';

const inputClass = 'min-h-11 w-full rounded-lg border border-control bg-paper px-3 py-2 text-start';

/** A name for a new folder, or a new name for a folder or an item. */
export function NameDialog({ title, label, initial, onSubmit, onClose }: {
  title: string; label: string; initial: string; onSubmit: (name: string) => void; onClose: () => void;
}) {
  const t = useMessages();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  const valid = value.trim().length > 0 && value.trim().length <= 200;
  return (
    <Modal title={title} onClose={onClose} initialFocus={field}>
      <form onSubmit={(e) => { e.preventDefault(); if (valid) onSubmit(value.trim()); }} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={`${id}-name`} className="block font-medium">{label}</label>
          <input id={`${id}-name`} ref={field} type="text" dir="auto" maxLength={200} value={value} className={inputClass} onChange={(e) => setValue(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="submit" className={buttonClass('primary')} disabled={!valid}>{t('staging.dialog.ok')}</button>
          <button type="button" className={buttonClass('quiet')} onClick={onClose}>{t('staging.dialog.cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Where to move a folder or an item: the root or any folder; a folder's own subtree is disabled. */
export function MoveDialog({ title, targets, current, onSubmit, onClose }: {
  title: string;
  targets: { id: string | null; name: string; depth: number; allowed: boolean }[];
  current: string | null;
  onSubmit: (folderId: string | null) => void;
  onClose: () => void;
}) {
  const t = useMessages();
  const id = useId();
  const [choice, setChoice] = useState<string | null | undefined>(undefined);
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (choice !== undefined) onSubmit(choice); }} className="space-y-4">
        <fieldset>
          <legend className="font-medium">{t('staging.move.to')}</legend>
          <div className="mt-2 max-h-80 space-y-1 overflow-y-auto">
            {targets.map((target) => (
              <label key={target.id ?? 'root'} style={{ paddingInlineStart: `${target.depth * 1.25}rem` }}
                className={cn('flex min-h-11 items-center gap-3', target.allowed ? 'cursor-pointer' : 'text-muted')}>
                <input type="radio" name={`${id}-target`} className="h-5 w-5 accent-[var(--color-accent-strong)]"
                  disabled={!target.allowed} checked={choice === target.id} onChange={() => setChoice(target.id)} />
                <span dir="auto">{target.id === null ? t('staging.tree.root') : target.name}</span>
                {target.id === current && <span className="text-sm text-muted">{t('staging.move.current')}</span>}
                {!target.allowed && <span className="text-sm text-muted">{t('staging.move.blocked')}</span>}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-3">
          <button type="submit" className={buttonClass('primary')} disabled={choice === undefined || choice === current}>{t('staging.move.submit')}</button>
          <button type="button" className={buttonClass('quiet')} onClick={onClose}>{t('staging.dialog.cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** A yes/no question; the safe answer has focus. */
export function ConfirmDialog({ title, body, confirmLabel, danger = false, onConfirm, onClose, busy = false, children }: {
  title: string; body: string; confirmLabel: string; danger?: boolean; busy?: boolean;
  onConfirm: () => void; onClose: () => void; children?: React.ReactNode;
}) {
  const t = useMessages();
  const id = useId();
  const keep = useRef<HTMLButtonElement>(null);
  return (
    <Modal alert={danger} title={title} onClose={onClose} describedBy={`${id}-body`} initialFocus={keep} closeDisabled={busy}>
      <p id={`${id}-body`}>{body}</p>
      {children}
      <div className="mt-5 flex flex-wrap gap-3">
        <button ref={keep} type="button" className={buttonClass('quiet')} onClick={onClose} disabled={busy}>{t('staging.dialog.cancel')}</button>
        <button type="button" onClick={onConfirm} disabled={busy}
          className={danger ? 'inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-5 font-medium text-paper disabled:opacity-50' : buttonClass('primary')}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/** The /archive-upload batch answers, for the whole draft: dating, copyright and collector, consent. */
export function BatchDetailsDialog({ initial, initialAttribution = null, canAttribute = true, consentVersion, readOnly, onApply, onClose }: {
  initial: DraftMetadata; initialAttribution?: AttributedUser | null; canAttribute?: boolean; consentVersion: string; readOnly: boolean;
  onApply: (metadata: DraftMetadata, attribution: AttributedUser | null) => void; onClose: () => void;
}) {
  const t = useMessages();
  const id = useId();
  const [period, setPeriod] = useState(initial.period ?? '');
  const [periodUnknown, setPeriodUnknown] = useState(Boolean(initial.periodUnknown));
  const [creditRequired, setCreditRequired] = useState<boolean | null>(initial.creditRequired ?? null);
  const [collectorName, setCollectorName] = useState(initial.collectorName ?? '');
  const [consented, setConsented] = useState(Boolean(initial.consentVersion));
  const [attribution, setAttribution] = useState<AttributedUser | null>(initialAttribution);
  const errors = cardErrors({ fileCount: 1, youtubeUrl: '', period, periodUnknown, creditRequired, collectorName });
  const err = (field: keyof typeof errors) => (errors[field] ? t(errors[field] as MessageKey) : null);

  function apply(event: React.FormEvent) {
    event.preventDefault();
    onApply({
      ...(periodUnknown ? { periodUnknown: true } : period.trim() ? { period: period.trim(), periodUnknown: false } : {}),
      ...(creditRequired !== null ? { creditRequired } : {}),
      ...(creditRequired && collectorName.trim() ? { collectorName: collectorName.trim() } : {}),
      ...(consented ? { consentVersion: initial.consentVersion || consentVersion } : {}),
    }, attribution);
  }

  return (
    <Modal title={t('staging.batch.title')} onClose={onClose}>
      <form onSubmit={apply} className="space-y-5">
        <p className="text-sm text-muted">{t('staging.batch.intro')}</p>
        <fieldset className="space-y-2" disabled={readOnly}>
          <legend className="font-medium">{t('bulk.dating')}</legend>
          <label htmlFor={`${id}-period`} className="block text-sm text-muted">{t('bulk.datingHint')}</label>
          <input id={`${id}-period`} type="text" dir="ltr" inputMode="numeric" value={period} disabled={readOnly || periodUnknown}
            className={cn(inputClass, 'max-w-xs')} aria-invalid={Boolean(err('period'))} aria-describedby={err('period') ? `${id}-period-error` : undefined}
            onChange={(e) => setPeriod(e.target.value)} />
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent-strong)]" checked={periodUnknown}
              onChange={(e) => { setPeriodUnknown(e.target.checked); if (e.target.checked) setPeriod(''); }} />
            {t('bulk.dateUnknown')}
          </label>
          {err('period') && <p id={`${id}-period-error`} className="text-sm text-critical">{err('period')}</p>}
        </fieldset>
        <fieldset className="space-y-2" disabled={readOnly}>
          <legend className="font-medium">{t('bulk.credit')}</legend>
          <div className="flex flex-wrap gap-3">
            {([true, false] as const).map((value) => (
              <label key={String(value)} className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4',
                creditRequired === value ? 'border-accent-strong bg-accent-wash' : 'border-control bg-paper')}>
                <input type="radio" name={`${id}-credit`} className="h-5 w-5 accent-[var(--color-accent-strong)]"
                  checked={creditRequired === value} onChange={() => { setCreditRequired(value); if (!value) setCollectorName(''); }} />
                {t(value ? 'bulk.creditYes' : 'bulk.creditNo')}
              </label>
            ))}
          </div>
          {creditRequired && (
            <div className="space-y-1.5">
              <label htmlFor={`${id}-collector`} className="block font-medium">{t('bulk.collector')}</label>
              <input id={`${id}-collector`} type="text" dir="auto" maxLength={200} value={collectorName} className={inputClass}
                aria-invalid={Boolean(err('collector'))} aria-describedby={err('collector') ? `${id}-collector-error` : undefined}
                onChange={(e) => setCollectorName(e.target.value)} />
              {err('collector') && <p id={`${id}-collector-error`} className="text-sm text-critical">{err('collector')}</p>}
            </div>
          )}
        </fieldset>
        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent-strong)]" checked={consented} disabled={readOnly}
            onChange={(e) => setConsented(e.target.checked)} />
          <span className="text-start">
            {t('bulk.consent')}{' '}
            <Link href="/handling" className="underline underline-offset-2" target="_blank">{t('bulk.consentLink')}</Link>
          </span>
        </label>
        {/* Whose account every published item will belong to (0052): staff only; a permitted uploader's draft is their own. */}
        {canAttribute && <AttributionPicker value={attribution} onChange={setAttribution} disabled={readOnly} />}
        <div className="flex flex-wrap gap-3">
          {!readOnly && <button type="submit" className={buttonClass('primary')}>{t('staging.batch.apply')}</button>}
          <button type="button" className={buttonClass('quiet')} onClick={onClose}>{t(readOnly ? 'staging.dialog.close' : 'staging.dialog.cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}
