import { MAX_FILE_BYTES } from '@/lib/files/validate';
import { bulkFileAccepted } from '@/lib/items/bulk-upload';
import { groupArchiveFiles, mediaType } from '@/lib/upload/archive-pairing';

/**
 * Reading a shared Google Drive folder into an import plan. Pure: the Drive
 * calls come in through a `DriveLister` (client.ts in production, a fake in
 * tests), so nothing here touches the network.
 *
 * The plan uses the same naming rules as /archive-upload (archive-pairing.ts):
 * `x__1.jpg`, `x__2.jpg` and `x.txt` in one folder are one item.
 */

export const DRIVE_FOLDER = 'application/vnd.google-apps.folder';
export const DRIVE_SHORTCUT = 'application/vnd.google-apps.shortcut';
/** A .txt description is read whole into the item; this is plenty for a transcription. */
export const MAX_SIDECAR_BYTES = 512 * 1024;
export const MAX_FOLDER_DEPTH = 10;
/** A walk stops here and says so, rather than listing without end. */
export const MAX_DRIVE_ENTRIES = 25_000;

export interface DriveEntry {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  md5Checksum?: string;
}

export interface DriveLister {
  /** The folder itself (name, type). Throws DriveAccessError when it cannot be read. */
  folder(id: string): Promise<DriveEntry>;
  /** One page of a folder's children. */
  children(folderId: string, pageToken?: string): Promise<{ files: DriveEntry[]; nextPageToken?: string }>;
}

export type DriveAccessCode = 'not_shared' | 'not_found' | 'not_a_folder' | 'unavailable' | 'too_many_files';

export class DriveAccessError extends Error {
  constructor(readonly code: DriveAccessCode, message: string = code) { super(message); }
}

export const SKIP_REASONS = ['google_workspace_doc', 'unsupported_type', 'too_large', 'inaccessible_or_shortcut', 'too_deep', 'orphan_text'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export interface SkippedFile {
  path: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number | null;
  reasonKey: SkipReason;
}

export interface WalkedFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number | null;
  md5: string | null;
  /** Folder path from the shared folder down, its own name first: "Collection/1950s/Weddings". */
  folderPath: string;
}

export interface Walk {
  rootName: string;
  files: WalkedFile[];
  /** Entries the walk itself could not go into (shortcuts, folders too deep or unreadable). */
  skipped: SkippedFile[];
}

const join = (path: string, name: string) => (path ? `${path}/${name}` : name);
const sizeOf = (entry: DriveEntry) => (entry.size !== undefined && /^\d+$/.test(entry.size) ? Number(entry.size) : null);

/**
 * Every file under the folder, breadth first, with its folder path. Folders
 * are visited once each (a folder reachable twice is not walked twice) and no
 * deeper than MAX_FOLDER_DEPTH. Shortcuts are never followed: they can point
 * anywhere, including back up the tree.
 */
export async function walkDriveFolder(rootId: string, lister: DriveLister, options: { maxDepth?: number; maxEntries?: number } = {}): Promise<Walk> {
  const maxDepth = options.maxDepth ?? MAX_FOLDER_DEPTH;
  const maxEntries = options.maxEntries ?? MAX_DRIVE_ENTRIES;
  const root = await lister.folder(rootId);
  if (root.mimeType !== DRIVE_FOLDER) throw new DriveAccessError('not_a_folder');

  const files: WalkedFile[] = [];
  const skipped: SkippedFile[] = [];
  const visited = new Set<string>([rootId]);
  const queue: { id: string; path: string; depth: number }[] = [{ id: rootId, path: root.name, depth: 0 }];
  let seen = 0;

  while (queue.length) {
    const folder = queue.shift()!;
    let token: string | undefined;
    do {
      let page: { files: DriveEntry[]; nextPageToken?: string };
      try {
        page = await lister.children(folder.id, token);
      } catch (error) {
        // The shared folder itself was readable (checked above); a subfolder that
        // is not is reported and the walk goes on.
        if (folder.id === rootId) throw error;
        const cut = folder.path.lastIndexOf('/');
        skipped.push({ path: folder.path.slice(0, Math.max(cut, 0)), fileName: folder.path.slice(cut + 1), mimeType: DRIVE_FOLDER, sizeBytes: null, reasonKey: 'inaccessible_or_shortcut' });
        break;
      }
      for (const entry of page.files) {
        if (++seen > maxEntries) throw new DriveAccessError('too_many_files');
        if (entry.mimeType === DRIVE_FOLDER) {
          if (visited.has(entry.id)) continue;
          visited.add(entry.id);
          if (folder.depth + 1 > maxDepth) {
            skipped.push({ path: folder.path, fileName: entry.name, mimeType: entry.mimeType, sizeBytes: null, reasonKey: 'too_deep' });
            continue;
          }
          queue.push({ id: entry.id, path: join(folder.path, entry.name), depth: folder.depth + 1 });
        } else if (entry.mimeType === DRIVE_SHORTCUT) {
          skipped.push({ path: folder.path, fileName: entry.name, mimeType: entry.mimeType, sizeBytes: null, reasonKey: 'inaccessible_or_shortcut' });
        } else {
          files.push({ id: entry.id, name: entry.name, mimeType: entry.mimeType, sizeBytes: sizeOf(entry), md5: entry.md5Checksum ?? null, folderPath: folder.path });
        }
      }
      token = page.nextPageToken;
    } while (token);
  }
  return { rootName: root.name, files, skipped };
}

/** One archive item to be created from Drive: its media in page order, and its .txt if any. */
export interface PlannedItem {
  key: string;
  name: string;
  folderPath: string;
  media: (WalkedFile & { type: string })[];
  text: WalkedFile | null;
}

export interface ImportPlan {
  rootName: string;
  items: PlannedItem[];
  skipped: SkippedFile[];
  summary: { items: number; files: number; bytes: number; skipped: number };
}

/** Why a file cannot be imported, or null with the type it will be stored as. */
export function classifyDriveFile(file: WalkedFile): { reason: SkipReason } | { type: string; text: boolean } {
  if (file.mimeType.startsWith('application/vnd.google-apps.')) return { reason: 'google_workspace_doc' };
  if (file.sizeBytes === null) return { reason: 'inaccessible_or_shortcut' };
  if (/\.txt$/i.test(file.name)) return file.sizeBytes > MAX_SIDECAR_BYTES ? { reason: 'too_large' } : { type: 'text/plain', text: true };
  // Drive's own type first; by extension when Drive only says "octet-stream".
  const type = bulkFileAccepted(file.mimeType) ? file.mimeType : mediaType({ name: file.name, type: '' });
  if (!type || !bulkFileAccepted(type)) return { reason: 'unsupported_type' };
  if (file.sizeBytes > MAX_FILE_BYTES) return { reason: 'too_large' };
  return { type, text: false };
}

/** The import plan for a walk: items to create, and every file left out with its reason. */
export function planDriveImport(walk: Walk): ImportPlan {
  const skipped: SkippedFile[] = [...walk.skipped];
  const candidates: (WalkedFile & { type: string; relativePath: string })[] = [];
  for (const file of walk.files) {
    const verdict = classifyDriveFile(file);
    if ('reason' in verdict) {
      skipped.push({ path: file.folderPath, fileName: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes, reasonKey: verdict.reason });
    } else {
      candidates.push({ ...file, type: verdict.type, relativePath: join(file.folderPath, file.name) });
    }
  }
  const grouping = groupArchiveFiles(candidates);
  for (const orphan of grouping.orphanTextFiles) {
    skipped.push({ path: orphan.folderPath, fileName: orphan.name, mimeType: orphan.mimeType, sizeBytes: orphan.sizeBytes, reasonKey: 'orphan_text' });
  }
  const items: PlannedItem[] = grouping.items.map((group) => ({
    key: group.key,
    name: group.displayName,
    folderPath: group.media[0].folderPath,
    media: group.media.map((file) => ({ id: file.id, name: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes, md5: file.md5, folderPath: file.folderPath, type: file.type })),
    text: group.text ? { id: group.text.id, name: group.text.name, mimeType: group.text.mimeType, sizeBytes: group.text.sizeBytes, md5: group.text.md5, folderPath: group.text.folderPath } : null,
  }));
  const imported = items.flatMap((item) => [...item.media, ...(item.text ? [item.text] : [])]);
  return {
    rootName: walk.rootName,
    items,
    skipped,
    summary: { items: items.length, files: imported.length, bytes: imported.reduce((n, f) => n + (f.sizeBytes ?? 0), 0), skipped: skipped.length },
  };
}
