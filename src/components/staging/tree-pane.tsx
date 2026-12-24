'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle, ChevronDown, ChevronRight, Combine, Eye, EyeOff, File, Files, Folder, FolderInput,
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
 * disclosure buttons; every change is a button in the toolbar for the
 * selected row, so it all works with Tab. On top of that (PR #51), arrow keys
 * move between the rows while focus is on one (never inside a field):
 *   ↓ the next row; ↑ the previous one — but not out of a folder from its
 *   first item; toward the folder (→ in Hebrew, ← in English) closes the
 *   folder and returns to its row; away from it (← in Hebrew, → in English)
 *   on a folder opens it and goes to its first item.
 * Each move selects the row (the preview and details follow) and scrolls it
 * into view inside the pane. Items have no order that means anything, so
 * there is no "move up/down" here (the engine's `reorder` stays, unused).
 * Edits go through the pure engine (tree.ts) via `onOperation`.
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
  const list = useRef<HTMLUListElement>(null);
  const [focusNext, setFocusNext] = useState<NonNullable<Selection> | null>(null);
  const empty = folder ? !tree.folders.some((f) => f.parentId === folder.id) && !tree.items.some((i) => i.folderId === folder.id) : false;
  const pages = item ? pagesOf(tree, item.id) : [];
  const selectedName = folder?.name ?? item?.label ?? '';

  // After an arrow move: focus the row (once it is rendered, e.g. in a folder just opened) and keep it in view.
  useEffect(() => {
    if (!focusNext) return;
    const button = list.current?.querySelector<HTMLElement>(`[data-row="${focusNext.kind}:${focusNext.id}"]`);
    if (!button) return;
    button.focus();
    button.scrollIntoView?.({ block: 'nearest' });
    setFocusNext(null);
  }, [focusNext, expanded, tree]);

  /** Every row on screen, top to bottom, as rendered: in each folder its subfolders, then its items. */
  function visibleRows(): { kind: 'folder' | 'item'; id: string; parent: string | null }[] {
    const rows: { kind: 'folder' | 'item'; id: string; parent: string | null }[] = [];
    const walk = (parent: string | null) => {
      for (const child of childFolders(tree, parent)) {
        rows.push({ kind: 'folder', id: child.id, parent });
        if (expanded.has(child.id)) walk(child.id);
      }
      for (const child of childItems(tree, parent)) rows.push({ kind: 'item', id: child.id, parent });
    };
    walk(null);
    return rows;
  }

  function go(next: NonNullable<Selection>) {
    onSelect(next);
    setFocusNext(next);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLUListElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    // Never while typing or choosing: fields keep their own arrow keys.
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const at = target.closest<HTMLElement>('[data-row]')?.dataset.row;
    if (!at || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const [kind, rowId] = at.split(':') as ['folder' | 'item', string];
    const rows = visibleRows();
    const index = rows.findIndex((row) => row.kind === kind && row.id === rowId);
    if (index < 0) return;
    const row = rows[index];
    // The page's writing direction (the root layout sets dir on <html>); a typed field's dir="auto" is not it.
    const dir = event.currentTarget.closest('[dir="rtl"], [dir="ltr"]')?.getAttribute('dir') ?? getComputedStyle(event.currentTarget).direction;
    const rtl = dir === 'rtl';
    // "Toward the folder" is the side the writing starts from.
    const toward = rtl ? 'ArrowRight' : 'ArrowLeft';
    event.preventDefault();

    if (event.key === 'ArrowDown') {
      const next = rows[index + 1];
      if (next) go({ kind: next.kind, id: next.id });
      return;
    }
    if (event.key === 'ArrowUp') {
      const previous = rows[index - 1];
      // The first item in a folder: ↑ stays, it does not climb out onto the folder.
      if (!previous || (row.kind === 'item' && row.parent && previous.kind === 'folder' && previous.id === row.parent)) return;
      go({ kind: previous.kind, id: previous.id });
      return;
    }
    if (event.key === toward) {
      // Close the folder this row is in (or this folder, when it is open) and return to it.
      const folderId = row.kind === 'folder' && expanded.has(row.id) ? row.id : row.parent;
      if (!folderId) return;
      if (expanded.has(folderId)) onToggleExpanded(folderId);
      go({ kind: 'folder', id: folderId });
      return;
    }
    // Away from the folder: open it and go to its first item.
    if (row.kind !== 'folder') return;
    const first = childItems(tree, row.id)[0] ?? childFolders(tree, row.id)[0];
    if (!expanded.has(row.id)) onToggleExpanded(row.id);
    if (first) go({ kind: 'parentId' in first ? 'folder' : 'item', id: first.id });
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
          <button type="button" aria-pressed={selected} data-row={`item:${row.id}`} onClick={() => onSelect({ kind: 'item', id: row.id })}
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
          <button type="button" aria-pressed={selected} data-row={`folder:${row.id}`} onClick={() => onSelect({ kind: 'folder', id: row.id })}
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

      <p id={`${id}-keys`} className="text-sm text-muted">{t('staging.tree.keysHint')}</p>
      <ul ref={list} className="space-y-0.5" onKeyDown={onKeyDown} data-tree-rows>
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
