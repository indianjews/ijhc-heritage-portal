'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Pause, Play } from 'lucide-react';
import { buttonClass } from '@/components/primitives';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import { cronIsraelHours, QUEUE_CRON_UTC, validateHours, windowMeetsCron } from '@/lib/upload/batch-schedule';
import type { ArchiveBatch } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * Pause/resume and the active hours of one archive batch (0044). Content
 * experts and administrators; the route and RLS check that again.
 *
 * The hours are Israel time, inclusive: 09 → 17 is 09:00–17:59; 22 → 07 wraps
 * midnight. Both empty, or "24/7", is any hour.
 */
const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

export function BatchControls({ batch }: { batch: Pick<ArchiveBatch, 'id' | 'name' | 'is_paused' | 'active_from_hour' | 'active_until_hour'> }) {
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const [from, setFrom] = useState(batch.active_from_hour === null ? '' : String(batch.active_from_hour));
  const [until, setUntil] = useState(batch.active_until_hour === null ? '' : String(batch.active_until_hour));
  const [busy, setBusy] = useState<'pause' | 'hours' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const fromHour = from === '' ? null : Number(from);
  const untilHour = until === '' ? null : Number(until);
  const errorId = `${id}-error`;

  async function send(body: Record<string, unknown>, what: 'pause' | 'hours', message: MessageKey) {
    setBusy(what);
    setError(null);
    setSaved(null);
    try {
      const response = await fetch(`/api/archive-batches/${batch.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok) {
        setError(result?.error?.message ?? t('error.didNotGoThrough'));
        return;
      }
      setSaved(t(message));
      router.refresh();
    } catch {
      setError(t('error.didNotGoThrough'));
    } finally {
      setBusy(null);
    }
  }

  function saveHours(next: { from: number | null; until: number | null }) {
    const problem = validateHours(next.from, next.until);
    if (problem) {
      setSaved(null);
      setError(t(problem));
      return;
    }
    void send({ hours: next }, 'hours', next.from === null ? 'batches.savedAnyHour' : 'batches.savedHours');
  }

  const invalid = Boolean(error) && busy === null && validateHours(fromHour, untilHour) !== null;
  const missesCron = validateHours(fromHour, untilHour) === null && !windowMeetsCron(fromHour, untilHour);

  return (
    <div className="mt-4 space-y-4">
      <button
        type="button"
        className={buttonClass(batch.is_paused ? 'primary' : 'quiet')}
        disabled={busy !== null}
        onClick={() => send({ isPaused: !batch.is_paused }, 'pause', batch.is_paused ? 'batches.resumed' : 'batches.paused')}
      >
        {busy === 'pause' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : batch.is_paused ? <Play size={18} aria-hidden /> : <Pause size={18} aria-hidden />}
        {batch.is_paused ? t('batches.resume', { name: batch.name }) : t('batches.pause', { name: batch.name })}
      </button>

      <fieldset className="space-y-3" disabled={busy !== null}>
        <legend className="font-medium">{t('batches.hours')}</legend>
        <p id={`${id}-hint`} className="text-sm text-muted">{t('batches.hoursHint')}</p>
        <div className="flex flex-wrap items-end gap-3">
          {([['from', from, setFrom, 'batches.fromHour'], ['until', until, setUntil, 'batches.untilHour']] as const).map(([key, value, set, label]) => (
            <div key={key} className="space-y-1">
              <label htmlFor={`${id}-${key}`} className="block text-sm font-medium">{t(label)}</label>
              <select
                id={`${id}-${key}`}
                dir="ltr"
                value={value}
                onChange={(e) => { set(e.target.value); setError(null); setSaved(null); }}
                aria-invalid={invalid || undefined}
                aria-describedby={[`${id}-hint`, invalid ? errorId : ''].filter(Boolean).join(' ')}
                className={cn('h-11 rounded-lg border bg-paper px-3', invalid ? 'border-critical' : 'border-control')}
              >
                <option value="">{t('batches.anyHourOption')}</option>
                {HOURS.map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
              </select>
            </div>
          ))}
          <button type="button" className={buttonClass('primary')} onClick={() => saveHours({ from: fromHour, until: untilHour })}>
            {busy === 'hours' && <Loader2 size={18} className="animate-spin" aria-hidden />}
            {t('batches.saveHours')}
          </button>
          <button
            type="button"
            className={buttonClass('quiet')}
            onClick={() => { setFrom(''); setUntil(''); saveHours({ from: null, until: null }); }}
          >
            {t('batches.anyHour')}
          </button>
        </div>
        {/* Live, so the consequence of a choice is said before it is saved. */}
        <p aria-live="polite" className="text-sm text-caution">
          {missesCron ? t('batches.missesCron', { hours: cronIsraelHours().map((h) => `${String(h).padStart(2, '0')}:${String(QUEUE_CRON_UTC.minute).padStart(2, '0')}`).join(' / ') }) : ''}
        </p>
      </fieldset>

      {error && <p id={errorId} role="alert" className="text-sm text-critical">{error}</p>}
      <p role="status" className="text-sm text-sage">{saved ?? ''}</p>
    </div>
  );
}
