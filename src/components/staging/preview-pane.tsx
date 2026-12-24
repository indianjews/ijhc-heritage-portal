'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ExternalLink, Eye, EyeOff, FileText, FolderPlus, Loader2, Maximize2, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import type { DraftTree, StagingFile, TreeOperation } from '@/lib/staging/tree';
import { folderCounts, isCopying, nodeEffective, pagesOf, type Selection } from '@/lib/staging/view';
import { cn, formatBytes } from '@/lib/utils';
import { NameDialog } from './dialogs';
import { Modal } from './modal';

/**
 * Pane 2: what the selected item looks like, page by page, from Storage only
 * (a 5-minute signed URL, fetched when needed and fetched again once it has
 * expired; never Google Drive). A page still being copied, or one that failed
 * to copy, says so instead of showing a broken image. For a folder: what it
 * holds. Any page — image, video, PDF or audio — can be looked at enlarged
 * (PR #51): the "Enlarge" button in the frame's corner (keyboard and touch)
 * or a double-click on the picture, video or player; one click on a video
 * still plays and pauses it.
 */
const tool = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-control bg-paper px-3 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50';

export function PreviewPane({ tree, selection, source, previewUrl, onOperation, onSelect, newId, editable }: {
  tree: DraftTree;
  selection: Selection;
  source: 'browser' | 'google_drive';
  previewUrl: (fileId: string) => Promise<string>;
  onOperation: (operation: TreeOperation) => boolean;
  onSelect: (selection: Selection) => void;
  newId: () => string;
  editable: boolean;
}) {
  const t = useMessages();
  if (!selection) return <div className="space-y-3"><h2 className="font-display text-xl">{t('staging.preview.heading')}</h2><p className="text-muted">{t('staging.preview.none')}</p></div>;
  if (selection.kind === 'folder') return <FolderOverview key={selection.id} tree={tree} folderId={selection.id} onOperation={onOperation} onSelect={onSelect} newId={newId} editable={editable} />;
  return <ItemPreview key={selection.id} tree={tree} itemId={selection.id} source={source} previewUrl={previewUrl} onOperation={onOperation} editable={editable} />;
}

function ItemPreview({ tree, itemId, source, previewUrl, onOperation, editable }: {
  tree: DraftTree; itemId: string; source: 'browser' | 'google_drive'; previewUrl: (fileId: string) => Promise<string>;
  onOperation: (operation: TreeOperation) => boolean; editable: boolean;
}) {
  const t = useMessages();
  const item = tree.items.find((i) => i.id === itemId);
  const pages = pagesOf(tree, itemId);
  const [index, setIndex] = useState(0);
  const at = Math.min(index, Math.max(pages.length - 1, 0));
  const file = pages[at];
  if (!item) return null;

  function movePage(delta: number) {
    if (!file) return;
    if (onOperation({ op: 'moveFile', id: file.id, itemId, index: at + delta })) setIndex(at + delta);
  }

  return (
    <div className="space-y-3">
      <h2 className="font-display text-xl"><span dir="auto">{item.label}</span></h2>
      {pages.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={tool} disabled={at === 0} onClick={() => setIndex(at - 1)}>
            <ChevronLeft size={16} className="rtl:rotate-180" aria-hidden />{t('staging.preview.previous')}
          </button>
          <p role="status" className="font-medium">{t('staging.preview.page', { page: at + 1, count: pages.length })}</p>
          <button type="button" className={tool} disabled={at >= pages.length - 1} onClick={() => setIndex(at + 1)}>
            {t('staging.preview.next')}<ChevronRight size={16} className="rtl:rotate-180" aria-hidden />
          </button>
          <span className="ms-auto flex gap-2">
            <button type="button" className={tool} disabled={!editable || at === 0} onClick={() => movePage(-1)}>
              <ArrowUp size={16} aria-hidden />{t('staging.preview.pageEarlier')}
            </button>
            <button type="button" className={tool} disabled={!editable || at >= pages.length - 1} onClick={() => movePage(1)}>
              <ArrowDown size={16} aria-hidden />{t('staging.preview.pageLater')}
            </button>
          </span>
        </div>
      )}
      {file ? <FileView key={file.id} file={file} source={source} previewUrl={previewUrl} /> : <p className="text-muted">{t('staging.preview.noPages')}</p>}
      {pages.length > 1 && (
        <div role="group" aria-label={t('staging.preview.pages')} className="flex flex-wrap gap-2">
          {pages.map((page, i) => (
            <button key={page.id} type="button" aria-pressed={i === at} onClick={() => setIndex(i)}
              className={cn('min-h-11 rounded-lg border px-3 text-sm', i === at ? 'border-accent-strong bg-accent-wash font-medium' : 'border-control bg-paper')}>
              {i + 1}<span className="sr-only">: {page.originalFileName}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function FileView({ file, source, previewUrl }: { file: StagingFile; source: 'browser' | 'google_drive'; previewUrl: (fileId: string) => Promise<string> }) {
  const t = useMessages();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const ready = file.copyStatus === 'ready';

  useEffect(() => {
    if (!ready) return;
    let live = true;
    previewUrl(file.id).then((signed) => { if (live) setUrl(signed); }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [file.id, ready, previewUrl]);

  const caption = (
    <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
      <bdi dir="auto" className="break-all">{file.originalFileName}</bdi>
      {file.sizeBytes != null && <span>{formatBytes(file.sizeBytes)}</span>}
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-medium text-accent-strong underline underline-offset-2">
          <ExternalLink size={14} aria-hidden />{t('staging.preview.open')}<span className="sr-only">: {file.originalFileName}</span>
        </a>
      )}
    </p>
  );

  if (isCopying(file)) {
    return (
      <div role="status" className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-control bg-paper-2 p-6 text-center">
        <Loader2 size={20} className="animate-spin" aria-hidden />
        <p>{t(source === 'google_drive' ? 'staging.preview.copyingDrive' : 'staging.preview.copyingLocal')}</p>
        {caption}
      </div>
    );
  }
  if (file.copyStatus === 'failed') {
    return (
      <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-xl border border-critical bg-paper p-6 text-center">
        <AlertTriangle size={20} className="text-critical" aria-hidden />
        <p className="font-medium text-critical">{t('staging.preview.failed')}</p>
        <p className="text-sm text-ink">{t(`gdrive.reason.${file.copyError || 'drive_temporary'}` as MessageKey)}</p>
        {caption}
      </div>
    );
  }
  if (error) return <div className="space-y-2"><p role="alert" className="text-critical">{t('staging.preview.error')}</p>{caption}</div>;
  if (!url) return <p role="status" className="inline-flex items-center gap-2 text-muted"><Loader2 size={14} className="animate-spin" aria-hidden />{t('staging.preview.loading')}</p>;

  const kind = file.mimeType.startsWith('image/') ? 'image' : file.mimeType === 'application/pdf' ? 'pdf'
    : file.mimeType.startsWith('video/') ? 'video' : file.mimeType.startsWith('audio/') ? 'audio' : 'other';
  return <MediaFrame kind={kind} url={url} name={file.originalFileName} caption={caption} />;
}

type Kind = 'image' | 'pdf' | 'video' | 'audio' | 'other';

function Media({ kind, url, name, large = false, videoRef }: { kind: Kind; url: string; name: string; large?: boolean; videoRef?: React.Ref<HTMLVideoElement> }) {
  const t = useMessages();
  const height = large ? 'max-h-[80dvh]' : 'max-h-[60vh]';
  if (kind === 'image') {
    // A signed URL that expires: next/image would cache it past its life.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={name} className={cn(height, 'w-full rounded-xl bg-paper-2 object-contain')} />;
  }
  if (kind === 'pdf') return <iframe src={url} title={t('staging.preview.pdfTitle', { name })} className={cn(large ? 'h-[80dvh]' : 'h-[60vh]', 'w-full rounded-xl border border-rule')} />;
  if (kind === 'video') return <video ref={videoRef} src={url} controls aria-label={name} className={cn(height, 'w-full rounded-xl bg-ink')} />;
  if (kind === 'audio') return <audio src={url} controls aria-label={name} className="w-full" />;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-rule bg-paper-2 p-4">
      <FileText size={24} aria-hidden /><span dir="auto" className="break-all">{name}</span>
    </div>
  );
}

/** The page in its frame, with the Enlarge button in the corner; enlarged in a wide dialog. */
function MediaFrame({ kind, url, name, caption }: { kind: Kind; url: string; name: string; caption: React.ReactNode }) {
  const t = useMessages();
  const [large, setLarge] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const enlargeable = kind !== 'other';
  function open() {
    video.current?.pause(); // one sound at a time: the enlarged player starts where you choose
    setLarge(true);
  }
  return (
    <figure className="space-y-2">
      <div className="relative" data-preview-frame
        onDoubleClick={enlargeable ? (event) => { event.preventDefault(); open(); } : undefined}>
        <Media kind={kind} url={url} name={name} videoRef={video} />
        {enlargeable && (
          <button type="button" onClick={open} title={t('staging.preview.enlarge')} aria-label={t('staging.preview.enlargeNamed', { name })}
            className="absolute end-2 top-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-control bg-paper/95 text-ink shadow-sm hover:bg-surface">
            <Maximize2 size={18} aria-hidden />
          </button>
        )}
      </div>
      <figcaption>{caption}</figcaption>
      {large && (
        <Modal size="wide" title={<bdi dir="auto">{name}</bdi>} onClose={() => setLarge(false)} initialFocus={close}>
          <div className="space-y-3" data-enlarged={kind}>
            <Media kind={kind} url={url} name={name} large />
            <div className="flex justify-end">
              <button ref={close} type="button" onClick={() => setLarge(false)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-control bg-paper px-4 font-medium text-ink hover:bg-surface">
                <X size={16} aria-hidden />{t('staging.preview.closeLarge')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </figure>
  );
}

function FolderOverview({ tree, folderId, onOperation, onSelect, newId, editable }: {
  tree: DraftTree; folderId: string; onOperation: (operation: TreeOperation) => boolean;
  onSelect: (selection: Selection) => void; newId: () => string; editable: boolean;
}) {
  const t = useMessages();
  const [naming, setNaming] = useState(false);
  const folder = tree.folders.find((f) => f.id === folderId);
  if (!folder) return null;
  const counts = folderCounts(tree, folderId);
  const path = nodeEffective(tree, { kind: 'folder', id: folderId }).path;
  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl"><span dir="auto">{folder.name}</span></h2>
      <nav aria-label={t('staging.preview.breadcrumb')}>
        <ol className="flex flex-wrap gap-1 text-sm text-muted">
          {path.map((name, i) => <li key={`${name}-${i}`} dir="auto">{i > 0 && <span aria-hidden> / </span>}{name}</li>)}
        </ol>
      </nav>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {([['staging.preview.subfolders', counts.subfolders], ['staging.preview.included', counts.included], ['staging.preview.excludedItems', counts.excluded],
          ['staging.preview.copyingFiles', counts.copying], ['staging.preview.failedFiles', counts.failed]] as const).map(([label, value]) => (
          <div key={label} className="rounded-lg border border-rule bg-paper-2 p-3">
            <dt className="text-sm text-muted">{t(label)}</dt>
            <dd className={cn('mt-1 font-display text-2xl', label === 'staging.preview.failedFiles' && value > 0 && 'text-critical')}>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={tool} disabled={!editable} onClick={() => setNaming(true)}><FolderPlus size={16} aria-hidden />{t('staging.tree.newSubfolder')}</button>
        <button type="button" className={tool} disabled={!editable} onClick={() => onOperation({ op: 'updateFolder', id: folder.id, excluded: !folder.excluded })}>
          {folder.excluded ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}{t(folder.excluded ? 'staging.tree.restore' : 'staging.tree.exclude')}
        </button>
      </div>
      {naming && (
        <NameDialog title={t('staging.tree.newFolderTitle')} label={t('staging.tree.folderName')} initial="" onClose={() => setNaming(false)}
          onSubmit={(name) => {
            const id = newId();
            if (onOperation({ op: 'createFolder', id, parentId: folder.id, name })) onSelect({ kind: 'folder', id });
            setNaming(false);
          }} />
      )}
    </div>
  );
}
