/**
 * The staging workbench's tree, pure (no database, no network): what an item
 * inherits from the folders above it, and the edits an expert makes to the
 * arrangement. Every edit returns a new tree, or throws a StagingError naming
 * what it refused; `validateTree` checks the whole before a save.
 *
 * Inheritance, from the root down to the item:
 *   text      every non-empty note, root first, joined by a blank line
 *   tags      the union, root first, each once
 *   category  the closest one set (item, then its folder, then upward)
 *   excluded  the item or any folder above it; the stored flags below an
 *             excluded folder are kept, so including it again restores them
 */

export interface StagingFolder {
  id: string;
  parentId: string | null;
  name: string;
  sortOrder: number;
  noteText: string | null;
  category: string | null;
  tags: string[];
  excluded: boolean;
}

export interface StagingItem {
  id: string;
  folderId: string | null;
  label: string;
  sortOrder: number;
  noteText: string | null;
  category: string | null;
  tags: string[];
  excluded: boolean;
  publishedItemId?: string | null;
  publishStatus?: 'claimed' | 'published' | 'duplicate' | 'failed' | null;
}

export type CopyStatus = 'pending' | 'processing' | 'ready' | 'failed';

export interface StagingFile {
  id: string;
  itemId: string;
  role: 'media' | 'text';
  originalFileName: string;
  originalFolderPath: string;
  mimeType: string;
  sizeBytes: number | null;
  md5: string | null;
  sortOrder: number;
  storagePath: string | null;
  driveFileId: string | null;
  copyStatus: CopyStatus;
  copyError?: string | null;
}

export interface DraftTree {
  folders: StagingFolder[];
  items: StagingItem[];
  files: StagingFile[];
}

export type StagingErrorCode =
  | 'not_found' | 'cycle' | 'folder_not_empty' | 'bad_reorder' | 'merge_needs_two' | 'nothing_to_split'
  | 'item_without_files' | 'broken_tree' | 'too_deep' | 'bad_value';

export class StagingError extends Error {
  constructor(readonly code: StagingErrorCode, message: string = code) { super(message); }
}

/** As deep as a Drive import walks (walk.ts). */
export const MAX_TREE_DEPTH = 10;
export const NOTE_SEPARATOR = '\n\n';

const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));

/** The folders from the root down to `folderId` (inclusive). Throws on a cycle or a missing folder. */
export function ancestorChain(tree: Pick<DraftTree, 'folders'>, folderId: string | null): StagingFolder[] {
  const folders = byId(tree.folders);
  const chain: StagingFolder[] = [];
  const seen = new Set<string>();
  let at = folderId;
  while (at) {
    if (seen.has(at)) throw new StagingError('cycle');
    seen.add(at);
    const folder = folders.get(at);
    if (!folder) throw new StagingError('broken_tree', `folder ${at} is missing`);
    chain.unshift(folder);
    at = folder.parentId;
  }
  return chain;
}

export function joinNotes(notes: (string | null | undefined)[]): string | null {
  const parts = notes.map((n) => n?.trim()).filter((n): n is string => Boolean(n));
  return parts.length ? parts.join(NOTE_SEPARATOR) : null;
}

export function unionTags(lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list) {
      const tag = raw.trim();
      const key = tag.normalize('NFC').toLocaleLowerCase();
      if (!tag || seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

/**
 * A category value meaning "none: the AI reading decides" (stored in the same
 * text column; never published). Unlike leaving it empty, it stops a
 * category inherited from a folder above.
 */
export const AI_DECIDES = 'ai_decides';
/** The category a node really has: AI_DECIDES and empty both mean none. */
export const realCategory = (value: string | null | undefined): string | null => (value && value !== AI_DECIDES ? value : null);

export interface Effective {
  text: string | null;
  tags: string[];
  category: string | null;
  excluded: boolean;
  /** The virtual folder path, root first: "Levi/1950s/Weddings" (empty at the root). */
  folderPath: string;
}

/** What an item publishes with, from its own values and every folder above it. */
export function effectiveFor(tree: DraftTree, itemId: string): Effective {
  const item = tree.items.find((i) => i.id === itemId);
  if (!item) throw new StagingError('not_found', `item ${itemId}`);
  const chain = ancestorChain(tree, item.folderId);
  const nodes = [...chain, item];
  let category: string | null = null;
  for (const node of nodes) if (node.category) category = node.category;
  return {
    text: joinNotes(nodes.map((n) => n.noteText)),
    tags: unionTags(nodes.map((n) => n.tags)),
    // The closest one set wins; "AI decides" there means the item publishes with none.
    category: realCategory(category),
    excluded: nodes.some((n) => n.excluded),
    folderPath: chain.map((f) => f.name).join('/'),
  };
}

export function isEffectivelyExcluded(tree: DraftTree, itemId: string): boolean {
  return effectiveFor(tree, itemId).excluded;
}

// ── edits ──────────────────────────────────────────────────────────────────

export type TreeOperation =
  | { op: 'updateFolder'; id: string; name?: string; noteText?: string | null; category?: string | null; tags?: string[]; excluded?: boolean }
  | { op: 'updateItem'; id: string; label?: string; noteText?: string | null; category?: string | null; tags?: string[]; excluded?: boolean }
  | { op: 'createFolder'; id: string; parentId: string | null; name: string }
  | { op: 'deleteFolder'; id: string }
  | { op: 'moveFolder'; id: string; parentId: string | null; index?: number }
  | { op: 'moveItem'; id: string; folderId: string | null; index?: number }
  | { op: 'moveFile'; id: string; itemId: string; index?: number }
  | { op: 'reorder'; parentId: string | null; kind: 'folder' | 'item'; ids: string[] }
  | { op: 'mergeItems'; ids: string[]; label?: string; category?: string | null }
  | { op: 'splitItem'; id: string };

const clone = (tree: DraftTree): DraftTree => ({
  folders: tree.folders.map((f) => ({ ...f, tags: [...f.tags] })),
  items: tree.items.map((i) => ({ ...i, tags: [...i.tags] })),
  files: tree.files.map((f) => ({ ...f })),
});

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new StagingError('not_found', what);
  return value;
}

/** Renumbers a sibling list 0..n-1 in its current order, optionally moving `id` to `index`. */
function placeAmong<T extends { id: string; sortOrder: number }>(siblings: T[], id?: string, index?: number) {
  const ordered = [...siblings].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  if (id !== undefined) {
    const at = ordered.findIndex((s) => s.id === id);
    if (at >= 0) {
      const [moved] = ordered.splice(at, 1);
      const to = index === undefined ? ordered.length : Math.max(0, Math.min(index, ordered.length));
      ordered.splice(to, 0, moved);
    }
  }
  ordered.forEach((s, i) => { s.sortOrder = i; });
}

const folderChildren = (tree: DraftTree, parentId: string | null) => tree.folders.filter((f) => f.parentId === parentId);
const itemsIn = (tree: DraftTree, folderId: string | null) => tree.items.filter((i) => i.folderId === folderId);
const filesOf = (tree: DraftTree, itemId: string) => tree.files.filter((f) => f.itemId === itemId).sort((a, b) => a.sortOrder - b.sortOrder);

/** True when `candidate` is `folderId` or lies below it. */
export function isWithin(tree: Pick<DraftTree, 'folders'>, candidate: string | null, folderId: string): boolean {
  const folders = byId(tree.folders);
  const seen = new Set<string>();
  let at = candidate;
  while (at) {
    if (at === folderId) return true;
    if (seen.has(at)) return true;
    seen.add(at);
    at = folders.get(at)?.parentId ?? null;
  }
  return false;
}

function depthOf(tree: DraftTree, folderId: string | null): number {
  return ancestorChain(tree, folderId).length;
}

function subtreeHeight(tree: DraftTree, folderId: string): number {
  const below = folderChildren(tree, folderId);
  return 1 + (below.length ? Math.max(...below.map((f) => subtreeHeight(tree, f.id))) : 0);
}

export function applyOperation(input: DraftTree, operation: TreeOperation, newId: () => string = () => crypto.randomUUID()): DraftTree {
  const tree = clone(input);
  switch (operation.op) {
    case 'updateFolder': {
      const folder = need(tree.folders.find((f) => f.id === operation.id), `folder ${operation.id}`);
      if (operation.name !== undefined) folder.name = operation.name.trim();
      if (operation.noteText !== undefined) folder.noteText = operation.noteText?.trim() ? operation.noteText : null;
      if (operation.category !== undefined) folder.category = operation.category || null;
      if (operation.tags !== undefined) folder.tags = unionTags([operation.tags]);
      if (operation.excluded !== undefined) folder.excluded = operation.excluded;
      return tree;
    }
    case 'updateItem': {
      const item = need(tree.items.find((i) => i.id === operation.id), `item ${operation.id}`);
      if (operation.label !== undefined) item.label = operation.label.trim();
      if (operation.noteText !== undefined) item.noteText = operation.noteText?.trim() ? operation.noteText : null;
      if (operation.category !== undefined) item.category = operation.category || null;
      if (operation.tags !== undefined) item.tags = unionTags([operation.tags]);
      if (operation.excluded !== undefined) item.excluded = operation.excluded;
      return tree;
    }
    case 'createFolder': {
      if (tree.folders.some((f) => f.id === operation.id) || tree.items.some((i) => i.id === operation.id)) throw new StagingError('bad_value', 'id in use');
      if (operation.parentId !== null) need(tree.folders.find((f) => f.id === operation.parentId), `folder ${operation.parentId}`);
      if (depthOf(tree, operation.parentId) + 1 > MAX_TREE_DEPTH) throw new StagingError('too_deep');
      const siblings = folderChildren(tree, operation.parentId);
      tree.folders.push({ id: operation.id, parentId: operation.parentId, name: operation.name.trim(), sortOrder: siblings.length, noteText: null, category: null, tags: [], excluded: false });
      return tree;
    }
    case 'deleteFolder': {
      need(tree.folders.find((f) => f.id === operation.id), `folder ${operation.id}`);
      if (folderChildren(tree, operation.id).length || itemsIn(tree, operation.id).length) throw new StagingError('folder_not_empty');
      const parent = tree.folders.find((f) => f.id === operation.id)!.parentId;
      tree.folders = tree.folders.filter((f) => f.id !== operation.id);
      placeAmong(folderChildren(tree, parent));
      return tree;
    }
    case 'moveFolder': {
      const folder = need(tree.folders.find((f) => f.id === operation.id), `folder ${operation.id}`);
      if (operation.parentId !== null) need(tree.folders.find((f) => f.id === operation.parentId), `folder ${operation.parentId}`);
      // A folder cannot go into itself or anything below it.
      if (operation.parentId !== null && isWithin(tree, operation.parentId, folder.id)) throw new StagingError('cycle');
      if (depthOf(tree, operation.parentId) + subtreeHeight(tree, folder.id) > MAX_TREE_DEPTH) throw new StagingError('too_deep');
      const from = folder.parentId;
      folder.parentId = operation.parentId;
      folder.sortOrder = Number.MAX_SAFE_INTEGER;
      placeAmong(folderChildren(tree, operation.parentId), folder.id, operation.index);
      if (from !== operation.parentId) placeAmong(folderChildren(tree, from));
      return tree;
    }
    case 'moveItem': {
      const item = need(tree.items.find((i) => i.id === operation.id), `item ${operation.id}`);
      if (operation.folderId !== null) need(tree.folders.find((f) => f.id === operation.folderId), `folder ${operation.folderId}`);
      const from = item.folderId;
      item.folderId = operation.folderId;
      item.sortOrder = Number.MAX_SAFE_INTEGER;
      placeAmong(itemsIn(tree, operation.folderId), item.id, operation.index);
      if (from !== operation.folderId) placeAmong(itemsIn(tree, from));
      return tree;
    }
    case 'moveFile': {
      const file = need(tree.files.find((f) => f.id === operation.id), `file ${operation.id}`);
      need(tree.items.find((i) => i.id === operation.itemId), `item ${operation.itemId}`);
      const from = file.itemId;
      file.itemId = operation.itemId;
      file.sortOrder = Number.MAX_SAFE_INTEGER;
      placeAmong(filesOf(tree, operation.itemId), file.id, operation.index);
      if (from !== operation.itemId) {
        placeAmong(filesOf(tree, from));
        dropEmptyItem(tree, from);
      }
      return tree;
    }
    case 'reorder': {
      const siblings = operation.kind === 'folder' ? folderChildren(tree, operation.parentId) : itemsIn(tree, operation.parentId);
      const wanted = new Set(operation.ids);
      if (wanted.size !== operation.ids.length || siblings.length !== operation.ids.length || siblings.some((s) => !wanted.has(s.id))) {
        throw new StagingError('bad_reorder', 'the list must name every sibling exactly once');
      }
      const position = new Map(operation.ids.map((id, i) => [id, i]));
      for (const s of siblings) s.sortOrder = position.get(s.id)!;
      return tree;
    }
    case 'mergeItems': {
      const ids = [...new Set(operation.ids)];
      if (ids.length < 2) throw new StagingError('merge_needs_two');
      const items = ids.map((id) => need(tree.items.find((i) => i.id === id), `item ${id}`));
      const [target, ...others] = items;
      // Files keep their order: the target's pages, then each merged item's, in the order given.
      let order = filesOf(tree, target.id).length;
      for (const other of others) for (const file of filesOf(tree, other.id)) { file.itemId = target.id; file.sortOrder = order++; }
      // No text is dropped: every distinct note, in order.
      const notes: string[] = [];
      for (const item of items) {
        const note = item.noteText?.trim();
        if (note && !notes.includes(note)) notes.push(note);
      }
      target.noteText = notes.length ? notes.join(NOTE_SEPARATOR) : null;
      target.tags = unionTags(items.map((i) => i.tags));
      target.category = operation.category !== undefined ? operation.category || null : target.category ?? others.find((o) => o.category)?.category ?? null;
      if (operation.label?.trim()) target.label = operation.label.trim();
      target.excluded = items.every((i) => i.excluded);
      const removed = new Set(others.map((o) => o.id));
      const folders = new Set(others.map((o) => o.folderId));
      tree.items = tree.items.filter((i) => !removed.has(i.id));
      for (const folder of folders) placeAmong(itemsIn(tree, folder));
      return tree;
    }
    case 'splitItem': {
      const item = need(tree.items.find((i) => i.id === operation.id), `item ${operation.id}`);
      const media = filesOf(tree, item.id).filter((f) => f.role === 'media');
      if (media.length < 2) throw new StagingError('nothing_to_split');
      // The first page stays with the item, its note and its .txt; each other
      // page becomes an item of its own, named after its file, with the same
      // category, tags and exclusion.
      const siblings = itemsIn(tree, item.folderId).sort((a, b) => a.sortOrder - b.sortOrder);
      const created: StagingItem[] = media.slice(1).map((file) => {
        const id = newId();
        file.itemId = id;
        file.sortOrder = 0;
        return { id, folderId: item.folderId, label: stem(file.originalFileName), sortOrder: 0, noteText: null, category: item.category, tags: [...item.tags], excluded: item.excluded };
      });
      const at = siblings.findIndex((s) => s.id === item.id);
      siblings.splice(at + 1, 0, ...created);
      siblings.forEach((s, i) => { s.sortOrder = i; });
      tree.items.push(...created);
      placeAmong(filesOf(tree, item.id));
      return tree;
    }
  }
}

function dropEmptyItem(tree: DraftTree, itemId: string) {
  if (tree.files.some((f) => f.itemId === itemId)) return;
  const item = tree.items.find((i) => i.id === itemId);
  if (!item) return;
  tree.items = tree.items.filter((i) => i.id !== itemId);
  placeAmong(itemsIn(tree, item.folderId));
}

function stem(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{1,10}$/, '').trim() || name;
}

export function applyOperations(tree: DraftTree, operations: TreeOperation[], newId?: () => string): DraftTree {
  return operations.reduce((current, operation) => applyOperation(current, operation, newId), tree);
}

/** The whole tree is sound: every reference resolves, no cycles, not too deep, every item has a file. */
export function validateTree(tree: DraftTree): void {
  const folders = byId(tree.folders);
  const items = byId(tree.items);
  for (const folder of tree.folders) {
    if (folder.parentId !== null && !folders.has(folder.parentId)) throw new StagingError('broken_tree', `folder ${folder.id}`);
    if (ancestorChain(tree, folder.id).length > MAX_TREE_DEPTH) throw new StagingError('too_deep');
    if (!folder.name.trim()) throw new StagingError('bad_value', 'a folder needs a name');
  }
  for (const item of tree.items) {
    if (item.folderId !== null && !folders.has(item.folderId)) throw new StagingError('broken_tree', `item ${item.id}`);
    if (!item.label.trim()) throw new StagingError('bad_value', 'an item needs a label');
    if (!tree.files.some((f) => f.itemId === item.id)) throw new StagingError('item_without_files', item.id);
  }
  for (const file of tree.files) if (!items.has(file.itemId)) throw new StagingError('broken_tree', `file ${file.id}`);
}
