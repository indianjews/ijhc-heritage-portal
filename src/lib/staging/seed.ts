import { storageSafeName } from '@/lib/files/paths';
import { MAX_FILE_BYTES } from '@/lib/files/validate';
import { bulkFileAccepted } from '@/lib/items/bulk-upload';
import { MAX_SIDECAR_CHARS, groupArchiveFiles, mediaType, sidecarText } from '@/lib/upload/archive-pairing';
import { MAX_SIDECAR_BYTES, type ImportPlan, type SkippedFile } from '@/lib/gdrive/walk';
import { MAX_TREE_DEPTH, type DraftTree, type StagingFile, type StagingFolder, type StagingItem } from './tree';

/**
 * A new draft's starting arrangement, pure: virtual folders that mirror the
 * real ones, one item per group of the archive-upload naming rules
 * (`x__1.jpg` + `x__2.jpg` + `x.txt`), the .txt's text as the item's note, and
 * a staging path for every page (staging/{draftId}/…). Files that cannot be
 * staged are listed with the same reasons as the Drive check.
 */

/** Signing an upload URL per file is a request each: a local draft takes this many at most. */
export const MAX_LOCAL_FILES = 1000;

export interface LocalManifestFile {
  name: string;
  relativePath?: string;
  type: string;
  size: number;
  /** A .txt's text, read in the browser (the server never sees local files). */
  text?: string;
}

export interface Seed {
  tree: DraftTree;
  skipped: SkippedFile[];
}

export function stagingPath(draftId: string, id: string, fileName: string): string {
  return `staging/${draftId}/${id}-${storageSafeName(fileName)}`;
}

/** Folder of a relative path, without the file name (the browser matches signed uploads by it). */
export function folderPathOf(relativePath: string | undefined): string {
  const path = (relativePath ?? '').replace(/\\/g, '/');
  const cut = path.lastIndexOf('/');
  return cut > 0 ? path.slice(0, cut) : '';
}

/** Builds folders on demand for "a/b/c", returning the deepest folder's id (null for the root). */
function folderMaker(folders: StagingFolder[], newId: () => string) {
  const byPath = new Map<string, string>();
  return (path: string): string | null => {
    const parts = path.split('/').map((p) => p.trim()).filter(Boolean);
    let parent: string | null = null;
    let at = '';
    for (const name of parts) {
      at = at ? `${at}/${name}` : name;
      let id = byPath.get(at);
      if (!id) {
        id = newId();
        byPath.set(at, id);
        const siblings: number = folders.filter((f) => f.parentId === parent).length;
        folders.push({ id, parentId: parent, name, sortOrder: siblings, noteText: null, category: null, tags: [], excluded: false });
      }
      parent = id;
    }
    return parent;
  };
}

const depth = (path: string) => path.split('/').filter(Boolean).length;
const nextOrder = (items: StagingItem[], folderId: string | null) => items.filter((i) => i.folderId === folderId).length;

export function seedFromLocal(draftId: string, manifest: LocalManifestFile[], newId: () => string = () => crypto.randomUUID()): Seed {
  const skipped: SkippedFile[] = [];
  type Candidate = LocalManifestFile & { type: string };
  const candidates: Candidate[] = [];
  for (const file of manifest) {
    const folder = folderPathOf(file.relativePath);
    const skip = (reasonKey: SkippedFile['reasonKey']) => skipped.push({ path: folder, fileName: file.name, mimeType: file.type, sizeBytes: file.size, reasonKey });
    if (depth(folder) > MAX_TREE_DEPTH) { skip('too_deep'); continue; }
    if (/\.txt$/i.test(file.name)) {
      if (file.size > MAX_SIDECAR_BYTES || (file.text ?? '').length > MAX_SIDECAR_CHARS) { skip('too_large'); continue; }
      candidates.push({ ...file, type: 'text/plain' });
      continue;
    }
    const type = mediaType(file);
    if (!type || !bulkFileAccepted(type)) { skip('unsupported_type'); continue; }
    if (file.size > MAX_FILE_BYTES) { skip('too_large'); continue; }
    candidates.push({ ...file, type });
  }

  const grouping = groupArchiveFiles(candidates);
  for (const orphan of grouping.orphanTextFiles) {
    skipped.push({ path: folderPathOf(orphan.relativePath), fileName: orphan.name, mimeType: 'text/plain', sizeBytes: orphan.size, reasonKey: 'orphan_text' });
  }

  const folders: StagingFolder[] = [];
  const items: StagingItem[] = [];
  const files: StagingFile[] = [];
  const folderFor = folderMaker(folders, newId);
  for (const group of grouping.items) {
    const folderPath = folderPathOf(group.media[0].relativePath);
    const folderId = folderFor(folderPath);
    const itemId = newId();
    items.push({
      id: itemId, folderId, label: group.displayName, sortOrder: nextOrder(items, folderId),
      noteText: group.text?.text ? sidecarText(group.text.text) || null : null, category: null, tags: [], excluded: false,
    });
    group.media.forEach((media, index) => {
      const id = newId();
      files.push({
        id, itemId, role: 'media', originalFileName: media.name, originalFolderPath: folderPath, mimeType: media.type,
        sizeBytes: media.size, md5: null, sortOrder: index, storagePath: stagingPath(draftId, id, media.name),
        driveFileId: null, copyStatus: 'pending',
      });
    });
  }
  return { tree: { folders, items, files }, skipped };
}

/** From a Drive import plan (gdrive/walk.ts): pages are copied by the worker; a .txt is read by it into the note. */
export function seedFromDrivePlan(draftId: string, plan: ImportPlan, newId: () => string = () => crypto.randomUUID()): Seed {
  const folders: StagingFolder[] = [];
  const items: StagingItem[] = [];
  const files: StagingFile[] = [];
  const folderFor = folderMaker(folders, newId);
  for (const planned of plan.items) {
    const folderId = folderFor(planned.folderPath);
    const itemId = newId();
    items.push({ id: itemId, folderId, label: planned.name, sortOrder: nextOrder(items, folderId), noteText: null, category: null, tags: [], excluded: false });
    planned.media.forEach((media, index) => {
      const id = newId();
      files.push({
        id, itemId, role: 'media', originalFileName: media.name, originalFolderPath: media.folderPath, mimeType: media.type,
        sizeBytes: media.sizeBytes, md5: media.md5, sortOrder: index, storagePath: stagingPath(draftId, id, media.name),
        driveFileId: media.id, copyStatus: 'pending',
      });
    });
    if (planned.text) {
      files.push({
        id: newId(), itemId, role: 'text', originalFileName: planned.text.name, originalFolderPath: planned.text.folderPath,
        mimeType: 'text/plain', sizeBytes: planned.text.sizeBytes, md5: planned.text.md5, sortOrder: planned.media.length,
        storagePath: null, driveFileId: planned.text.id, copyStatus: 'pending',
      });
    }
  }
  return { tree: { folders, items, files }, skipped: plan.skipped };
}
