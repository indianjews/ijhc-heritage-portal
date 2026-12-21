'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { CloudDownload, Download, Loader2, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import { reportCsv, reportFileName } from '@/lib/gdrive/report';
import { parseDriveFolderUrl } from '@/lib/gdrive/url';
import { cn, formatBytes } from '@/lib/utils';

/**
 * The top of /archive-upload for experts and administrators: import a shared
 * Google Drive folder (0050). A short guide, the link and "Check folder"
 * (POST /api/import/gdrive/inspect: metadata only, nothing is copied), then
 * what will be imported and what cannot, with a CSV of the latter, and a way
 * to clear the folder again. The batch answers and the submit button are the
 * page's own (archive-upload-flow.tsx), shared with the local upload.
 */

export type DriveSkipped = { path: string; fileName: string; mimeType: string; sizeBytes: number | null; reasonKey: string };
export type DriveInspection = {
  folderName: string;
  summary: { items: number; files: number; bytes: number; skipped: number };
  skipped: DriveSkipped[];
};
export type CheckedFolder = { url: string; inspection: DriveInspection };

const inputClass = 'min-h-11 w-full rounded-lg border border-control bg-paper px-3 py-2 text-start';
const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 font-medium disabled:opacity-50';

export function DriveImportSection({ checked, onChecked, onCleared, localActive, disabled }: {
  checked: CheckedFolder | null;
  onChecked: (folder: CheckedFolder) => void;
  onCleared: () => void;
  /** Files from this device are in the list below: the two are never sent together. */
  localActive: boolean;
  disabled: boolean;
}) {
  const t = useMessages();
  const id = useId();
  const [url, setUrl] = useState(checked?.url ?? '');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const results = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const reason = (key: string) => t(`gdrive.reason.${key}` as MessageKey);
  const inspection = checked?.inspection ?? null;

  // A new result appears below the form: take the reader to it, once rendered.
  // After "Clear", back to the link field, once it is rendered again.
  const shown = useRef<DriveInspection | null>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (inspection && inspection !== shown.current) results.current?.focus();
    if (!inspection && refocus.current) { refocus.current = false; field.current?.focus(); }
    shown.current = inspection;
  }, [inspection]);

  async function check(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!parseDriveFolderUrl(url)) { setError(t('gdrive.err.invalidLink')); return; }
    setChecking(true);
    try {
      const response = await fetch('/api/import/gdrive/inspect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
      });
      const body = await response.json().catch(() => null);
      if (!body?.ok) { setError(body?.error?.message ?? t('error.didNotGoThrough')); return; }
      onChecked({ url, inspection: body.data });
    } catch {
      setError(t('error.didNotGoThrough'));
    } finally {
      setChecking(false);
    }
  }

  function clear() {
    setError(null);
    setUrl('');
    refocus.current = true;
    onCleared();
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

  const locked = disabled || checking || localActive;
  return (
    <section id="drive-import" aria-labelledby={`${id}-heading`} tabIndex={-1} className="card scroll-mt-24 space-y-5 p-5 sm:p-6">
      <h2 id={`${id}-heading`} className="flex items-center gap-2 font-display text-2xl">
        <CloudDownload size={22} aria-hidden /> {t('archive.drive.heading')}
      </h2>

      {/* Always visible: the whole process in three lines. */}
      <ol className="list-decimal space-y-1.5 ps-6 text-ink">
        <li>{t('archive.drive.step1')}</li>
        <li>{t('archive.drive.step2')}</li>
        <li>{t('archive.drive.step3')}</li>
      </ol>

      <details className="rounded-lg border border-rule bg-paper-2 px-4">
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-ink">{t('archive.drive.guideSummary')}</summary>
        <div className="space-y-3 pb-4 text-sm text-ink">
          <h3 className="font-medium">{t('archive.drive.guide.linkTitle')}</h3>
          <p>{t('archive.drive.guide.link')}</p>
          <h3 className="font-medium">{t('archive.drive.guide.foldersTitle')}</h3>
          <p>{t('archive.drive.guide.folders')}</p>
          <p dir="ltr" className="text-start"><code>photo__1.jpg</code> + <code>photo__2.jpg</code> + <code>photo.txt</code></p>
          <h3 className="font-medium">{t('archive.drive.guide.limitsTitle')}</h3>
          <ul className="list-disc space-y-1 ps-6">
            <li>{t('archive.drive.guide.limitSize')}</li>
            <li>{t('archive.drive.guide.limitText')}</li>
            <li>{t('archive.drive.guide.limitCount')}</li>
          </ul>
          <h3 className="font-medium">{t('archive.drive.guide.skippedTitle')}</h3>
          <p>{t('archive.drive.guide.skipped')}</p>
          <h3 className="font-medium">{t('archive.drive.guide.keepTitle')}</h3>
          <p>{t('archive.drive.guide.keep')}</p>
        </div>
      </details>

      {localActive && !inspection && (
        <p role="status" className="rounded-lg border-s-4 border-control bg-paper-2 px-4 py-3 text-sm text-ink">{t('archive.drive.localActive')}</p>
      )}

      {!inspection && (
        <form onSubmit={check} className="space-y-3" noValidate>
          <label htmlFor={`${id}-url`} className="block font-medium">{t('gdrive.linkLabel')}</label>
          <p id={`${id}-url-hint`} className="text-sm text-muted">{t('gdrive.linkHint')}</p>
          <div className="flex flex-wrap gap-3">
            <input id={`${id}-url`} ref={field} type="url" dir="ltr" inputMode="url" autoComplete="off" value={url}
              className={cn(inputClass, 'min-w-0 flex-1 basis-72')} disabled={locked}
              aria-describedby={`${id}-url-hint${error ? ` ${id}-url-error` : ''}`} aria-invalid={error ? true : undefined}
              onChange={(e) => setUrl(e.target.value)} />
            <button type="submit" disabled={locked || !url.trim()} className={cn(buttonClass, 'bg-accent-strong text-paper hover:bg-accent')}>
              {checking && <Loader2 size={16} className="animate-spin" aria-hidden />}
              {t('gdrive.check')}
            </button>
          </div>
          {checking && <p role="status" className="text-sm text-muted">{t('gdrive.checking')}</p>}
          {error && <p id={`${id}-url-error`} role="alert" className="text-sm text-critical">{error}</p>}
        </form>
      )}

      {inspection && (
        <div className="space-y-5">
          <h3 ref={results} tabIndex={-1} className="font-display text-xl">
            {t('gdrive.previewTitle')} <bdi dir="auto">{inspection.folderName}</bdi>
          </h3>
          <p role="status" className="rounded-lg border border-rule bg-paper-2 px-4 py-3 text-ink">
            {t('gdrive.ready', { files: inspection.summary.files, items: inspection.summary.items, size: formatBytes(inspection.summary.bytes) })}
          </p>
          <p dir="ltr" className="break-all text-start text-sm text-muted">{checked!.url}</p>

          {inspection.skipped.length > 0 && (
            <div className="space-y-3">
              <h4 className="font-medium">{t('gdrive.skippedTitle', { count: inspection.skipped.length })}</h4>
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

          {inspection.summary.items === 0 && (
            <p className="rounded-lg border border-rule bg-paper-2 px-4 py-3">{t('gdrive.err.nothing')}</p>
          )}

          <button type="button" onClick={clear} disabled={disabled} className={cn(buttonClass, 'border border-control bg-paper text-ink hover:bg-surface')}>
            <X size={16} aria-hidden />{t('archive.drive.clear')}
          </button>
        </div>
      )}
    </section>
  );
}
