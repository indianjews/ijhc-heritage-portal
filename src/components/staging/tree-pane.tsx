'use client';

import { useId, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowUp, ChevronDown, ChevronRight, Combine, Eye, EyeOff, File, Files, Folder, FolderInput,
  FolderPlus, Loader2, Pencil, Scissors, StickyNote, Tag, Trash2, X,
} from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { DraftTree, TreeOperation } from '@/lib/staging/tree';
import { effectiveFor, isWithin } from '@/lib/staging/tree';
import { childFolders, childItems, isCopying, moveTargets, pagesOf, type Selection } from '@/lib/staging/view';
import { cn } from '@/lib/utils';
import { ConfirmDialog, MoveDialog, NameDialog } from './dialogs';

/**
 * Pane 1: the draft's virtual folders and items. A nested list with
 * disclosure buttons (not an ARIA tree, whose arrow-key pattern this does not
 * claim); every change is a button in the toolbar for the selected row, so it
 * all works from the keyboard. Edits go through the pure engine (tree.ts) via
 * `onOperation`, which refuses cycles and the like.
 */
const tool = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-control bg-paper px-3 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50';

type Dialog =
  | { kind: 'newFolder'; parentId: string | null }
  | { kind: 'rename' }
  | { kind: 'move' }
  | { kind: 'deleteFolder' }
  | { kind: 'split' }
  | null;

export function TreePane({ tree, selection, onSelect, checked, onToggleChecked, onClearChecked, expanded, onToggleExpanded, onOperation, newId, editable }: {
  tree: DraftTree;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  checked: Set<string>;
  onToggleChecked: (itemId: string) => void;
  onClearChecked: () => void;
  expanded: Set<string>;
  onToggleExpanded: (folderId: string) => void;
  onOperation: (operation: TreeOperation) => boolean;
  newId: () => string;
  editable: boolean;
}) {
  const t = useMessages();
  const id = useId();
  const [dialog, setDialog] = useState<Dialog>(null);

  const folder = selection?.kind === 'folder' ? tree.folders.find((f) => f.id === selection.id) ?? null : null;
  const item = selection?.kind === 'item' ? tree.items.find((i) => i.id === selection.id) ?? null : null;
  const parentOfSelection = folder ? folder.parentId : item ? item.folderId : null;
  const siblings = folder ? childFolders(tree, folder.parentId) : item ? childItems(tree, item.folderId) : [];
  const position = selection ? siblings.findIndex((s) => s.id === selection.id) : -1;
  const empty = folder ? !tree.folders.some((f) => f.parentId === folder.id) && !tree.items.some((i) => i.folderId === folder.id) : false;
  const pages = item ? pagesOf(tree, item.id) : [];
  const selectedName = folder?.name ?? item?.label ?? '';

  function reorder(delta: number) {
    if (!selection || position < 0) return;
    const ids = siblings.map((s) => s.id);
    const [moved] = ids.splice(position, 1);
    ids.splice(position + delta, 0, moved);
    onOperation({ op: 'reorder', parentId: parentOfSelection, kind: selection.kind, ids });
  }

  function toggleExcluded() {
    if (folder) onOperation({ op: 'updateFolder', id: folder.id, excluded: !folder.excluded });
    if (item) onOperation({ op: 'updateItem', id: item.id, excluded: !item.excluded });
  }

  function split() {
    if (!item) return;
    onOperation({ op: 'splitItem', id: item.id });
    setDialog(null);
  }

  function rowFor(itemId: string) {
    const row = tree.items.find((i) => i.id === itemId)!;
    const itemPages = pagesOf(tree, row.id);
    const files = tree.files.filter((f) => f.itemId === row.id);
    const copying = files.filter(isCopying).length;
    const failed = files.filter((f) => f.copyStatus === 'failed').length;
    const ownExcluded = row.excluded;
    const inheritedExcluded = !ownExcluded && effectiveFor(tree, row.id).excluded;
    const facts = [
      itemPages.length > 1 ? t('staging.tree.pages', { count: itemPages.length }) : null,
      row.noteText ? t('staging.tree.hasNote') : null,
      row.category || row.tags.length ? t('staging.tree.hasMeta') : null,
      copying ? t('staging.tree.copying', { count: copying }) : null,
      failed ? t('staging.tree.failed', { count: failed }) : null,
      ownExcluded ? t('staging.tree.excluded') : inheritedExcluded ? t('staging.tree.excludedByFolder') : null,
    ].filter(Boolean).join(', ');
    const selected = selection?.kind === 'item' && selection.id === row.id;
    return (
      <li key={row.id} className="min-w-0">
        <div className={cn('flex min-w-0 items-center gap-1 rounded-lg', selected && 'bg-accent-wash', (ownExcluded || inheritedExcluded) && 'opacity-60')}>
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center">
            <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent-strong)]" checked={checked.has(row.id)} disabled={!editable}
              aria-label={t('staging.tree.check', { name: row.label })} onChange={() => onToggleChecked(row.id)} />
          </span>
          <button type="button" aria-pressed={selected} onClick={() => onSelect({ kind: 'item', id: row.id })}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-start">
            {itemPages.length > 1 ? <Files size={16} className="shrink-0" aria-hidden /> : <File size={16} className="shrink-0" aria-hidden />}
            <span dir="auto" className={cn('min-w-0 truncate', ownExcluded && 'line-through')}>{row.label}</span>
            {itemPages.length > 1 && <span aria-hidden className="shrink-0 rounded-full bg-paper-2 px-1.5 text-xs text-ink">{itemPages.length}</span>}
            {row.noteText && <StickyNote size={14} className="shrink-0 text-muted" aria-hidden />}
            {(row.category || row.tags.length > 0) && <Tag size={14} className="shrink-0 text-muted" aria-hidden />}
            {copying > 0 && <Loader2 size={14} className="shrink-0 animate-spin text-muted" aria-hidden />}
            {failed > 0 && <AlertTriangle size={14} className="shrink-0 text-critical" aria-hidden />}
            {(ownExcluded || inheritedExcluded) && <EyeOff size={14} className="shrink-0 text-muted" aria-hidden />}
            {facts && <span className="sr-only">({facts})</span>}
          </button>
        </div>
      </li>
    );
  }

  function folderRow(folderId: string): React.ReactNode {
    const row = tree.folders.find((f) => f.id === folderId)!;
    const open = expanded.has(row.id);
    const selected = selection?.kind === 'folder' && selection.id === row.id;
    const inheritedExcluded = !row.excluded && tree.folders.some((f) => f.excluded && f.id !== row.id && isWithin(tree, row.id, f.id));
    const facts = [
      row.noteText ? t('staging.tree.hasNote') : null,
      row.category || row.tags.length ? t('staging.tree.hasMeta') : null,
      row.excluded ? t('staging.tree.excluded') : inheritedExcluded ? t('staging.tree.excludedByFolder') : null,
    ].filter(Boolean).join(', ');
    const listId = `${id}-folder-${row.id}`;
    return (
      <li key={row.id} className="min-w-0">
        <div className={cn('flex min-w-0 items-center gap-1 rounded-lg', selected && 'bg-accent-wash', (row.excluded || inheritedExcluded) && 'opacity-60')}>
          <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => onToggleExpanded(row.id)}
            aria-label={t(open ? 'staging.tree.collapse' : 'staging.tree.expand', { name: row.name })}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg">
            {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} className="rtl:rotate-180" aria-hidden />}
          </button>
          <button type="button" aria-pressed={selected} onClick={() => onSelect({ kind: 'folder', id: row.id })}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-start font-medium">
            <Folder size={16} className="shrink-0" aria-hidden />
            <span dir="auto" className={cn('min-w-0 truncate', row.excluded && 'line-through')}>{row.name}</span>
            {row.noteText && <StickyNote size={14} className="shrink-0 text-muted" aria-hidden />}
            {(row.category || row.tags.length > 0) && <Tag size={14} className="shrink-0 text-muted" aria-hidden />}
            {(row.excluded || inheritedExcluded) && <EyeOff size={14} className="shrink-0 text-muted" aria-hidden />}
            {facts && <span className="sr-only">({facts})</span>}
          </button>
        </div>
        <ul id={listId} hidden={!open} className="ms-5 border-s border-rule ps-1">
          {open && childFolders(tree, row.id).map((child) => folderRow(child.id))}
          {open && childItems(tree, row.id).map((child) => rowFor(child.id))}
        </ul>
      </li>
    );
  }

  return (
    <div className="space-y-3">
      <h2 className="font-display text-xl">{t('staging.tree.heading')}</h2>

      {/* What can be done to the selected row; everything here works from the keyboard. */}
      <div role="group" aria-label={t('staging.tree.actions')} className="flex flex-wrap gap-2">
        <button type="button" className={tool} disabled={!editable || Boolean(item)}
          onClick={() => setDialog({ kind: 'newFolder', parentId: folder?.id ?? null })}>
          <FolderPlus size={16} aria-hidden />{t(folder ? 'staging.tree.newSubfolder' : 'staging.tree.newFolder')}
        </button>
        {selection && (
          <>
            <button type="button" className={tool} disabled={!editable} onClick={() => setDialog({ kind: 'rename' })}>
              <Pencil size={16} aria-hidden />{t('staging.tree.rename')}<span className="sr-only">: {selectedName}</span>
            </button>
            <button type="button" className={tool} disabled={!editable || position <= 0} onClick={() => reorder(-1)}>
              <ArrowUp size={16} aria-hidden />{t('staging.tree.up')}<span className="sr-only">: {selectedName}</span>
            </button>
            <button type="button" className={tool} disabled={!editable || position < 0 || position >= siblings.length - 1} onClick={() => reorder(1)}>
              <ArrowDown size={16} aria-hidden />{t('staging.tree.down')}<span className="sr-only">: {selectedName}</span>
            </button>
            <button type="button" className={tool} disabled={!editable} onClick={() => setDialog({ kind: 'move' })}>
              <FolderInput size={16} aria-hidden />{t('staging.tree.move')}<span className="sr-only">: {selectedName}</span>
            </button>
            <button type="button" className={tool} disabled={!editable} onClick={toggleExcluded}>
              {(folder?.excluded || item?.excluded) ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}
              {t((folder?.excluded || item?.excluded) ? 'staging.tree.restore' : 'staging.tree.exclude')}<span className="sr-only">: {selectedName}</span>
            </button>
            {folder && (
              <button type="button" className={tool} disabled={!editable || !empty} onClick={() => setDialog({ kind: 'deleteFolder' })}
                aria-describedby={!empty ? `${id}-not-empty` : undefined}>
                <Trash2 size={16} aria-hidden />{t('staging.tree.deleteFolder')}<span className="sr-only">: {selectedName}</span>
              </button>
            )}
            {item && pages.length > 1 && (
              <button type="button" className={tool} disabled={!editable}
                onClick={() => (item.noteText || item.category || item.tags.length ? setDialog({ kind: 'split' }) : split())}>
                <Scissors size={16} aria-hidden />{t('staging.tree.split')}<span className="sr-only">: {selectedName}</span>
              </button>
            )}
          </>
        )}
      </div>
      {folder && !empty && <p id={`${id}-not-empty`} className="text-sm text-muted">{t('staging.tree.notEmpty')}</p>}

      {checked.size >= 2 && (
        <div role="region" aria-label={t('staging.tree.mergeBar')} className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-control bg-paper-2 p-2">
          <button type="button" className={tool} disabled={!editable}
            onClick={() => { const ids = tree.items.filter((i) => checked.has(i.id)).map((i) => i.id); if (onOperation({ op: 'mergeItems', ids })) onClearChecked(); }}>
            <Combine size={16} aria-hidden />{t('staging.tree.merge', { count: checked.size })}
          </button>
          <button type="button" className={tool} onClick={onClearChecked}><X size={16} aria-hidden />{t('staging.tree.clearSelection')}</button>
        </div>
      )}

      <ul className="space-y-0.5">
        {childFolders(tree, null).map((root) => folderRow(root.id))}
        {childItems(tree, null).map((root) => rowFor(root.id))}
      </ul>
      {tree.items.length === 0 && <p className="text-sm text-muted">{t('staging.tree.empty')}</p>}

      {dialog?.kind === 'newFolder' && (
        <NameDialog title={t('staging.tree.newFolderTitle')} label={t('staging.tree.folderName')} initial=""
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            const folderId = newId();
            if (onOperation({ op: 'createFolder', id: folderId, parentId: dialog.parentId, name })) {
              if (dialog.parentId) { if (!expanded.has(dialog.parentId)) onToggleExpanded(dialog.parentId); }
              onSelect({ kind: 'folder', id: folderId });
            }
            setDialog(null);
          }} />
      )}
      {dialog?.kind === 'rename' && selection && (
        <NameDialog title={t('staging.tree.renameTitle', { name: selectedName })} label={t(folder ? 'staging.tree.folderName' : 'staging.tree.itemLabel')} initial={selectedName}
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            onOperation(folder ? { op: 'updateFolder', id: folder.id, name } : { op: 'updateItem', id: item!.id, label: name });
            setDialog(null);
          }} />
      )}
      {dialog?.kind === 'move' && selection && (
        <MoveDialog title={t('staging.move.title', { name: selectedName })} targets={moveTargets(tree, selection)} current={parentOfSelection}
          onClose={() => setDialog(null)}
          onSubmit={(target) => {
            onOperation(folder ? { op: 'moveFolder', id: folder.id, parentId: target } : { op: 'moveItem', id: item!.id, folderId: target });
            setDialog(null);
          }} />
      )}
      {dialog?.kind === 'deleteFolder' && folder && (
        <ConfirmDialog danger title={t('staging.tree.deleteTitle', { name: folder.name })} body={t('staging.tree.deleteBody')} confirmLabel={t('staging.tree.deleteFolder')}
          onClose={() => setDialog(null)}
          onConfirm={() => { if (onOperation({ op: 'deleteFolder', id: folder.id })) onSelect(folder.parentId ? { kind: 'folder', id: folder.parentId } : null); setDialog(null); }} />
      )}
      {dialog?.kind === 'split' && item && (
        <ConfirmDialog title={t('staging.tree.splitTitle', { name: item.label })} body={t('staging.tree.splitBody', { count: pages.length })}
          confirmLabel={t('staging.tree.split')} onClose={() => setDialog(null)} onConfirm={split} />
      )}
    </div>
  );
}
