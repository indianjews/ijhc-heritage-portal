'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, CheckCircle2, ClipboardList, Download, Loader2, RefreshCw, Save, Send, Trash2 } from 'lucide-react';
import { buttonClass } from '@/components/primitives';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import {
  call, coalesce, draftUrl, publishRequest, saveDraftRequest, type ApiAnswer, type ConflictInfo, type DraftPayload, type DraftStatus, DRAFTS_PAGE, MY_DRAFTS } from '@/lib/staging/client';
import { metadataErrors, type DraftMetadata } from '@/lib/staging/schema';
import { StagingError, applyOperation, type DraftTree, type TreeOperation } from '@/lib/staging/tree';
import { isCopying, publishSummary, type Selection } from '@/lib/staging/view';
import { cn } from '@/lib/utils';
import { BatchDetailsDialog, ConfirmDialog } from './dialogs';
import type { AttributedUser } from '@/components/attribution-picker';
import { DetailsPane } from './details-pane';
import { SourceBadge, StatusBadge, formatWhen } from './drafts-list';
import { Modal } from './modal';
import { PreviewPane } from './preview-pane';
import { TreePane } from './tree-pane';

/**
 * The Advanced Upload workbench (0051, PR 2 of 2): one shared draft, in three
 * panes — the virtual tree, a preview from Storage, and the selected node's
 * note/category/tags with what it will publish with. Edits are applied here
 * with the same pure engine the server uses, kept as a list of operations, and
 * saved together with the version they started from; if a colleague saved in
 * between, the server answers 409 and this says who and when, and offers to
 * reload — nothing is overwritten silently. Publishing is a loop of resumable
 * steps until nothing remains.
 */

const POLL_MS = 15_000;
const URL_MARGIN_MS = 30_000;

type Pane = 'tree' | 'preview' | 'details';
type PublishState =
  | { phase: 'running'; done: number; failed: number; remaining: number }
  | { phase: 'done'; batchId: string | null; done: number }
  | { phase: 'failed'; done: number; failed: number; failedItems: string[] }
  | null;

/**
 * `staff` (experts, administrators) may set whose account the items join and
 * follow them into /review; a permitted uploader works on their own draft
 * (0058) and comes back to My Space.
 */
/** Each pane: its own scrolling box on wide screens (sticky, viewport-high). */
const PANE = 'min-w-0 rounded-2xl border border-rule bg-paper p-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto lg:overscroll-contain';

export function StagingWorkbench({ draftId, consentVersion, staff = true }: { draftId: string; consentVersion: string; staff?: boolean }) {
  const home = staff ? DRAFTS_PAGE : MY_DRAFTS;
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const [payload, setPayload] = useState<DraftPayload | null>(null);
  const [loadProblem, setLoadProblem] = useState<'migration' | 'missing' | 'error' | null>(null);
  const [tree, setTree] = useState<DraftTree>({ folders: [], items: [], files: [] });
  const [title, setTitle] = useState('');
  const [metadata, setMetadata] = useState<DraftMetadata>({});
  const [operations, setOperations] = useState<TreeOperation[]>([]);
  const [titleDirty, setTitleDirty] = useState(false);
  const [metaDirty, setMetaDirty] = useState(false);
  // Who the published items will belong to (0052); saved with the next save.
  const [attribution, setAttribution] = useState<AttributedUser | null>(null);
  const [attrDirty, setAttrDirty] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [conflict, setConflict] = useState<ConflictInfo | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [pane, setPane] = useState<Pane>('tree');
  const [dialog, setDialog] = useState<'batch' | 'delete' | 'publish' | null>(null);
  const [publish, setPublish] = useState<PublishState>(null);
  const [deleting, setDeleting] = useState(false);
  const urls = useRef(new Map<string, { url: string; expires: number }>());

  const dirty = operations.length > 0 || titleDirty || metaDirty || attrDirty;
  const status: DraftStatus = payload?.draft.status ?? 'draft';
  const editable = status === 'draft' && !conflict && publish?.phase !== 'running';
  const copying = tree.files.filter(isCopying).length;
  const failedCopies = tree.files.filter((f) => f.copyStatus === 'failed').length;
  const summary = useMemo(() => publishSummary(tree), [tree]);
  const missing = metadataErrors(metadata);

  /** Everything from the server, replacing local edits (after a save, or on "Reload latest"). */
  const apply = useCallback((answer: ApiAnswer<DraftPayload>, keepSelection: boolean) => {
    if (!answer.ok) {
      setLoadProblem(answer.status === 503 ? 'migration' : answer.status === 404 ? 'missing' : 'error');
      return null;
    }
    const data = answer.data;
    setPayload(data);
    setTree({ folders: data.folders, items: data.items, files: data.files });
    setTitle(data.draft.title);
    setMetadata(data.draft.metadata ?? {});
    setAttribution(data.attribution ?? null);
    setAttrDirty(false);
    setOperations([]);
    setTitleDirty(false);
    setMetaDirty(false);
    setConflict(null);
    setExpanded((open) => (open.size ? open : new Set(data.folders.filter((f) => f.parentId === null).map((f) => f.id))));
    setSelection((current) => {
      if (!keepSelection || !current) return current;
      const still = current.kind === 'folder' ? data.folders.some((f) => f.id === current.id) : data.items.some((i) => i.id === current.id);
      return still ? current : null;
    });
    setChecked(new Set());
    return data;
  }, []);

  const load = useCallback(
    async (keepSelection = true) => apply(await call<DraftPayload>(draftUrl(draftId)), keepSelection),
    [apply, draftId],
  );

  useEffect(() => {
    let live = true;
    call<DraftPayload>(draftUrl(draftId))
      .then((answer) => { if (live) apply(answer, false); })
      .catch(() => { if (live) setLoadProblem('error'); });
    return () => { live = false; };
  }, [apply, draftId]);

  /** Copy progress only: the background copy never changes the arrangement or the version. */
  const refreshCopies = useCallback(async () => {
    const answer = await call<DraftPayload>(draftUrl(draftId)).catch(() => null);
    if (!answer?.ok) return;
    const fresh = new Map(answer.data.files.map((f) => [f.id, f]));
    const notes = new Map(answer.data.items.map((i) => [i.id, i.noteText]));
    setTree((current) => ({
      ...current,
      files: current.files.map((f) => { const next = fresh.get(f.id); return next ? { ...f, copyStatus: next.copyStatus, copyError: next.copyError } : f; }),
      // A Drive .txt read into an empty note by the worker.
      items: current.items.map((i) => (!i.noteText && notes.get(i.id) ? { ...i, noteText: notes.get(i.id)! } : i)),
    }));
  }, [draftId]);

  // Polite polling while files are still copying: paused when the page is hidden, stopped when nothing copies.
  useEffect(() => {
    if (!copying) return;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshCopies(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [copying, refreshCopies]);

  // Leaving with unsaved edits, or while publishing, asks first.
  useEffect(() => {
    if (!dirty && publish?.phase !== 'running') return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, publish]);

  const newId = useCallback(() => crypto.randomUUID(), []);

  /** One edit, through the pure engine; refused edits say why and change nothing. */
  const operate = useCallback((operation: TreeOperation): boolean => {
    try {
      setTree((current) => applyOperation(current, operation, newId));
      setOperations((list) => coalesce(list, operation));
      return true;
    } catch (error) {
      if (error instanceof StagingError) {
        setMessage({ text: t(`staging.err.tree.${error.code}` as MessageKey), error: true });
        return false;
      }
      throw error;
    }
  }, [newId, t]);

  // applyOperation inside setTree runs later; check it now so a refused edit is not queued.
  const guardedOperate = useCallback((operation: TreeOperation): boolean => {
    try { applyOperation(tree, operation, newId); } catch (error) {
      if (error instanceof StagingError) { setMessage({ text: t(`staging.err.tree.${error.code}` as MessageKey), error: true }); return false; }
      throw error;
    }
    return operate(operation);
  }, [tree, newId, operate, t]);

  const previewUrl = useCallback(async (fileId: string) => {
    const cached = urls.current.get(fileId);
    if (cached && cached.expires - Date.now() > URL_MARGIN_MS) return cached.url;
    const answer = await call<{ url: string; expiresIn: number }>(`${draftUrl(draftId)}/files/${fileId}/preview`);
    if (!answer.ok) throw new Error(answer.message);
    urls.current.set(fileId, { url: answer.data.url, expires: Date.now() + answer.data.expiresIn * 1000 });
    return answer.data.url;
  }, [draftId]);

  async function save(): Promise<boolean> {
    if (!payload || saving) return false;
    if (!dirty) return true;
    setSaving(true);
    setMessage(null);
    try {
      const answer = await saveDraftRequest(draftId, {
        expectedVersion: payload.draft.version, operations,
        ...(titleDirty ? { title: title.trim() } : {}), ...(metaDirty ? { metadata } : {}),
        ...(attrDirty ? { attributedUserId: attribution?.id ?? null } : {}),
      });
      if (!answer.ok) {
        if (answer.status === 409 && answer.current) setConflict(answer.current);
        else setMessage({ text: answer.message || t('error.didNotGoThrough'), error: true });
        return false;
      }
      await load();
      setMessage({ text: t('staging.saved') });
      return true;
    } catch {
      setMessage({ text: t('error.didNotGoThrough'), error: true });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function runPublish() {
    if (!payload) return;
    setDialog(null);
    setMessage(null);
    let state = { done: 0, failed: 0, remaining: summary.included };
    setPublish({ phase: 'running', ...state });
    try {
      for (;;) {
        const answer = await publishRequest(draftId, payload.draft.version);
        if (!answer.ok) {
          setPublish(null);
          if (answer.status === 409 && answer.current) setConflict(answer.current);
          else setMessage({ text: answer.message || t('error.didNotGoThrough'), error: true });
          await load().catch(() => null);
          return;
        }
        state = { done: answer.data.done, failed: answer.data.failed, remaining: answer.data.remaining };
        setPublish({ phase: 'running', ...state });
        if (answer.data.remaining > 0 && answer.data.status === 'publishing') continue;
        const fresh = await load();
        if (answer.data.status === 'published') {
          setPublish({ phase: 'done', batchId: answer.data.batchId, done: answer.data.done });
        } else {
          const failedItems = (fresh?.items ?? []).filter((i) => i.publishStatus === 'failed').map((i) => i.label);
          setPublish({ phase: 'failed', done: answer.data.done, failed: answer.data.failed, failedItems });
        }
        return;
      }
    } catch {
      setPublish(null);
      setMessage({ text: t('error.didNotGoThrough'), error: true });
    }
  }

  async function deleteDraft() {
    setDeleting(true);
    const answer = await call(draftUrl(draftId), { method: 'DELETE' }).catch(() => null);
    setDeleting(false);
    if (!answer?.ok) { setMessage({ text: answer?.message || t('error.didNotGoThrough'), error: true }); setDialog(null); return; }
    router.push(home);
  }

  if (loadProblem) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="font-display text-3xl">{t('staging.workbench.title')}</h1>
        <p role="alert" className="mt-4">{t(loadProblem === 'migration' ? 'staging.err.migration' : loadProblem === 'missing' ? 'staging.err.notFound' : 'staging.workbench.loadError')}</p>
        <p className="mt-4"><Link href={home} className="underline underline-offset-2">{t(staff ? 'staging.workbench.back' : 'staging.workbench.backMine')}</Link></p>
      </div>
    );
  }
  if (!payload) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="font-display text-3xl">{t('staging.workbench.title')}</h1>
        <p role="status" className="mt-4 inline-flex items-center gap-2 text-muted"><Loader2 size={16} className="animate-spin" aria-hidden />{t('staging.workbench.loading')}</p>
      </div>
    );
  }

  const showReport = payload.draft.drive_skipped.length > 0 || failedCopies > 0;
  const publishBlocked = missing.length > 0 || summary.copying > 0 || summary.included === 0;

  return (
    <div className="mx-auto max-w-[96rem] px-4 pt-6 pb-14 sm:px-6">
      {/* ── top bar ─────────────────────────────────────────────────── */}
      <header className="space-y-3 border-b border-rule pb-4">
        <Link href={home} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline underline-offset-2"
          onClick={(event) => { if (dirty && !window.confirm(t('staging.leaveConfirm'))) event.preventDefault(); }}>
          <ArrowLeft size={16} className="rtl:rotate-180" aria-hidden />{t(staff ? 'staging.workbench.back' : 'staging.workbench.backMine')}
        </Link>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-72 space-y-1">
            <h1 className="eyebrow">{t('staging.workbench.title')}</h1>
            <label htmlFor={`${id}-title`} className="sr-only">{t('staging.workbench.draftTitle')}</label>
            <input id={`${id}-title`} type="text" dir="auto" maxLength={200} value={title} disabled={!editable}
              className="min-h-11 w-full rounded-lg border border-control bg-paper px-3 font-display text-2xl"
              onChange={(e) => { setTitle(e.target.value); setTitleDirty(true); }} />
          </div>
          <SourceBadge source={payload.draft.source} />
          {status !== 'draft' && <StatusBadge status={status} />}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {copying > 0 ? (
            <span role="status" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-control bg-paper-2 px-3 text-sm text-ink">
              <Loader2 size={14} className="animate-spin" aria-hidden />
              {t('staging.copyProgress', { ready: tree.files.length - copying - failedCopies, total: tree.files.length })}
            </span>
          ) : (
            <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-control bg-paper px-3 text-sm text-ink">
              <CheckCircle2 size={14} aria-hidden />{t('staging.copyDone', { ready: tree.files.length - failedCopies, total: tree.files.length })}
            </span>
          )}
          {copying > 0 && (
            <button type="button" onClick={() => void refreshCopies()} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-control bg-paper px-3 text-sm font-medium hover:bg-surface">
              <RefreshCw size={14} aria-hidden />{t('staging.refresh')}
            </button>
          )}
          {showReport && (
            <a href={`${draftUrl(draftId)}/skipped-report`} download className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-control bg-paper px-3 text-sm font-medium hover:bg-surface">
              <Download size={14} aria-hidden />{t('staging.report')}
            </a>
          )}
          <span className="ms-auto" />
          <p role="status" className={cn('text-sm', dirty ? 'font-medium text-ink' : 'text-muted')}>{t(dirty ? 'staging.dirty' : 'staging.clean')}</p>
          <button type="button" onClick={() => void save()} disabled={!dirty || saving || !editable} className={buttonClass('quiet')}>
            {saving ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Save size={16} aria-hidden />}{t('staging.save')}
          </button>
          <button type="button" onClick={() => setDialog('batch')} className={buttonClass('quiet')} aria-describedby={missing.length ? `${id}-incomplete` : undefined}>
            <ClipboardList size={16} aria-hidden />{t('staging.batchDetails')}
            {missing.length > 0 && <span id={`${id}-incomplete`} className="rounded-full bg-accent-wash px-2 text-xs text-ink">{t('staging.incomplete')}</span>}
          </button>
          <button type="button" onClick={() => setDialog('publish')} disabled={status === 'published' || publish?.phase === 'running' || Boolean(conflict)} className={buttonClass('primary')}>
            <Send size={16} aria-hidden />{t(status === 'failed' ? 'staging.publish.retry' : 'staging.publish.button')}
          </button>
          <button type="button" onClick={() => setDialog('delete')} disabled={status === 'publishing' || publish?.phase === 'running'}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-critical px-4 font-medium text-critical hover:bg-critical/8 disabled:opacity-50">
            <Trash2 size={16} aria-hidden />{t('staging.drafts.delete')}
          </button>
        </div>

        {conflict && (
          <div role="alert" className="space-y-2 rounded-lg border-s-4 border-critical bg-paper px-4 py-3">
            <p className="flex items-center gap-2 font-medium text-critical"><AlertTriangle size={16} aria-hidden />{t('staging.conflict.title')}</p>
            <p>{t('staging.conflict.body', { name: conflict.updatedBy.name ?? t('staging.drafts.someone') })}{' '}
              <time dateTime={conflict.updatedAt}>{formatWhen(conflict.updatedAt)}</time>.</p>
            {dirty && <p className="text-sm font-medium">{t('staging.conflict.unsaved')}</p>}
            <button type="button" onClick={() => void load()} className={buttonClass('quiet')}>
              <RefreshCw size={16} aria-hidden />{t(dirty ? 'staging.conflict.reloadDiscard' : 'staging.conflict.reload')}
            </button>
          </div>
        )}
        {message && <p role={message.error ? 'alert' : 'status'} className={cn('text-sm', message.error ? 'text-critical' : 'text-ink')}>{message.text}</p>}
        {publish?.phase === 'running' && (
          <div role="status" aria-live="polite" className="space-y-2">
            <p className="font-medium">{t('staging.publish.progress', { done: publish.done, total: publish.done + publish.failed + publish.remaining })}</p>
            <div className="h-3 w-full overflow-hidden rounded-full bg-paper-2" aria-hidden>
              <div className="h-full rounded-full bg-accent-strong transition-[width]"
                style={{ width: `${((publish.done + publish.failed) / Math.max(1, publish.done + publish.failed + publish.remaining)) * 100}%` }} />
            </div>
          </div>
        )}
        {publish?.phase === 'done' && (
          <div role="status" className="space-y-1 rounded-lg border-s-4 border-sage bg-sage-wash px-4 py-3">
            <p className="font-medium">{t('staging.publish.done', { count: publish.done })}</p>
            {staff ? <Link href="/review/upload-status" className="inline-flex min-h-11 items-center underline underline-offset-2">{t('nav.uploadStatus')}</Link>
              : <p className="text-sm">{t('staging.publish.mineNote')}</p>}
          </div>
        )}
        {publish?.phase === 'failed' && (
          <div role="alert" className="space-y-2 rounded-lg border-s-4 border-critical bg-paper px-4 py-3">
            <p className="font-medium text-critical">{t('staging.publish.partial', { done: publish.done, failed: publish.failed })}</p>
            {publish.failedItems.length > 0 && <ul className="list-disc ps-6 text-sm">{publish.failedItems.map((label, i) => <li key={`${label}-${i}`} dir="auto">{label}</li>)}</ul>}
            <button type="button" onClick={() => void runPublish()} className={buttonClass('quiet')}><RefreshCw size={16} aria-hidden />{t('staging.publish.retryFailed')}</button>
          </div>
        )}
        {status === 'published' && publish?.phase !== 'done' && (
          <p role="status" className="rounded-lg border-s-4 border-sage bg-sage-wash px-4 py-3">
            {t('staging.publishedNote')}{' '}
            {staff ? <Link href="/review/upload-status" className="underline underline-offset-2">{t('nav.uploadStatus')}</Link> : t('staging.publish.mineNote')}
          </p>
        )}
      </header>

      {/* ── panes: three side by side on wide screens, one at a time below ── */}
      <div role="group" aria-label={t('staging.panes')} className="mt-4 flex flex-wrap gap-2 lg:hidden">
        {(['tree', 'preview', 'details'] as const).map((which) => (
          <button key={which} type="button" aria-pressed={pane === which} onClick={() => setPane(which)}
            className={cn('min-h-11 rounded-full border px-4 font-medium', pane === which ? 'border-accent-strong bg-accent-wash' : 'border-control bg-paper')}>
            {t(`staging.pane.${which}` as MessageKey)}
          </button>
        ))}
      </div>
      {/* On wide screens each pane is a viewport-high box that scrolls on its own: going far down the
          folders never takes the preview and the details out of sight. Below lg, one pane at a time. */}
      <div className="mt-4 grid min-w-0 gap-6 lg:grid-cols-[minmax(16rem,1fr)_minmax(0,1.5fr)_minmax(18rem,1fr)] lg:items-start" data-panes>
        <section aria-label={t('staging.pane.tree')} data-pane="tree" className={cn(PANE, pane !== 'tree' && 'hidden lg:block')}>
          <TreePane tree={tree} selection={selection} onSelect={(next) => { setSelection(next); }} checked={checked}
            onToggleChecked={(itemId) => setChecked((set) => { const next = new Set(set); if (next.has(itemId)) next.delete(itemId); else next.add(itemId); return next; })}
            onClearChecked={() => setChecked(new Set())} expanded={expanded}
            onToggleExpanded={(folderId) => setExpanded((set) => { const next = new Set(set); if (next.has(folderId)) next.delete(folderId); else next.add(folderId); return next; })}
            onOperation={guardedOperate} newId={newId} editable={editable} />
        </section>
        <section aria-label={t('staging.pane.preview')} data-pane="preview" className={cn(PANE, pane !== 'preview' && 'hidden lg:block')}>
          <PreviewPane tree={tree} selection={selection} source={payload.draft.source} previewUrl={previewUrl}
            onOperation={guardedOperate} onSelect={setSelection} newId={newId} editable={editable} />
        </section>
        <section aria-label={t('staging.pane.details')} data-pane="details" className={cn(PANE, pane !== 'details' && 'hidden lg:block')}>
          <DetailsPane tree={tree} selection={selection} categories={payload.vocabulary.categories} terms={payload.vocabulary.terms}
            onOperation={guardedOperate} editable={editable} staff={staff} />
        </section>
      </div>

      {dialog === 'batch' && (
        <BatchDetailsDialog initial={metadata} initialAttribution={attribution} canAttribute={staff} consentVersion={consentVersion} readOnly={!editable} onClose={() => setDialog(null)}
          onApply={(next, who) => {
            setMetadata(next); setMetaDirty(true);
            if ((who?.id ?? null) !== (attribution?.id ?? null)) { setAttribution(who); setAttrDirty(true); }
            setDialog(null);
          }} />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog danger title={t('staging.delete.title', { title: payload.draft.title })} body={t('staging.delete.body')}
          confirmLabel={t('staging.delete.confirm')} busy={deleting} onClose={() => setDialog(null)} onConfirm={() => void deleteDraft()} />
      )}
      {dialog === 'publish' && (
        <Modal title={t('staging.publish.title')} onClose={() => setDialog(null)}>
          <div className="space-y-4">
            <p>{t('staging.publish.summary', { included: summary.included, excluded: summary.excluded })}</p>
            {dirty && (
              <div className="space-y-2 rounded-lg border-s-4 border-caution bg-accent-wash px-3 py-2">
                <p className="text-sm">{t('staging.publish.saveFirst')}</p>
                <button type="button" className={buttonClass('quiet')} disabled={saving} onClick={() => void save()}>
                  {saving ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Save size={16} aria-hidden />}{t('staging.save')}
                </button>
              </div>
            )}
            {publishBlocked && (
              <ul role="alert" className="list-disc space-y-1 ps-6 text-sm text-critical">
                {missing.length > 0 && <li>{t('staging.publish.missingDetails')}</li>}
                {summary.copying > 0 && <li>{t('staging.publish.copying', { count: summary.copying })}</li>}
                {summary.included === 0 && <li>{t('staging.err.nothingToPublish')}</li>}
              </ul>
            )}
            <div className="flex flex-wrap gap-3">
              <button type="button" className={buttonClass('primary')} disabled={dirty || publishBlocked} onClick={() => void runPublish()}>
                <Send size={16} aria-hidden />{t('staging.publish.confirm', { count: summary.included })}
              </button>
              {missing.length > 0 && <button type="button" className={buttonClass('quiet')} onClick={() => setDialog('batch')}>{t('staging.batchDetails')}</button>}
              <button type="button" className={buttonClass('quiet')} onClick={() => setDialog(null)}>{t('staging.dialog.cancel')}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
