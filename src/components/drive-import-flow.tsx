'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Loader2 } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import { cardErrors } from '@/lib/items/bulk-upload';
import { reportCsv, reportFileName } from '@/lib/gdrive/report';
import { parseDriveFolderUrl } from '@/lib/gdrive/url';
import { cn, formatBytes } from '@/lib/utils';

/**
 * The Drive import screen: paste a shared folder link → check it → see what
 * will be imported and what cannot (with a CSV of the latter) → answer the
 * batch questions → start. The import runs on the server; the page can be
 * closed once it has started. Every rule is checked again by the routes.
 */

type Skipped = { path: string; fileName: string; mimeType: string; sizeBytes: number | null; reasonKey: string };
type Inspection = {
  folderName: string;
  summary: { items: number; files: number; bytes: number; skipped: number };
  skipped: Skipped[];
};

const inputClass = 'min-h-11 w-full rounded-lg border border-control bg-paper px-3 py-2 text-start';
const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 font-medium disabled:opacity-50';

export function DriveImportFlow({ consentVersion }: { consentVersion: string }) {
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const [url, setUrl] = useState('');
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [period, setPeriod] = useState('');
  const [periodUnknown, setPeriodUnknown] = useState(false);
  const [creditRequired, setCreditRequired] = useState<boolean | null>(null);
  const [collectorName, setCollectorName] = useState('');
  const [consented, setConsented] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const preview = useRef<HTMLHeadingElement>(null);
  // A new result appears below the form: take the reader to it, once rendered.
  useEffect(() => { if (inspection) preview.current?.focus(); }, [inspection]);

  const linkValid = parseDriveFolderUrl(url) !== null;
  const reason = (key: string) => t(`gdrive.reason.${key}` as MessageKey);
  const errors = cardErrors({ fileCount: 1, youtubeUrl: '', period, periodUnknown, creditRequired, collectorName });
  const shown = (field: keyof typeof errors) => (showErrors && errors[field] ? t(errors[field] as MessageKey) : null);

  async function check(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setInspection(null);
    if (!linkValid) { setError(t('gdrive.err.invalidLink')); return; }
    setChecking(true);
    try {
      const response = await fetch('/api/import/gdrive/inspect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
      });
      const body = await response.json().catch(() => null);
      if (!body?.ok) { setError(body?.error?.message ?? t('error.didNotGoThrough')); return; }
      setInspection(body.data);
    } catch {
      setError(t('error.didNotGoThrough'));
    } finally {
      setChecking(false);
    }
  }

  function downloadReport() {
    if (!inspection) return;
    const csv = reportCsv(inspection.skipped.map((s) => ({ path: s.path, fileName: s.fileName, reason: reason(s.reasonKey) })));
    const href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = href;
    a.download = reportFileName(inspection.folderName);
    a.click();
    URL.revokeObjectURL(href);
  }

  async function start() {
    setShowErrors(true);
    setError(null);
    if (Object.keys(errors).length || !consented || !inspection) return;
    setStarting(true);
    try {
      const response = await fetch('/api/import/gdrive/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url, period: periodUnknown ? undefined : period, periodUnknown, creditRequired,
          collectorName: creditRequired ? collectorName.trim() : undefined, consentVersion,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!body?.ok) { setError(body?.error?.message ?? t('error.didNotGoThrough')); return; }
      router.push(`/review/upload-status?driveStarted=${body.data.items}`);
    } catch {
      setError(t('error.didNotGoThrough'));
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="mt-8 space-y-10">
      <form onSubmit={check} className="space-y-3" noValidate>
        <label htmlFor={`${id}-url`} className="block font-medium">{t('gdrive.linkLabel')}</label>
        <p id={`${id}-url-hint`} className="text-sm text-muted">{t('gdrive.linkHint')}</p>
        <div className="flex flex-wrap gap-3">
          <input id={`${id}-url`} type="url" dir="ltr" inputMode="url" autoComplete="off" value={url}
            className={cn(inputClass, 'min-w-0 flex-1 basis-72')} disabled={checking || starting}
            aria-describedby={`${id}-url-hint`} aria-invalid={error && !linkValid ? true : undefined}
            onChange={(e) => { setUrl(e.target.value); setInspection(null); }} />
          <button type="submit" disabled={checking || starting || !url.trim()} className={cn(buttonClass, 'bg-accent-strong text-paper hover:bg-accent')}>
            {checking && <Loader2 size={16} className="animate-spin" aria-hidden />}
            {t('gdrive.check')}
          </button>
        </div>
        {checking && <p role="status" className="text-sm text-muted">{t('gdrive.checking')}</p>}
      </form>

      {error && <p role="alert" className="rounded-lg border-s-4 border-critical bg-paper px-4 py-3 text-critical">{error}</p>}

      {inspection && (
        <section aria-labelledby={`${id}-preview`} className="space-y-6">
          <h2 id={`${id}-preview`} ref={preview} tabIndex={-1} className="font-display text-2xl">
            {t('gdrive.previewTitle')} <bdi dir="auto">{inspection.folderName}</bdi>
          </h2>
          <p role="status" className="rounded-lg border border-rule bg-paper-2 px-4 py-3 text-ink">
            {t('gdrive.ready', { files: inspection.summary.files, items: inspection.summary.items, size: formatBytes(inspection.summary.bytes) })}
          </p>

          {inspection.skipped.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-display text-xl">{t('gdrive.skippedTitle', { count: inspection.skipped.length })}</h3>
              <p className="text-sm text-muted">{t('gdrive.skippedIntro')}</p>
              <button type="button" onClick={downloadReport} className={cn(buttonClass, 'border border-control bg-paper text-ink hover:bg-surface')}>
                <Download size={16} aria-hidden />{t('gdrive.reportDownload')}
              </button>
              <div className="max-h-96 overflow-auto rounded-lg border border-rule">
                <table className="w-full text-start text-sm">
                  <caption className="sr-only">{t('gdrive.skippedTitle', { count: inspection.skipped.length })}</caption>
                  <thead className="sticky top-0 bg-paper-2">
                    <tr>
                      <th scope="col" className="p-2 text-start">{t('gdrive.col.path')}</th>
                      <th scope="col" className="p-2 text-start">{t('gdrive.col.file')}</th>
                      <th scope="col" className="p-2 text-start">{t('gdrive.col.reason')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {inspection.skipped.map((row, index) => (
                      <tr key={`${row.path}/${row.fileName}/${index}`}>
                        <td className="p-2 break-all"><bdi dir="auto">{row.path}</bdi></td>
                        <td className="p-2 break-all"><bdi dir="auto">{row.fileName}</bdi></td>
                        <td className="p-2">{reason(row.reasonKey)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {inspection.summary.items > 0 ? (
            <div className="space-y-5">
              <h3 className="font-display text-xl">{t('gdrive.batchTitle')}</h3>
              <fieldset className="space-y-2" disabled={starting}>
                <legend className="font-medium">{t('bulk.dating')} <span className="text-critical">*</span></legend>
                <label htmlFor={`${id}-period`} className="block text-sm text-muted">{t('bulk.datingHint')}</label>
                <input id={`${id}-period`} type="text" dir="ltr" inputMode="numeric" value={period}
                  className={cn(inputClass, 'max-w-xs', shown('period') && 'border-critical')} disabled={starting || periodUnknown}
                  aria-invalid={Boolean(shown('period'))} aria-describedby={shown('period') ? `${id}-period-error` : undefined}
                  onChange={(e) => setPeriod(e.target.value)} />
                <label className="flex min-h-11 cursor-pointer items-center gap-3">
                  <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent-strong)]" checked={periodUnknown}
                    onChange={(e) => { setPeriodUnknown(e.target.checked); if (e.target.checked) setPeriod(''); }} />
                  {t('bulk.dateUnknown')}
                </label>
                {shown('period') && <p id={`${id}-period-error`} role="alert" className="text-sm text-critical">{shown('period')}</p>}
              </fieldset>

              <fieldset className="space-y-2" disabled={starting}>
                <legend className="font-medium">{t('bulk.credit')} <span className="text-critical">*</span></legend>
                <div className="flex flex-wrap gap-3">
                  {([true, false] as const).map((value) => (
                    <label key={String(value)} className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4',
                      creditRequired === value ? 'border-accent-strong bg-accent-wash' : 'border-control bg-paper')}>
                      <input type="radio" name={`${id}-credit`} className="h-5 w-5 accent-[var(--color-accent-strong)]"
                        checked={creditRequired === value} aria-describedby={shown('credit') ? `${id}-credit-error` : undefined}
                        onChange={() => { setCreditRequired(value); if (!value) setCollectorName(''); }} />
                      {t(value ? 'bulk.creditYes' : 'bulk.creditNo')}
                    </label>
                  ))}
                </div>
                {shown('credit') && <p id={`${id}-credit-error`} role="alert" className="text-sm text-critical">{shown('credit')}</p>}
                {creditRequired && (
                  <div className="space-y-1.5">
                    <label htmlFor={`${id}-collector`} className="block font-medium">{t('bulk.collector')} <span className="text-critical">*</span></label>
                    <input id={`${id}-collector`} type="text" dir="auto" maxLength={200} value={collectorName}
                      className={cn(inputClass, shown('collector') && 'border-critical')}
                      aria-invalid={Boolean(shown('collector'))} aria-describedby={shown('collector') ? `${id}-collector-error` : undefined}
                      onChange={(e) => setCollectorName(e.target.value)} />
                    {shown('collector') && <p id={`${id}-collector-error`} role="alert" className="text-sm text-critical">{shown('collector')}</p>}
                  </div>
                )}
              </fieldset>

              <div>
                <label className="flex min-h-11 cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent-strong)]" checked={consented} disabled={starting}
                    aria-invalid={showErrors && !consented ? true : undefined}
                    aria-describedby={showErrors && !consented ? `${id}-consent-error` : undefined}
                    onChange={(e) => setConsented(e.target.checked)} />
                  <span className="text-start">
                    {t('bulk.consent')}{' '}
                    <Link href="/handling" className="underline underline-offset-2" target="_blank">{t('bulk.consentLink')}</Link>
                  </span>
                </label>
                {showErrors && !consented && <p id={`${id}-consent-error`} role="alert" className="text-sm text-critical">{t('bulk.err.consent')}</p>}
              </div>

              <div className="space-y-2">
                <button type="button" onClick={start} disabled={starting} aria-describedby={`${id}-start-note`}
                  className={cn(buttonClass, 'bg-accent-strong text-paper hover:bg-accent')}>
                  {starting && <Loader2 size={16} className="animate-spin" aria-hidden />}
                  {t('gdrive.start', { count: inspection.summary.items })}
                </button>
                <p id={`${id}-start-note`} className="text-sm text-muted">{t('gdrive.startNote')}</p>
                {starting && <p role="status" className="text-sm text-muted">{t('gdrive.starting')}</p>}
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-rule bg-paper-2 px-4 py-3">{t('gdrive.err.nothing')}</p>
          )}
        </section>
      )}
    </div>
  );
}
