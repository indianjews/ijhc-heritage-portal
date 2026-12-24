import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { readPages } from '@/lib/items/queries';
import { inspectDriveFolder } from '@/lib/gdrive/import';
import type { SkippedFile } from '@/lib/gdrive/walk';
import { seedFromDrivePlan, seedFromLocal, type LocalManifestFile } from './seed';
import type { DraftMetadata } from './schema';
import type { DraftTree, StagingFile, StagingFolder, StagingItem } from './tree';

/**
 * The staging drafts' reads and writes. Reads and saves run on the expert's
 * own session (RLS: is_volunteer(), 0051); creating a draft, recording copies,
 * Storage, deleting and publishing are the service role's, after the routes
 * checked the role. Nothing here is in /review or public: drafts are not items.
 */

export interface DraftRow {
  id: string;
  title: string;
  source: 'browser' | 'google_drive';
  status: 'draft' | 'publishing' | 'published' | 'failed';
  version: number;
  metadata: DraftMetadata;
  drive_folder_id: string | null;
  drive_skipped: SkippedFile[];
  published_batch_id: string | null;
  /** The donor the draft is uploaded for (0052); every published item takes it. */
  attributed_user_id?: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

type Db = Awaited<ReturnType<typeof createServerSupabase>> | ReturnType<typeof createAdminSupabase>;

// ── rows ⇄ tree ────────────────────────────────────────────────────────────
type Row = Record<string, unknown>;
const folderFrom = (r: Row): StagingFolder => ({
  id: r.id as string, parentId: (r.parent_id as string | null) ?? null, name: r.name as string, sortOrder: r.sort_order as number,
  noteText: (r.note_text as string | null) ?? null, category: (r.category as string | null) ?? null, tags: (r.tags as string[]) ?? [], excluded: Boolean(r.excluded),
});
const itemFrom = (r: Row): StagingItem => ({
  id: r.id as string, folderId: (r.folder_id as string | null) ?? null, label: r.label as string, sortOrder: r.sort_order as number,
  noteText: (r.note_text as string | null) ?? null, category: (r.category as string | null) ?? null, tags: (r.tags as string[]) ?? [], excluded: Boolean(r.excluded),
  publishedItemId: (r.published_item_id as string | null) ?? null, publishStatus: (r.publish_status as StagingItem['publishStatus']) ?? null,
});
const fileFrom = (r: Row): StagingFile => ({
  id: r.id as string, itemId: r.item_id as string, role: r.role as 'media' | 'text', originalFileName: r.original_file_name as string,
  originalFolderPath: (r.original_folder_path as string) ?? '', mimeType: r.mime_type as string, sizeBytes: (r.size_bytes as number | null) ?? null,
  md5: (r.md5_checksum as string | null) ?? null, sortOrder: r.sort_order as number, storagePath: (r.storage_path as string | null) ?? null,
  driveFileId: (r.drive_file_id as string | null) ?? null, copyStatus: r.copy_status as StagingFile['copyStatus'], copyError: (r.copy_error as string | null) ?? null,
});

const folderRow = (draftId: string, f: StagingFolder) => ({
  id: f.id, draft_id: draftId, parent_id: f.parentId, name: f.name, sort_order: f.sortOrder, note_text: f.noteText, category: f.category, tags: f.tags, excluded: f.excluded,
});
const itemRow = (draftId: string, i: StagingItem) => ({
  id: i.id, draft_id: draftId, folder_id: i.folderId, label: i.label, sort_order: i.sortOrder, note_text: i.noteText, category: i.category, tags: i.tags, excluded: i.excluded,
});
const fileRow = (draftId: string, f: StagingFile) => ({
  id: f.id, draft_id: draftId, item_id: f.itemId, role: f.role, original_file_name: f.originalFileName, original_folder_path: f.originalFolderPath,
  mime_type: f.mimeType, size_bytes: f.sizeBytes, md5_checksum: f.md5, sort_order: f.sortOrder, storage_path: f.storagePath,
  drive_file_id: f.driveFileId, copy_status: f.copyStatus,
});

export async function loadDraft(db: Db, draftId: string): Promise<{ draft: DraftRow; tree: DraftTree } | null> {
  const { data: draft, error } = await db.from('staging_drafts').select('*').eq('id', draftId).maybeSingle();
  if (error) throw error;
  if (!draft) return null;
  const [folders, items, files] = await Promise.all([
    readPages((from, to) => db.from('staging_folders').select('*').eq('draft_id', draftId).order('id').range(from, to)),
    readPages((from, to) => db.from('staging_items').select('*').eq('draft_id', draftId).order('id').range(from, to)),
    readPages((from, to) => db.from('staging_files').select('*').eq('draft_id', draftId).order('id').range(from, to)),
  ]);
  return {
    draft: draft as DraftRow,
    tree: { folders: (folders as Row[]).map(folderFrom), items: (items as Row[]).map(itemFrom), files: (files as Row[]).map(fileFrom) },
  };
}

async function insertTree(draftId: string, tree: DraftTree) {
  const admin = createAdminSupabase();
  // Parents before children: the folder keys are deferred only within one statement's transaction.
  const ordered: StagingFolder[] = [];
  const placed = new Set<string | null>([null]);
  let pending = [...tree.folders];
  while (pending.length) {
    const ready = pending.filter((f) => placed.has(f.parentId));
    if (!ready.length) throw new Error('staging seed: folder tree is not rooted');
    for (const f of ready) { ordered.push(f); placed.add(f.id); }
    pending = pending.filter((f) => !placed.has(f.id));
  }
  const chunks = async (table: string, rows: Row[]) => {
    for (let at = 0; at < rows.length; at += 500) {
      const { error } = await admin.from(table).insert(rows.slice(at, at + 500));
      if (error) throw error;
    }
  };
  await chunks('staging_folders', ordered.map((f) => folderRow(draftId, f)));
  await chunks('staging_items', tree.items.map((i) => itemRow(draftId, i)));
  await chunks('staging_files', tree.files.map((f) => fileRow(draftId, f)));
}

async function insertDraft(row: Partial<DraftRow> & { id: string; title: string; source: DraftRow['source']; created_by: string }) {
  const { error } = await createAdminSupabase().from('staging_drafts').insert({ ...row, updated_by: row.created_by });
  if (error) throw error;
}

/** Deletes a half-made draft and anything it put in Storage. */
async function discard(draftId: string) {
  await removeStagingObjects(draftId).catch(() => undefined);
  await createAdminSupabase().from('staging_drafts').delete().eq('id', draftId);
}

/** One signed upload; the original name and folder let the browser match it to the file it holds. */
export interface SignedUpload { fileId: string; path: string; token: string; fileName: string; folderPath: string }

/**
 * A draft from files on the expert's computer. The files go straight from the
 * browser to Storage (staging/{draft}/…) by signed upload, never through the
 * app (Vercel's request size limit); confirmFiles then checks each arrived.
 */
export async function createLocalDraft(input: { title: string; metadata?: DraftMetadata; files: LocalManifestFile[]; createdBy: string; attributedUserId?: string | null }) {
  const draftId = crypto.randomUUID();
  const seed = seedFromLocal(draftId, input.files);
  if (!seed.tree.items.length) return { draftId: null, uploads: [], skipped: seed.skipped };
  await insertDraft({ id: draftId, title: input.title, source: 'browser', metadata: input.metadata ?? {}, created_by: input.createdBy, ...(input.attributedUserId ? { attributed_user_id: input.attributedUserId } : {}) });
  try {
    await insertTree(draftId, seed.tree);
    const bucket = createAdminSupabase().storage.from('heritage');
    const media = seed.tree.files.filter((f) => f.role === 'media');
    const uploads: SignedUpload[] = [];
    for (let at = 0; at < media.length; at += 10) {
      const signed = await Promise.all(media.slice(at, at + 10).map(async (file) => {
        const { data, error } = await bucket.createSignedUploadUrl(file.storagePath!);
        if (error || !data) throw error ?? new Error('could not sign a staging upload');
        return { fileId: file.id, path: file.storagePath!, token: data.token, fileName: file.originalFileName, folderPath: file.originalFolderPath };
      }));
      uploads.push(...signed);
    }
    return { draftId, uploads, skipped: seed.skipped };
  } catch (error) {
    await discard(draftId);
    throw error;
  }
}

/**
 * A draft from a shared Drive folder: walked again here (never a list from the
 * browser), arranged at once, and its files copied into Storage in the
 * background by /api/cron/process-gdrive-import, so changes to the Drive
 * folder later cannot break the draft.
 */
export async function createDriveDraft(input: { url: string; title?: string; metadata?: DraftMetadata; createdBy: string; attributedUserId?: string | null }) {
  const plan = await inspectDriveFolder(input.url);
  const draftId = crypto.randomUUID();
  const seed = seedFromDrivePlan(draftId, plan);
  if (!seed.tree.items.length) return { draftId: null, skipped: seed.skipped, files: 0 };
  await insertDraft({
    id: draftId, title: (input.title?.trim() || plan.rootName).slice(0, 200) || 'Google Drive', source: 'google_drive',
    metadata: input.metadata ?? {}, drive_folder_id: plan.folderId, drive_skipped: plan.skipped, created_by: input.createdBy,
    ...(input.attributedUserId ? { attributed_user_id: input.attributedUserId } : {}),
  });
  try {
    await insertTree(draftId, seed.tree);
  } catch (error) {
    await discard(draftId);
    throw error;
  }
  return { draftId, skipped: seed.skipped, files: seed.tree.files.length };
}

/** Checks each local upload arrived whole: `ready`, or `failed` with the reason. */
export async function confirmFiles(draftId: string, fileIds: string[]) {
  const admin = createAdminSupabase();
  const { data, error } = await admin.from('staging_files').select('id, storage_path, size_bytes, copy_status, drive_file_id, role')
    .eq('draft_id', draftId).in('id', fileIds);
  if (error) throw error;
  const result = { ready: 0, failed: 0, ignored: fileIds.length - (data ?? []).length };
  for (const row of (data ?? []) as Row[]) {
    if (row.drive_file_id || row.role !== 'media' || row.copy_status === 'ready') { result.ignored += 1; continue; }
    const path = row.storage_path as string;
    const cut = path.lastIndexOf('/');
    const { data: found, error: listError } = await admin.storage.from('heritage').list(path.slice(0, cut), { search: path.slice(cut + 1), limit: 10 });
    if (listError) throw listError;
    const object = (found ?? []).find((o) => o.name === path.slice(cut + 1));
    const size = Number((object?.metadata as { size?: number } | undefined)?.size);
    const ok = object && (row.size_bytes == null || size === Number(row.size_bytes));
    const update = ok
      ? { copy_status: 'ready', copy_error: null, last_attempt_at: new Date().toISOString() }
      : { copy_status: 'failed', copy_error: object ? 'size_mismatch' : 'upload_missing', last_attempt_at: new Date().toISOString() };
    const { error: updateError } = await admin.from('staging_files').update(update).eq('id', row.id as string);
    if (updateError) throw updateError;
    if (ok) result.ready += 1; else result.failed += 1;
  }
  return result;
}

/** One save, on the expert's session. Null when the version moved on (someone else saved first). */
export async function saveDraft(draftId: string, expectedVersion: number, title: string | undefined, metadata: DraftMetadata | undefined, tree: DraftTree): Promise<number | null> {
  const db = await createServerSupabase();
  const { data, error } = await db.rpc('staging_save_draft', {
    p_draft: draftId, p_expected: expectedVersion, p_title: title ?? null, p_metadata: metadata ?? null,
    p_folders: tree.folders.map((f) => folderRow(draftId, f)),
    p_items: tree.items.map((i) => itemRow(draftId, i)),
    p_files: tree.files.map((f) => ({ id: f.id, item_id: f.itemId, sort_order: f.sortOrder })),
  });
  if (error) throw error;
  return (data as number | null) ?? null;
}

/** Sets or clears the donor a draft is uploaded for (0052). Called after a save that passed its version check. */
export async function setDraftAttribution(draftId: string, attributedUserId: string | null): Promise<void> {
  const { error } = await createAdminSupabase().from('staging_drafts').update({ attributed_user_id: attributedUserId }).eq('id', draftId).eq('status', 'draft');
  if (error) throw error;
}

/** Every object under staging/{draftId}/, removed. */
export async function removeStagingObjects(draftId: string): Promise<number> {
  const bucket = createAdminSupabase().storage.from('heritage');
  const prefix = `staging/${draftId}`;
  let removed = 0;
  for (;;) {
    const { data, error } = await bucket.list(prefix, { limit: 1000 });
    if (error) throw error;
    const names = (data ?? []).filter((o) => o.id !== null || o.metadata).map((o) => `${prefix}/${o.name}`);
    if (!names.length) return removed;
    const { error: removeError } = await bucket.remove(names);
    if (removeError) throw removeError;
    removed += names.length;
  }
}

export async function deleteDraft(draftId: string): Promise<{ removedObjects: number }> {
  const removedObjects = await removeStagingObjects(draftId);
  const { error } = await createAdminSupabase().from('staging_drafts').delete().eq('id', draftId);
  if (error) throw error;
  return { removedObjects };
}

/** A short-lived URL for a staged page, from Storage only (never Drive). */
export async function previewUrl(path: string, seconds = 300): Promise<string> {
  const { data, error } = await createAdminSupabase().storage.from('heritage').createSignedUrl(path, seconds);
  if (error || !data) throw error ?? new Error('could not sign a preview');
  return data.signedUrl;
}

/** Drive files left out at inspection, then files that failed to reach Storage. */
export function reportRows(draft: DraftRow, tree: DraftTree): { path: string; fileName: string; reasonKey: string }[] {
  return [
    ...(draft.drive_skipped ?? []).map((s) => ({ path: s.path, fileName: s.fileName, reasonKey: s.reasonKey })),
    ...tree.files.filter((f) => f.copyStatus === 'failed').map((f) => ({ path: f.originalFolderPath, fileName: f.originalFileName, reasonKey: f.copyError || 'drive_temporary' })),
  ];
}

export interface DraftSummary {
  id: string; title: string; source: DraftRow['source']; status: DraftRow['status']; version: number;
  folders: number; items: number; copies: { ready: number; pending: number; failed: number };
  createdBy: { id: string | null; name: string | null }; updatedBy: { id: string | null; name: string | null };
  updatedAt: string; driveSkippedCount: number;
}

/**
 * Drafts with counts, as the caller's session sees them (RLS: staff every
 * draft, a permitted uploader only their own — 0058). `createdBy` narrows to
 * one person's drafts (My Space shows the caller's own, staff included).
 */
/** Who created a draft (service role), for routes that act before loading it; null when there is no such draft. */
export async function draftCreator(draftId: string): Promise<Pick<DraftRow, 'created_by'> | null> {
  const { data, error } = await createAdminSupabase().from('staging_drafts').select('created_by').eq('id', draftId).maybeSingle();
  if (error) throw error;
  return (data as Pick<DraftRow, 'created_by'> | null) ?? null;
}

export async function listDrafts(options: { createdBy?: string } = {}): Promise<DraftSummary[]> {
  const db = await createServerSupabase();
  const drafts = (await readPages((from, to) => {
    let query = db.from('staging_drafts').select('*');
    if (options.createdBy) query = query.eq('created_by', options.createdBy);
    return query.order('updated_at', { ascending: false }).order('id').range(from, to);
  })) as DraftRow[];
  if (!drafts.length) return [];
  const ids = drafts.map((d) => d.id);
  const counts = new Map(ids.map((id) => [id, { folders: 0, items: 0, ready: 0, pending: 0, failed: 0 }]));
  for (let at = 0; at < ids.length; at += 50) {
    const slice = ids.slice(at, at + 50);
    const [folders, items, files] = await Promise.all([
      readPages((from, to) => db.from('staging_folders').select('draft_id').in('draft_id', slice).order('id').range(from, to)),
      readPages((from, to) => db.from('staging_items').select('draft_id').in('draft_id', slice).order('id').range(from, to)),
      readPages((from, to) => db.from('staging_files').select('draft_id, copy_status').in('draft_id', slice).order('id').range(from, to)),
    ]);
    for (const f of folders as Row[]) counts.get(f.draft_id as string)!.folders += 1;
    for (const i of items as Row[]) counts.get(i.draft_id as string)!.items += 1;
    for (const f of files as Row[]) {
      const c = counts.get(f.draft_id as string)!;
      if (f.copy_status === 'ready') c.ready += 1;
      else if (f.copy_status === 'failed') c.failed += 1;
      else c.pending += 1;
    }
  }
  const people = await peopleNames(db, drafts.flatMap((d) => [d.created_by, d.updated_by]));
  return drafts.map((d) => {
    const c = counts.get(d.id)!;
    return {
      id: d.id, title: d.title, source: d.source, status: d.status, version: d.version,
      folders: c.folders, items: c.items, copies: { ready: c.ready, pending: c.pending, failed: c.failed },
      createdBy: { id: d.created_by, name: people.get(d.created_by ?? '') ?? null },
      updatedBy: { id: d.updated_by, name: people.get(d.updated_by ?? '') ?? null },
      updatedAt: d.updated_at, driveSkippedCount: (d.drive_skipped ?? []).length,
    };
  });
}

export async function peopleNames(db: Db, ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (!unique.length) return names;
  const { data, error } = await db.from('profiles').select('id, full_name, email').in('id', unique);
  if (error) throw error;
  for (const p of (data ?? []) as Row[]) names.set(p.id as string, ((p.full_name as string | null) || (p.email as string)) ?? '');
  return names;
}
