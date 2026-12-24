/**
 * What the workbench shows, computed from the pure engine (tree.ts) so the
 * screen and a publish can never disagree. Pure and client-safe.
 */
import { AI_DECIDES, ancestorChain, effectiveFor, joinNotes, realCategory, unionTags, type DraftTree, type StagingFile, type StagingFolder } from './tree';

export type Selection = { kind: 'folder' | 'item'; id: string } | null;

export interface NodeEffective {
  text: string | null;
  tags: string[];
  category: string | null;
  /** The closest setting is "None (AI will decide)": no category is published, the AI reading suggests one. */
  aiDecides: boolean;
  /** Where the category comes from: this node, a folder above it (its name), or nowhere. */
  categoryFrom: { kind: 'self' } | { kind: 'folder'; name: string } | null;
  excluded: boolean;
  /** The folder whose exclusion excludes this node, when it is not excluded itself. */
  excludedBy: string | null;
  /** Folder names from the root down to (and including) a selected folder; for an item, to its folder. */
  path: string[];
}

/** The effective values of a folder or an item, with their sources. */
export function nodeEffective(tree: DraftTree, selection: NonNullable<Selection>): NodeEffective {
  if (selection.kind === 'item') {
    const item = tree.items.find((i) => i.id === selection.id)!;
    const chain = ancestorChain(tree, item.folderId);
    const effective = effectiveFor(tree, item.id);
    return {
      ...effective,
      aiDecides: closestSetting([...chain, item]) === AI_DECIDES,
      categoryFrom: item.category ? { kind: 'self' } : closestCategoryFolder(chain),
      excludedBy: item.excluded ? null : chain.find((f) => f.excluded)?.name ?? null,
      path: chain.map((f) => f.name),
    };
  }
  const chain = ancestorChain(tree, selection.id);
  const self = chain[chain.length - 1];
  const above = chain.slice(0, -1);
  const setting = closestSetting(chain);
  return {
    text: joinNotes(chain.map((f) => f.noteText)),
    tags: unionTags(chain.map((f) => f.tags)),
    category: realCategory(setting),
    aiDecides: setting === AI_DECIDES,
    categoryFrom: self.category ? { kind: 'self' } : closestCategoryFolder(above),
    excluded: chain.some((f) => f.excluded),
    excludedBy: self.excluded ? null : above.find((f) => f.excluded)?.name ?? null,
    path: chain.map((f) => f.name),
  };
}

/** The closest category setting, a real category or AI_DECIDES; null when nothing is set. */
function closestSetting(nodes: { category: string | null }[]): string | null {
  for (let i = nodes.length - 1; i >= 0; i--) if (nodes[i].category) return nodes[i].category;
  return null;
}

/**
 * What the empty choice ("inherit") would give the selected node: the setting
 * of the closest folder above it, with that folder's name; null when nothing
 * above sets one.
 */
export function inheritedCategory(tree: DraftTree, selection: NonNullable<Selection>): { category: string | null; aiDecides: boolean; from: string } | null {
  const parentId = selection.kind === 'item'
    ? tree.items.find((i) => i.id === selection.id)?.folderId ?? null
    : tree.folders.find((f) => f.id === selection.id)?.parentId ?? null;
  const chain = parentId ? ancestorChain(tree, parentId) : [];
  for (let i = chain.length - 1; i >= 0; i--) {
    const value = chain[i].category;
    if (value) return { category: realCategory(value), aiDecides: value === AI_DECIDES, from: chain[i].name };
  }
  return null;
}

function closestCategoryFolder(chain: StagingFolder[]): NodeEffective['categoryFrom'] {
  for (let i = chain.length - 1; i >= 0; i--) if (chain[i].category) return { kind: 'folder', name: chain[i].name };
  return null;
}

export const isCopying = (file: StagingFile) => file.copyStatus === 'pending' || file.copyStatus === 'processing';

export function pagesOf(tree: DraftTree, itemId: string): StagingFile[] {
  return tree.files.filter((f) => f.itemId === itemId && f.role === 'media').sort((a, b) => a.sortOrder - b.sortOrder);
}

export function childFolders(tree: DraftTree, parentId: string | null) {
  return tree.folders.filter((f) => f.parentId === parentId).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

export function childItems(tree: DraftTree, folderId: string | null) {
  return tree.items.filter((i) => i.folderId === folderId).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
}

/** Everything below a folder (recursively): subfolders, items included/excluded, files copying/failed. */
export function folderCounts(tree: DraftTree, folderId: string) {
  const below = new Set<string>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of tree.folders) if (f.parentId && below.has(f.parentId) && !below.has(f.id)) { below.add(f.id); grew = true; }
  }
  const items = tree.items.filter((i) => i.folderId && below.has(i.folderId));
  const ids = new Set(items.map((i) => i.id));
  const files = tree.files.filter((f) => ids.has(f.itemId));
  const excluded = items.filter((i) => effectiveFor(tree, i.id).excluded).length;
  return {
    subfolders: below.size - 1,
    included: items.length - excluded,
    excluded,
    copying: files.filter(isCopying).length,
    failed: files.filter((f) => f.copyStatus === 'failed').length,
  };
}

/** The draft's items that would publish, and those that would be skipped. */
export function publishSummary(tree: DraftTree) {
  const included = tree.items.filter((i) => !effectiveFor(tree, i.id).excluded);
  const ids = new Set(included.map((i) => i.id));
  return {
    included: included.length,
    excluded: tree.items.length - included.length,
    copying: tree.files.filter((f) => ids.has(f.itemId) && isCopying(f)).length,
  };
}

/** Folder options for a move: every folder with its depth, and whether it may receive `moving`. */
export function moveTargets(tree: DraftTree, moving: NonNullable<Selection>) {
  const out: { id: string | null; name: string; depth: number; allowed: boolean }[] = [{ id: null, name: '', depth: 0, allowed: true }];
  const walk = (parentId: string | null, depth: number) => {
    for (const folder of childFolders(tree, parentId)) {
      // A folder cannot go into itself or anything below it.
      const blocked = moving.kind === 'folder' && (folder.id === moving.id || ancestorChain(tree, folder.id).some((a) => a.id === moving.id));
      out.push({ id: folder.id, name: folder.name, depth: depth + 1, allowed: !blocked });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
