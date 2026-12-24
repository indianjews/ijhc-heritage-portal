'use client';

import Link from 'next/link';
import { requestUploadSignature } from '@/lib/files/request-signature';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, CloudDownload, FileText, FolderUp, HardDrive, Info, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { buttonClass } from '@/components/primitives';
import { Dropzone } from '@/components/dropzone';
import { DriveImportSection, type CheckedFolder } from '@/components/drive-import-section';
import { AttributionPicker, type AttributedUser } from '@/components/attribution-picker';
import { call, withConcurrency, workbenchUrl } from '@/lib/staging/client';
import { MAX_LOCAL_FILES, folderPathOf } from '@/lib/staging/seed';
import type { DraftMetadata } from '@/lib/staging/schema';
import { MAX_SIDECAR_BYTES } from '@/lib/gdrive/walk';
import { useRouter } from 'next/navigation';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import { hashFile } from '@/lib/files/hash';
import { uploadSignedFile } from '@/lib/files/upload';
import { posterFor } from '@/lib/files/poster-on-upload';
import type { ThumbnailClaim } from '@/lib/files/make-thumbnail';
import { measureDuration } from '@/lib/files/measure';
import { validateFile } from '@/lib/files/validate';
import { cardErrors, isVideo, type CardErrorKey, type CardField } from '@/lib/items/bulk-upload';
import { MAX_SIDECAR_CHARS, groupArchiveFiles, mediaType, sidecarText, type ArchiveGroup } from '@/lib/upload/archive-pairing';
import type { DroppedFile } from '@/lib/upload/drop';
import { defaultBatchName, folderOfRelativePath } from '@/lib/upload/batch-schedule';
import { cn } from '@/lib/utils';

/**
 * The archive upload: a folder (or a handful of files) in, archive items out,
 * paired by name (src/lib/upload/archive-pairing.ts).
 *
 * Nothing here calls the model. Images and PDFs are queued for the
 * background reading, which is given the .txt beside them (if any) and the
 * folder they came from as context. The whole upload is one archive batch
 * (0044), created when sending starts and reused on a retry. Items go one
 * request each, so a large folder never meets the platform's time limit and
 * a failure costs one item, not the batch.
 */

interface Picked {
  id: string;
  file: File;
  name: string;
  type: string;
  relativePath?: string;
}

/**
 * Every file of the item is already in the archive (0046):
 *   duplicate  and no text came with it — nothing was sent
 *   identical  with the same text the archive holds — nothing was kept
 *   enriched   with new text — the text went to the experts, the files did not
 */
type ItemStatus = 'waiting' | 'sending' | 'done' | 'error' | 'duplicate' | 'identical' | 'enriched';
const DUPLICATE_STATUS: Record<string, ItemStatus> = { no_text: 'duplicate', identical: 'identical', enrichment: 'enriched' };
interface Outcome { status: ItemStatus; error?: string; link?: string }

/** The address's #fragment, kept current (links elsewhere open the Drive panel with #drive-import). */
function subscribeHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** A grant this close to expiry is not reused on a retry. */
const GRANT_MARGIN_MS = 5 * 60_000;
const inputClass = 'min-h-11 w-full rounded-lg border border-control bg-paper px-3 py-2 text-start';

export function ArchiveUploadFlow({ consentVersion, expert, admin = false }: { consentVersion: string; expert: boolean; admin?: boolean }) {
  const t = useMessages();
  const id = useId();
  const folderInput = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [period, setPeriod] = useState('');
  const [periodUnknown, setPeriodUnknown] = useState(false);
  const [creditRequired, setCreditRequired] = useState<boolean | null>(null);
  const [collectorName, setCollectorName] = useState('');
  const [consented, setConsented] = useState(false);
  // Experts and administrators only (0052): the donor this Collection Upload is for.
  const [attributed, setAttributed] = useState<AttributedUser | null>(null);
  const attributedUserId = expert ? attributed?.id ?? null : null;
  const [showErrors, setShowErrors] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ index: number; total: number } | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [batchName, setBatchName] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const batchId = useRef<string | null>(null);
  // Rendered from state: the name is fixed once the batch exists.
  const [batchStarted, setBatchStarted] = useState(false);
  // `thumbnail`: a poster the browser drew for a video or PDF (0056), or null.
  const uploads = useRef(new Map<string, { path: string; grant: string; expiresAt: number; durationMs: number | null; mimeType: string; thumbnail?: ThumbnailClaim | null }>());
  // Duplicates (15.12.2026): each file's SHA-256, computed once; the names left out.
  const hashes = useRef(new Map<string, string>());
  const [checking, setChecking] = useState(false);
  // Seconds the sign route asked us to wait (its rate limit); 0 when not waiting.
  const [signWait, setSignWait] = useState(0);
  const [duplicateFiles, setDuplicateFiles] = useState<string[]>([]);
  // Administrators only, off by default: keep files the archive already holds (test mode).
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  // A checked Google Drive folder (experts and administrators only). While one
  // is checked, submitting starts its background import; local files and a
  // Drive folder are never sent together. The batch answers are shared.
  const [drive, setDrive] = useState<CheckedFolder | null>(null);
  // Which way in the "Add files" window shows (experts only see the switch). /archive-upload#drive-import opens on Drive.
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => '');
  const [chosenMode, setMode] = useState<'device' | 'drive' | null>(null);
  const mode = chosenMode ?? (expert && hash === '#drive-import' ? 'drive' : 'device');
  const driveActive = expert && drive !== null;
  const router = useRouter();

  // A folder picker is a non-standard attribute React does not know; set it on the element.
  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '');
    folderInput.current?.setAttribute('directory', '');
  }, []);

  const grouping = useMemo(() => groupArchiveFiles(picked), [picked]);
  const suggestedName = useMemo(() => defaultBatchName(picked.map((p) => p.relativePath)), [picked]);
  const errors = cardErrors({ fileCount: 1, youtubeUrl: '', period, periodUnknown, creditRequired, collectorName });
  const shown = (field: CardField): string | undefined => (showErrors && errors[field] ? t(errors[field] as CardErrorKey) : undefined);
  const finished = (status: ItemStatus | undefined) => status === 'done' || status === 'duplicate' || status === 'identical' || status === 'enriched';
  const pendingItems = grouping.items.filter((item) => !finished(outcomes[item.key]?.status));
  const failed = grouping.items.filter((item) => outcomes[item.key]?.status === 'error').length;
  const done = grouping.items.filter((item) => outcomes[item.key]?.status === 'done').length;
  const unsent = pendingItems.length > 0;

  useEffect(() => {
    if (!unsent && !running) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsent, running]);

  /** From a picker: a folder pick carries each file's path in webkitRelativePath. */
  function pickedFrom(list: FileList | null): DroppedFile[] {
    return Array.from(list ?? []).map((file) => ({
      file, relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || undefined,
    }));
  }

  /** The one way in, for the buttons and for a drop alike. */
  function add(dropped: DroppedFile[]) {
    const files = dropped.map(({ file, relativePath }) => ({
      id: crypto.randomUUID(), file, name: file.name, type: file.type, relativePath,
    }));
    if (files.length) setPicked((previous) => [...previous, ...files]);
  }

  async function hashOf(entry: Picked): Promise<string> {
    const known = hashes.current.get(entry.id);
    if (known) return known;
    const hash = await hashFile(entry.file);
    hashes.current.set(entry.id, hash);
    return hash;
  }

  /**
   * Which of these files the archive already holds, by checksum. Only a
   * saving: the item route checks the stored bytes again whatever this says,
   * so a failed check simply lets the files through to that one.
   */
  async function knownChecksums(entries: Picked[]): Promise<Set<string>> {
    const checksums = [...new Set(await Promise.all(entries.map(hashOf)))];
    const found = new Set<string>();
    for (let at = 0; at < checksums.length; at += 500) {
      const response = await fetch('/api/items/archive-upload/duplicates', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checksums: checksums.slice(at, at + 500) }),
      }).catch(() => null);
      const result = await response?.json().catch(() => null);
      for (const checksum of (result?.ok ? result.data.duplicates : []) as string[]) found.add(checksum);
    }
    return found;
  }

  async function uploadFile(entry: Picked) {
    const known = uploads.current.get(entry.id);
    if (known && known.expiresAt - Date.now() > GRANT_MARGIN_MS) return known;
    const mimeType = mediaType(entry);
    const rejection = validateFile({ mimeType, byteSize: entry.file.size });
    if (rejection) throw new Error(t(rejection.key, rejection.vars));
    // The browser may give no type for .tif or .mov; the name's is used instead.
    const signed = await requestUploadSignature(
      { fileName: entry.file.name, mimeType, byteSize: entry.file.size, checksum: await hashOf(entry) },
      { onWait: setSignWait },
    );
    if (!signed?.ok) throw new Error(signed?.error?.message ?? t('bulk.err.upload'));
    const { error } = await uploadSignedFile(signed.data.path, signed.data.token, entry.file);
    if (error) throw new Error(t('bulk.err.upload'));
    const uploaded = { path: signed.data.path, grant: signed.data.grant, expiresAt: signed.data.expiresAt, durationMs: await measureDuration(entry.file), mimeType,
      thumbnail: await posterFor(entry.file, mimeType) };
    uploads.current.set(entry.id, uploaded);
    return uploaded;
  }

  async function sendOne(item: ArchiveGroup<Picked>): Promise<Outcome> {
    let description: string | undefined;
    if (item.text) {
      description = sidecarText(await item.text.file.text());
      if (description.length > MAX_SIDECAR_CHARS) return { status: 'error', error: t('archive.err.textTooLong') };
    }
    const files = [];
    for (const entry of item.media) {
      const uploaded = await uploadFile(entry);
      files.push({ path: uploaded.path, grant: uploaded.grant, expiresAt: uploaded.expiresAt, fileName: entry.name,
        mimeType: uploaded.mimeType, byteSize: entry.file.size, durationMs: uploaded.durationMs,
        ...(uploaded.thumbnail ? { thumbnail: uploaded.thumbnail } : {}) });
    }
    const response = await fetch('/api/items/archive-upload', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: item.displayName, description, hasText: Boolean(description), batchId: batchId.current,
        folderPath: folderOfRelativePath(item.media[0]?.relativePath) ?? undefined,
        period: periodUnknown ? undefined : period.trim(), periodUnknown, creditRequired,
        collectorName: creditRequired ? collectorName.trim() : undefined, consentVersion, files,
        ...(admin && allowDuplicates ? { allowDuplicates: true } : {}),
      }),
    });
    const result = await response.json().catch(() => null);
    // Every file was already here after all (the route checks the stored bytes): the stages ran on the text.
    if (result?.ok && result.data.duplicate) {
      setDuplicateFiles((previous) => [...previous, ...item.media.map((m) => m.relativePath || m.name)]);
      return { status: DUPLICATE_STATUS[result.data.duplicate] ?? 'duplicate' };
    }
    if (result?.error?.code === 'duplicate') {
      setDuplicateFiles((previous) => [...previous, ...item.media.map((m) => m.relativePath || m.name)]);
      return { status: 'duplicate' };
    }
    const skipped = (result?.ok ? result.data.skippedDuplicates ?? [] : []) as string[];
    if (skipped.length) setDuplicateFiles((previous) => [...previous, ...skipped]);
    if (!result?.ok) {
      const message = result?.error?.message as string | undefined;
      return { status: 'error', error: message && (message.startsWith('bulk.') || message.startsWith('archive.')) ? t(message as MessageKey) : message ?? t('bulk.err.failed') };
    }
    return { status: 'done', link: expert ? `/review/${result.data.id}` : `/receipt/${result.data.id}?t=${encodeURIComponent(result.data.receipt)}` };
  }

  /** The text of an item whose files are all in the archive already; falls back to a full send if they are not. */
  async function sendTextOnly(item: ArchiveGroup<Picked>): Promise<Outcome> {
    const description = item.text ? sidecarText(await item.text.file.text()) : '';
    if (description.length > MAX_SIDECAR_CHARS) return { status: 'error', error: t('archive.err.textTooLong') };
    const response = await fetch('/api/items/archive-upload/enrichment', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batchId: batchId.current, description, checksums: await Promise.all(item.media.map(hashOf)) }),
    });
    const result = await response.json().catch(() => null);
    if (result?.error?.code === 'not_duplicate') return sendOne(item);
    if (!result?.ok) return { status: 'error', error: result?.error?.message ?? t('bulk.err.failed') };
    return { status: DUPLICATE_STATUS[result.data.duplicate] ?? 'duplicate' };
  }

  // Advanced Upload (staging drafts, 0051): experts and administrators only.
  const [staging, setStaging] = useState<{ phase: 'creating' | 'uploading' | 'confirming'; done: number; total: number } | null>(null);
  const [stagingError, setStagingError] = useState<string | null>(null);
  const tooManyForStaging = picked.length > MAX_LOCAL_FILES;

  /** The batch answers entered so far, as a draft keeps them (they may be unfinished). */
  function draftMetadata(): DraftMetadata {
    return {
      ...(periodUnknown ? { periodUnknown: true } : period.trim() ? { period: period.trim(), periodUnknown: false } : {}),
      ...(creditRequired !== null ? { creditRequired } : {}),
      ...(creditRequired && collectorName.trim() ? { collectorName: collectorName.trim() } : {}),
      ...(consented ? { consentVersion } : {}),
    };
  }

  /** A checked Drive folder → a shared draft; its files are copied into staging in the background. */
  async function organizeDrive() {
    if (!drive || staging) return;
    setStagingError(null);
    setStaging({ phase: 'creating', done: 0, total: 0 });
    try {
      const answer = await call<{ draftId: string }>('/api/staging/drafts', {
        method: 'POST', body: JSON.stringify({ source: 'google_drive', url: drive.url, metadata: draftMetadata(), ...(attributedUserId ? { attributedUserId } : {}) }),
      });
      if (!answer.ok) { setStagingError(answer.message || t('error.didNotGoThrough')); setStaging(null); return; }
      router.push(workbenchUrl(answer.data.draftId));
    } catch {
      setStagingError(t('error.didNotGoThrough'));
      setStaging(null);
    }
  }

  /**
   * Files from this computer → a shared draft: the files go straight to
   * Storage by the signed URLs the draft answers (a few at a time, so the page
   * stays responsive), each is confirmed, and the workbench opens.
   */
  async function organizeLocal() {
    if (staging || !picked.length) return;
    if (tooManyForStaging) { setStagingError(t('staging.err.tooMany', { max: MAX_LOCAL_FILES })); return; }
    setStagingError(null);
    setStaging({ phase: 'creating', done: 0, total: 0 });
    try {
      const files = await Promise.all(picked.map(async (entry) => {
        const text = /\.txt$/i.test(entry.name) && entry.file.size <= MAX_SIDECAR_BYTES ? await entry.file.text() : undefined;
        return { name: entry.name, relativePath: entry.relativePath, type: mediaType(entry), size: entry.file.size, ...(text !== undefined ? { text } : {}) };
      }));
      const answer = await call<{ draftId: string; uploads: { fileId: string; path: string; token: string; fileName: string; folderPath: string }[] }>('/api/staging/drafts', {
        method: 'POST', body: JSON.stringify({ source: 'browser', title: (batchName.trim() || suggestedName).slice(0, 200), metadata: draftMetadata(), ...(attributedUserId ? { attributedUserId } : {}), files }),
      });
      if (!answer.ok) { setStagingError(answer.message || t('error.didNotGoThrough')); setStaging(null); return; }
      const byPlace = new Map(picked.map((entry) => [`${folderPathOf(entry.relativePath)}\n${entry.name}`, entry]));
      const { draftId, uploads } = answer.data;
      let done = 0;
      setStaging({ phase: 'uploading', done, total: uploads.length });
      await withConcurrency(uploads, 4, async (upload) => {
        const entry = byPlace.get(`${upload.folderPath}\n${upload.fileName}`);
        // A file that does not upload is confirmed as missing and listed in the draft's report.
        if (entry) await uploadSignedFile(upload.path, upload.token, entry.file).catch(() => null);
        done += 1;
        setStaging({ phase: 'uploading', done, total: uploads.length });
      });
      setStaging({ phase: 'confirming', done, total: uploads.length });
      if (uploads.length) {
        await call(`/api/staging/drafts/${draftId}/files/confirm`, { method: 'POST', body: JSON.stringify({ fileIds: uploads.map((u) => u.fileId) }) });
      }
      router.push(workbenchUrl(draftId));
    } catch {
      setStagingError(t('error.didNotGoThrough'));
      setStaging(null);
    }
  }

  /** A checked Drive folder: queue its import with the shared batch answers, then follow it on the status page. */
  async function startDrive() {
    setShowErrors(true);
    if (!drive || Object.keys(errors).length || !consented || !drive.inspection.summary.items) return;
    setRunning(true);
    setSendError(null);
    try {
      const response = await fetch('/api/import/gdrive/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: drive.url, period: periodUnknown ? undefined : period.trim(), periodUnknown, creditRequired,
          collectorName: creditRequired ? collectorName.trim() : undefined, consentVersion,
          ...(attributedUserId ? { attributedUserId } : {}),
        }),
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok) { setSendError(result?.error?.message ?? t('error.didNotGoThrough')); return; }
      router.push(`/review/upload-status?driveStarted=${result.data.items}`);
    } catch {
      setSendError(t('error.didNotGoThrough'));
    } finally {
      setRunning(false);
    }
  }

  async function submit() {
    if (running) return;
    if (driveActive) return startDrive();
    setShowErrors(true);
    if (Object.keys(errors).length || !consented || !pendingItems.length) return;
    setRunning(true);
    setSendError(null);
    const queue = pendingItems;
    try {
      // One batch per upload, kept across retries so a retried item joins the same one.
      if (!batchId.current) {
        const response = await fetch('/api/archive-batches', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: batchName.trim() || suggestedName, ...(attributedUserId ? { attributedUserId } : {}) }),
        });
        const result = await response.json().catch(() => null);
        if (!result?.ok) {
          setSendError(result?.error?.message ?? t('archive.err.batch'));
          return;
        }
        batchId.current = result.data.id as string;
        setBatchStarted(true);
      }

      // Files the archive already holds are not uploaded at all — unless an
      // administrator ticked the test-mode box.
      let known = new Set<string>();
      if (!(admin && allowDuplicates)) {
        setChecking(true);
        try { known = await knownChecksums(queue.flatMap((item) => item.media)); }
        catch { /* the item route checks again */ }
        finally { setChecking(false); }
      }

      for (let index = 0; index < queue.length; index++) {
        const item = queue[index];
        setProgress({ index: index + 1, total: queue.length });
        const fresh = item.media.filter((entry) => !known.has(hashes.current.get(entry.id) ?? ''));
        if (fresh.length < item.media.length) {
          const left = item.media.filter((entry) => !fresh.includes(entry)).map((entry) => entry.relativePath || entry.name);
          setDuplicateFiles((previous) => [...previous, ...left]);
        }
        if (!fresh.length && !item.text) {
          setOutcomes((previous) => ({ ...previous, [item.key]: { status: 'duplicate' } }));
          continue;
        }
        if (!fresh.length) {
          // Known files with a .txt: send the text only (0046); the files stay where they are.
          setOutcomes((previous) => ({ ...previous, [item.key]: { status: 'sending' } }));
          let outcome: Outcome;
          try { outcome = await sendTextOnly(item); }
          catch (error) { outcome = { status: 'error', error: error instanceof Error ? error.message : t('bulk.err.failed') }; }
          setOutcomes((previous) => ({ ...previous, [item.key]: outcome }));
          continue;
        }
        setOutcomes((previous) => ({ ...previous, [item.key]: { status: 'sending' } }));
        let outcome: Outcome;
        try { outcome = await sendOne({ ...item, media: fresh }); }
        catch (error) { outcome = { status: 'error', error: error instanceof Error ? error.message : t('bulk.err.failed') }; }
        setOutcomes((previous) => ({ ...previous, [item.key]: outcome }));
      }
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  const orphanId = `${id}-orphans`;
  return (
    <div className="space-y-8">
      {/* ── 1. one window for the files: this device, or (experts and administrators —
             the import routes refuse a pending account) a Google Drive folder ── */}
      <section aria-labelledby={`${id}-files`} className="card space-y-4 p-5 sm:p-6" data-upload-window>
        <h2 id={`${id}-files`} className="font-display text-2xl">{t('archive.addFiles')}</h2>
        {expert && (
          // Two pressed buttons, not tabs: no arrow-key pattern is claimed. Both panels stay mounted (hidden), so nothing typed is lost.
          <div role="group" aria-label={t('archive.mode.label')} className="flex flex-wrap gap-2" data-upload-modes>
            {(['device', 'drive'] as const).map((value) => (
              <button key={value} type="button" aria-pressed={mode === value} aria-controls={`${id}-${value}-panel`} onClick={() => setMode(value)}
                className={cn('inline-flex min-h-11 items-center gap-2 rounded-full border px-4 font-medium',
                  mode === value ? 'border-accent-strong bg-accent-wash text-ink' : 'border-control bg-paper text-ink hover:bg-surface')}>
                {value === 'device' ? <HardDrive size={16} aria-hidden /> : <CloudDownload size={16} aria-hidden />}
                {t(value === 'device' ? 'archive.mode.device' : 'archive.mode.drive')}
              </button>
            ))}
          </div>
        )}
        {expert && (
          <div id={`${id}-drive-panel`} hidden={mode !== 'drive'}>
            <DriveImportSection checked={drive} onChecked={setDrive} onCleared={() => setDrive(null)}
              localActive={picked.length > 0} disabled={running} />
          </div>
        )}
        <div id={`${id}-device-panel`} hidden={mode !== 'device'} className="space-y-4">
        {driveActive && (
          <p role="status" className="rounded-lg border-s-4 border-control bg-paper-2 px-4 py-3 text-sm text-ink">{t('archive.local.driveActive')}</p>
        )}
        <Dropzone prompt={t('archive.dropPrompt')} onFiles={add} folders disabled={running || driveActive}>
          <label className={buttonClass('primary', cn('cursor-pointer', driveActive && 'pointer-events-none opacity-50'))}>
            <FolderUp size={18} aria-hidden /> {t('archive.chooseFolder')}
            <input ref={folderInput} type="file" multiple className="sr-only" disabled={running || driveActive}
              onChange={(e) => { add(pickedFrom(e.target.files)); e.target.value = ''; }} />
          </label>
          <label className={buttonClass('quiet', cn('cursor-pointer', driveActive && 'pointer-events-none opacity-50'))}>
            <Plus size={18} aria-hidden /> {t('archive.chooseFiles')}
            <input type="file" multiple className="sr-only" disabled={running || driveActive}
              onChange={(e) => { add(pickedFrom(e.target.files)); e.target.value = ''; }} />
          </label>
          {picked.length > 0 && !running && (
            <button type="button" className={buttonClass('quiet')} onClick={() => { setPicked([]); setOutcomes({}); uploads.current.clear(); hashes.current.clear(); setDuplicateFiles([]); batchId.current = null; setBatchStarted(false); setSendError(null); }}>
              <Trash2 size={18} aria-hidden /> {t('archive.clear')}
            </button>
          )}
        </Dropzone>

        {grouping.items.length > 0 && (
          <div>
            <p role="status" className="font-medium">{t('archive.summary', { items: grouping.items.length, files: picked.length })}</p>
            <ul className="mt-3 space-y-3">
              {grouping.items.map((item) => {
                const outcome = outcomes[item.key];
                return (
                  <li key={item.key} className={cn('card min-w-0 p-4', outcome?.status === 'error' && 'border-critical')}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h3 className="me-auto min-w-0 break-words font-medium" dir="auto">{item.displayName}</h3>
                      {item.media.every((f) => isVideo(mediaType(f))) ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-paper-2 px-3 py-1 text-sm text-muted">
                          {t('archive.noTextVideo')}
                        </span>
                      ) : item.hasText ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-sage-wash px-3 py-1 text-sm text-sage">
                          <FileText size={14} aria-hidden /> {t('archive.hasText')}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-wash px-3 py-1 text-sm text-primary-strong">
                          <Sparkles size={14} aria-hidden /> {t('archive.noText')}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-muted">{t('archive.mediaCount', { count: item.media.length })}</p>
                    <ol className="mt-1 list-decimal ps-6 text-sm">
                      {item.media.map((file) => <li key={file.id} dir="auto" className="break-all">{file.relativePath || file.name}</li>)}
                    </ol>
                    {item.text && <p className="mt-1 text-sm text-muted" dir="auto">{t('archive.textFile', { name: item.text.name })}</p>}
                    {outcome?.status === 'sending' && <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted"><Loader2 size={14} className="animate-spin" aria-hidden />{t('bulk.sending')}</p>}
                    {outcome?.status === 'done' && (
                      <p className="mt-2 inline-flex flex-wrap items-center gap-1.5 text-sm text-positive">
                        <CheckCircle2 size={14} aria-hidden />{t('bulk.saved')}
                        {outcome.link && <Link href={outcome.link} className="ms-2 underline underline-offset-2">{t(expert ? 'bulk.openRecord' : 'archive.openReceipt')}</Link>}
                      </p>
                    )}
                    {outcome?.status === 'error' && <p role="alert" className="mt-2 text-sm text-critical">{outcome.error}</p>}
                    {outcome?.status === 'duplicate' && <p className="mt-2 text-sm text-muted">{t('archive.itemDuplicate')}</p>}
                    {outcome?.status === 'identical' && <p className="mt-2 text-sm text-muted">{t('archive.itemIdentical')}</p>}
                    {outcome?.status === 'enriched' && <p className="mt-2 text-sm text-sage">{t('archive.itemEnriched')}</p>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {grouping.skipped.length > 0 && (
          <div className="rounded-lg border border-rule bg-paper-2 p-3 text-sm">
            <p className="font-medium">{t('archive.skipped', { count: grouping.skipped.length })}</p>
            <ul className="mt-1 list-disc ps-6">{grouping.skipped.map((file) => <li key={file.id} dir="auto" className="break-all">{file.relativePath || file.name}</li>)}</ul>
          </div>
        )}
        </div>
      </section>

      {/* ── 2. for the whole batch ───────────────────────────────────── */}
      <section aria-labelledby={`${id}-batch`} className="space-y-5">
        <h2 id={`${id}-batch`} className="font-display text-2xl">{t('archive.batch')}</h2>
        {driveActive ? (
          // A Drive import's batch is named after its folder (the start route).
          <p className="text-sm text-ink">{t('archive.drive.batchName')} <bdi dir="auto" className="font-medium">{drive!.inspection.folderName}</bdi></p>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor={`${id}-batch-name`} className="block font-medium">{t('archive.batchName')}</label>
            <p id={`${id}-batch-name-hint`} className="text-sm text-muted">
              {t('archive.batchNameHint')} <bdi dir="auto" className="font-medium text-ink">{suggestedName}</bdi>
            </p>
            <input id={`${id}-batch-name`} type="text" dir="auto" maxLength={200} value={batchName}
              className={cn(inputClass, 'max-w-xl')} disabled={running || batchStarted}
              aria-describedby={`${id}-batch-name-hint`} onChange={(e) => setBatchName(e.target.value)} />
          </div>
        )}
        <fieldset className="space-y-2" disabled={running}>
          <legend className="font-medium">
            {t('bulk.dating')} <span className="text-critical">*</span>
            <span id={`${id}-period-hint`} className="ms-2 text-sm font-normal text-muted">{t('bulk.datingHint')}</span>
          </legend>
          {/* The year and "Date unknown" on one row; they wrap only on a very narrow screen. */}
          <div className="flex flex-row flex-wrap items-center gap-x-4 gap-y-2" data-dating-row>
          <label htmlFor={`${id}-period`} className="sr-only">{t('bulk.dating')}</label>
          <input id={`${id}-period`} type="text" dir="ltr" inputMode="numeric" placeholder="1952 / 1940-1950"
            className={cn(inputClass, 'w-40 sm:w-56', shown('period') && 'border-critical')} value={period}
            disabled={running || periodUnknown} aria-invalid={Boolean(shown('period'))}
            aria-describedby={shown('period') ? `${id}-period-hint ${id}-period-error` : `${id}-period-hint`}
            onChange={(e) => setPeriod(e.target.value)} />
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent-strong)]" checked={periodUnknown}
              onChange={(e) => { setPeriodUnknown(e.target.checked); if (e.target.checked) setPeriod(''); }} />
            {t('bulk.dateUnknown')}
          </label>
          </div>
          {shown('period') && <p id={`${id}-period-error`} role="alert" className="text-sm text-critical">{shown('period')}</p>}
        </fieldset>

        <fieldset className="space-y-2" disabled={running}>
          <legend id={`${id}-credit-legend`} className="font-medium">{t('bulk.credit')} <span className="text-critical">*</span></legend>
          <div role="radiogroup" aria-labelledby={`${id}-credit-legend`} aria-required="true"
            aria-invalid={Boolean(shown('credit')) || undefined}
            aria-describedby={shown('credit') ? `${id}-credit-error` : undefined} className="flex flex-wrap gap-3">
            {([true, false] as const).map((value) => (
              <label key={String(value)} className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4',
                creditRequired === value ? 'border-accent-strong bg-accent-wash' : 'border-control bg-paper')}>
                <input type="radio" name={`${id}-credit`} className="h-5 w-5 accent-[var(--color-accent-strong)]"
                  checked={creditRequired === value} onChange={() => { setCreditRequired(value); if (!value) setCollectorName(''); }} />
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

        {/* Whose account the items join (experts and administrators) beside the consent: two compact boxes on one row from tablet width up. */}
        <div className={cn('grid gap-4', expert && 'md:grid-cols-2')} data-attribution-consent>
          {expert && (
            <div className="rounded-lg border border-rule bg-paper-2 p-3" data-attribution-box>
              <AttributionPicker value={attributed} onChange={setAttributed} disabled={running} compact />
            </div>
          )}
          <div className="rounded-lg border border-rule bg-paper-2 p-3" data-consent-box>
            <label className="flex min-h-11 cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent-strong)]" checked={consented} disabled={running}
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
        </div>

        {/* Administrators only: the route ignores the flag from anyone else. Not for Drive imports. */}
        {admin && !driveActive && (
          <div className="rounded-lg border border-rule bg-paper-2 p-3">
            <label className="flex min-h-11 cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent-strong)]" checked={allowDuplicates}
                disabled={running} aria-describedby={`${id}-duplicates-hint`} onChange={(e) => setAllowDuplicates(e.target.checked)} />
              <span className="text-start font-medium">{t('archive.allowDuplicates')}</span>
            </label>
            <p id={`${id}-duplicates-hint`} className="ms-8 text-sm text-muted">{t('archive.allowDuplicatesHint')}</p>
          </div>
        )}
      </section>

      {/* ── 3. send ──────────────────────────────────────────────────── */}
      <section aria-labelledby={`${id}-send`} className="card space-y-4 p-5">
        <h2 id={`${id}-send`} className="font-display text-xl">{t('bulk.submitHeading')}</h2>
        {progress && (
          <div role="status" aria-live="polite" className="space-y-2">
            <p className="font-medium">{t('bulk.progress', { index: progress.index, total: progress.total })}</p>
            <div className="h-3 w-full overflow-hidden rounded-full bg-paper-2" aria-hidden>
              <div className="h-full rounded-full bg-accent-strong transition-[width]" style={{ width: `${(progress.index / progress.total) * 100}%` }} />
            </div>
          </div>
        )}
        {checking && <p role="status" className="text-sm">{t('archive.checkingDuplicates')}</p>}
        {signWait > 0 && <p role="status" className="text-sm text-muted">{t('upload.signWait', { seconds: signWait })}</p>}
        {duplicateFiles.length > 0 && (
          <div role="status" className="rounded-lg border border-rule bg-paper-2 p-3 text-sm">
            <p className="font-medium">{t('archive.duplicatesSkipped', { count: duplicateFiles.length })}</p>
            <ul className="mt-1 list-disc ps-6">{duplicateFiles.map((name, index) => <li key={`${name}-${index}`} dir="auto" className="break-all">{name}</li>)}</ul>
          </div>
        )}
        {!running && done > 0 && (
          <p role="status" className="text-sm">
            {t('bulk.summary', { done, total: grouping.items.length })}
            {failed > 0 && <> {t('bulk.summaryFailed', { count: failed })}</>}
          </p>
        )}
        {sendError && <p role="alert" className="text-sm text-critical">{sendError}</p>}
        <div className="flex flex-wrap items-start gap-4">
          {driveActive ? (
            <button type="button" onClick={submit} disabled={running || !drive!.inspection.summary.items}
              aria-describedby={`${id}-drive-note`} className={buttonClass('primary')}>
              {running && <Loader2 size={18} className="animate-spin" aria-hidden />}
              {t('gdrive.start', { count: drive!.inspection.summary.items })}
            </button>
          ) : (
            <button type="button" onClick={submit} disabled={running || !pendingItems.length}
              aria-describedby={grouping.orphanTextFiles.length ? orphanId : undefined} className={buttonClass('primary')}>
              {running && <Loader2 size={18} className="animate-spin" aria-hidden />}
              {failed > 0 && !running ? t('bulk.retryFailed', { count: pendingItems.length }) : t('archive.upload', { count: pendingItems.length })}
            </button>
          )}
          {/* Advanced Upload: organise in the workbench before publishing. Experts: any draft; a permitted uploader: their own (0058). */}
          {(driveActive || picked.length > 0) && (
            <button type="button" onClick={driveActive ? organizeDrive : organizeLocal}
              disabled={running || staging !== null || (driveActive ? !drive!.inspection.summary.items : !grouping.items.length || tooManyForStaging)}
              aria-describedby={`${id}-organize-note`} className={buttonClass('quiet')}>
              {staging && <Loader2 size={18} className="animate-spin" aria-hidden />}
              {t('staging.organize')}
            </button>
          )}
          {/* Beside the button on purpose: the moment someone is about to send is the moment to say what will be left out. */}
          {grouping.orphanTextFiles.length > 0 && (
            <div id={orphanId} role="alert" className="min-w-0 flex-1 rounded-lg border-s-4 border-critical bg-critical/8 px-3 py-2 text-sm text-critical">
              <p className="flex items-center gap-1.5 font-medium"><AlertTriangle size={16} aria-hidden /> {t('archive.orphans', { count: grouping.orphanTextFiles.length })}</p>
              <ul className="mt-1 list-disc ps-6">{grouping.orphanTextFiles.map((file) => <li key={file.id} dir="auto" className="break-all">{file.relativePath || file.name}</li>)}</ul>
            </div>
          )}
        </div>
        {driveActive && running && <p role="status" className="text-sm text-muted">{t('gdrive.starting')}</p>}
        {(driveActive || picked.length > 0) && (
          <div className="space-y-2">
            <p id={`${id}-organize-note`} className="text-sm text-muted">{t('staging.organizeNote', { max: MAX_LOCAL_FILES })}</p>
            {!driveActive && tooManyForStaging && <p role="alert" className="text-sm text-critical">{t('staging.err.tooMany', { max: MAX_LOCAL_FILES })}</p>}
            {staging && (
              <div role="status" aria-live="polite" className="space-y-2">
                <p className="font-medium">{staging.phase === 'uploading'
                  ? t('staging.uploading', { done: staging.done, total: staging.total })
                  : t(staging.phase === 'creating' ? 'staging.creating' : 'staging.confirming')}</p>
                {staging.phase === 'uploading' && staging.total > 0 && (
                  <div className="h-3 w-full overflow-hidden rounded-full bg-paper-2" aria-hidden>
                    <div className="h-full rounded-full bg-accent-strong transition-[width]" style={{ width: `${(staging.done / staging.total) * 100}%` }} />
                  </div>
                )}
              </div>
            )}
            {stagingError && <p role="alert" className="text-sm text-critical">{stagingError}</p>}
          </div>
        )}
        {driveActive ? (
          <p id={`${id}-drive-note`} className="text-sm text-ink">{t('archive.drive.submitNote')}</p>
        ) : (
        <p className="text-sm text-muted">
          {t(expert ? 'archive.afterExpert' : 'archive.afterWindow')}
          {expert && <>{' '}<Link href="/review/upload-status" className="underline underline-offset-2">{t('nav.uploadStatus')}</Link></>}
        </p>
        )}
      </section>

      {/* ── 4. how files become items: closed until asked for ───────── */}
      <details className="group rounded-lg border border-rule bg-paper-2 px-4" data-grouping-help>
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 py-2.5 font-medium text-ink">
          <Info size={18} aria-hidden />{t('archive.grouping.summary')}
        </summary>
        <div className="space-y-3 pb-4 text-ink">
          <p>{t('archive.grouping.pages')}</p>
          <p dir="ltr" className="text-start text-sm"><code>wedding_1954__1.jpg</code> + <code>wedding_1954__2.jpg</code> + <code>wedding_1954.txt</code> → 1</p>
          <p>{t('archive.grouping.text')}</p>
          <p>{t('archive.grouping.single')}</p>
          {expert && <p>{t('archive.grouping.drive')}</p>}
          <p>{t('archive.grouping.review')}</p>
        </div>
      </details>
    </div>
  );
}
