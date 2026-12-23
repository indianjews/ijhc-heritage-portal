'use client';

import { useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Ban, Link2, Loader2, ShieldCheck } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { unapprovedSharingState } from '@/lib/sharing/engine';
import type { Profile } from '@/lib/types';
import { Modal } from '@/components/staging/modal';

/**
 * An account's family-sharing permissions, for administrators (0053): status
 * pills, and a disclosure to block or unblock sharing (blocking switches every
 * existing link off at once; with active links it asks first, and can revoke
 * them for good) and to set the pending-item permission — Off, Temporary
 * (7 days, 30 days, or a date) or Permanent. PATCH
 * /api/manage/accounts/[id]/sharing checks the role again.
 */
const DAY = 24 * 60 * 60 * 1000;
const tool = 'inline-flex min-h-11 items-center gap-2 rounded-full border border-control bg-paper px-4 font-medium text-ink hover:bg-surface disabled:opacity-50';

function endOfDay(date: string): string | null {
  const at = new Date(`${date}T23:59:59`);
  return Number.isFinite(at.getTime()) ? at.toISOString() : null;
}

export function SharingControls({ profile, activeLinks, now = new Date() }: { profile: Profile; activeLinks: number; now?: Date }) {
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [revokeToo, setRevokeToo] = useState(false);
  const blocked = Boolean(profile.sharing_blocked);
  const state = unapprovedSharingState(profile, now);
  const [mode, setMode] = useState<'disabled' | 'temporary' | 'permanent'>(profile.unapproved_sharing_mode ?? 'disabled');
  const [until, setUntil] = useState(profile.unapproved_sharing_expires_at?.slice(0, 10) ?? '');
  const name = profile.full_name ?? profile.email;
  const when = (iso: string) => new Date(iso).toLocaleDateString(document.documentElement.lang || 'en', { year: 'numeric', month: 'short', day: 'numeric' });

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/manage/accounts/${profile.id}/sharing`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const answer = await response.json().catch(() => null);
      if (!response.ok || !answer?.ok) { setMessage({ text: answer?.error?.message ?? t('error.didNotGoThrough'), error: true }); return; }
      setMessage({ text: done });
      router.refresh();
    } catch {
      setMessage({ text: t('error.didNotGoThrough'), error: true });
    } finally {
      setBusy(false);
    }
  }

  function block() {
    if (activeLinks > 0) { setConfirming(true); return; }
    void send({ sharingBlocked: true }, t('share.admin.blockedDone'));
  }

  function savePermission(event: React.FormEvent) {
    event.preventDefault();
    setDateError(null);
    if (mode === 'temporary') {
      const end = until ? endOfDay(until) : null;
      if (!end || Date.parse(end) <= Date.now()) { setMessage(null); setDateError(t(until ? 'share.admin.err.expiry.past' : 'share.admin.err.expiry.needed')); return; }
      void send({ unapprovedMode: 'temporary', unapprovedExpiresAt: end }, t('share.admin.permissionDone'));
      return;
    }
    void send({ unapprovedMode: mode, unapprovedExpiresAt: null }, t('share.admin.permissionDone'));
  }

  const preset = (days: number) => { setDateError(null); setUntil(new Date(Date.now() + days * DAY).toISOString().slice(0, 10)); };

  return (
    <div className="basis-full space-y-2" data-sharing-controls>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        {blocked ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-critical px-3 py-1 font-medium text-white"><Ban size={14} aria-hidden />{t('share.admin.pill.blocked')}</span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-rule px-3 py-1 text-ink"><ShieldCheck size={14} aria-hidden />{t('share.admin.pill.allowed')}</span>
        )}
        <span className={`rounded-full px-3 py-1 ${state === 'expired' ? 'border border-caution text-caution' : state === 'off' ? 'border border-rule text-muted' : 'bg-[#1b2a4a] text-white'}`}>
          {state === 'temporary'
            ? t('share.admin.pill.temporary', { date: when(profile.unapproved_sharing_expires_at!) })
            : t(`share.admin.pill.${state}` as 'share.admin.pill.off')}
        </span>
        <span className="inline-flex items-center gap-1 text-muted"><Link2 size={14} aria-hidden />{t('share.admin.links', { count: activeLinks })}</span>
        <button ref={toggle} type="button" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(!open)}
          className="inline-flex min-h-11 items-center rounded-full px-3 font-medium text-accent underline underline-offset-4">
          {t('share.admin.manage')}<span className="sr-only">: {name}</span>
        </button>
      </p>

      <div id={`${id}-panel`} hidden={!open} className="space-y-5 rounded-lg border border-rule bg-paper-2 p-4">
        <div className="space-y-2">
          <h3 className="font-medium">{t('share.admin.blockHeading')}</h3>
          <p className="text-sm text-muted">{t('share.admin.blockExplain')}</p>
          {blocked
            ? <button type="button" className={tool} disabled={busy} onClick={() => void send({ sharingBlocked: false }, t('share.admin.unblockedDone'))}>{t('share.admin.unblock')}</button>
            : <button type="button" disabled={busy} onClick={block} className="inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-critical px-4 font-medium text-critical hover:bg-critical/8 disabled:opacity-50"><Ban size={16} aria-hidden />{t('share.admin.block')}</button>}
        </div>

        <form onSubmit={savePermission} className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="font-medium">{t('share.admin.permissionHeading')}</legend>
            <p className="text-sm text-muted">{t('share.admin.permissionExplain')}</p>
            <div className="flex flex-wrap gap-3">
              {(['disabled', 'temporary', 'permanent'] as const).map((value) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-control bg-paper px-4">
                  <input type="radio" name={`${id}-mode`} value={value} checked={mode === value} onChange={() => setMode(value)} className="h-4 w-4 accent-[var(--color-accent-strong)]" />
                  {t(`share.admin.mode.${value}` as 'share.admin.mode.disabled')}
                </label>
              ))}
            </div>
          </fieldset>
          {mode === 'temporary' && (
            <div className="space-y-2">
              <div role="group" aria-label={t('share.admin.presets')} className="flex flex-wrap gap-2">
                <button type="button" className={tool} onClick={() => preset(7)}>{t('share.admin.days', { count: 7 })}</button>
                <button type="button" className={tool} onClick={() => preset(30)}>{t('share.admin.days', { count: 30 })}</button>
              </div>
              <label htmlFor={`${id}-until`} className="block text-sm font-medium">{t('share.admin.until')}</label>
              {/* No `min`: the browser's own refusal would never be announced; ours is (role=alert). */}
              <input id={`${id}-until`} type="date" dir="ltr" value={until} onChange={(e) => { setUntil(e.target.value); setDateError(null); }}
                aria-invalid={dateError ? true : undefined} aria-describedby={dateError ? `${id}-until-error` : undefined}
                className="min-h-11 rounded-lg border border-control bg-paper px-3" />
              {dateError && <p id={`${id}-until-error`} role="alert" className="text-sm text-critical">{dateError}</p>}
            </div>
          )}
          <button type="submit" disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 font-medium text-white hover:bg-primary-strong disabled:opacity-50">
            {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}{t('share.admin.savePermission')}
          </button>
        </form>
        {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-critical' : 'text-sm text-ink'}>{message.text}</p>}
      </div>

      {confirming && (
        <Modal alert title={t('share.admin.confirmTitle', { name })} onClose={() => setConfirming(false)} closeDisabled={busy}>
          <div className="space-y-4">
            <p>{t('share.admin.confirmBody', { count: activeLinks })}</p>
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={revokeToo} onChange={(e) => setRevokeToo(e.target.checked)} className="h-5 w-5 accent-[var(--color-accent-strong)]" />
              {t('share.admin.revokeToo', { count: activeLinks })}
            </label>
            <div className="flex flex-wrap gap-3">
              <button type="button" className={tool} onClick={() => setConfirming(false)} disabled={busy}>{t('staging.dialog.cancel')}</button>
              <button type="button" disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-5 font-medium text-white disabled:opacity-50"
                onClick={() => { setConfirming(false); void send({ sharingBlocked: true, ...(revokeToo ? { revokeLinks: true } : {}) }, t('share.admin.blockedDone')); }}>
                {t('share.admin.confirmBlock')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
