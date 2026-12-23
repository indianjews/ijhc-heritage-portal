import { z } from 'zod';
import { cardErrors } from '@/lib/items/bulk-upload';
import { MAX_LOCAL_FILES } from './seed';

/**
 * Request bodies of /api/staging/drafts/*, and the rule for when a draft's
 * batch answers are complete enough to publish. Client-safe (PR 2's screen
 * checks with the same rules).
 */

const id = z.string().uuid();
const name = z.string().trim().min(1).max(200);
const note = z.string().max(100_000).nullable();
const tags = z.array(z.string().trim().min(1).max(80)).max(100);
const category = z.string().trim().max(60).nullable();

/** The /archive-upload batch answers, possibly unfinished while the draft is worked on. */
export const DraftMetadata = z.object({
  period: z.string().trim().max(40).optional(),
  periodUnknown: z.boolean().optional(),
  creditRequired: z.boolean().nullable().optional(),
  collectorName: z.string().trim().max(200).optional(),
  consentVersion: z.string().trim().max(40).optional(),
}).strict();
export type DraftMetadata = z.infer<typeof DraftMetadata>;

/** What still stops a publish, as message keys (empty when the answers are complete). */
export function metadataErrors(metadata: DraftMetadata): string[] {
  const errors = Object.values(cardErrors({
    fileCount: 1, youtubeUrl: '', period: metadata.period ?? '', periodUnknown: metadata.periodUnknown ?? false,
    creditRequired: metadata.creditRequired ?? null, collectorName: metadata.collectorName ?? '',
  })) as string[];
  if (metadata.periodUnknown && metadata.period?.trim()) errors.push('bulk.err.periodBoth');
  if (!metadata.consentVersion?.trim()) errors.push('bulk.err.consent');
  return errors;
}

const LocalFile = z.object({
  name: z.string().min(1).max(1000),
  relativePath: z.string().max(2000).optional(),
  type: z.string().max(200),
  size: z.number().int().min(0),
  text: z.string().max(200_000).optional(),
}).strict();

export const CreateDraftBody = z.discriminatedUnion('source', [
  z.object({ source: z.literal('browser'), title: name, metadata: DraftMetadata.optional(), attributedUserId: z.uuid().nullable().optional(), files: z.array(LocalFile).min(1).max(MAX_LOCAL_FILES) }).strict(),
  z.object({ source: z.literal('google_drive'), url: z.string().trim().min(1).max(2048), title: name.optional(), metadata: DraftMetadata.optional(), attributedUserId: z.uuid().nullable().optional() }).strict(),
]);

export const TreeOperationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('updateFolder'), id, name: name.optional(), noteText: note.optional(), category: category.optional(), tags: tags.optional(), excluded: z.boolean().optional() }).strict(),
  z.object({ op: z.literal('updateItem'), id, label: z.string().trim().min(1).max(500).optional(), noteText: note.optional(), category: category.optional(), tags: tags.optional(), excluded: z.boolean().optional() }).strict(),
  z.object({ op: z.literal('createFolder'), id, parentId: id.nullable(), name }).strict(),
  z.object({ op: z.literal('deleteFolder'), id }).strict(),
  z.object({ op: z.literal('moveFolder'), id, parentId: id.nullable(), index: z.number().int().min(0).optional() }).strict(),
  z.object({ op: z.literal('moveItem'), id, folderId: id.nullable(), index: z.number().int().min(0).optional() }).strict(),
  z.object({ op: z.literal('moveFile'), id, itemId: id, index: z.number().int().min(0).optional() }).strict(),
  z.object({ op: z.literal('reorder'), parentId: id.nullable(), kind: z.enum(['folder', 'item']), ids: z.array(id).max(25_000) }).strict(),
  z.object({ op: z.literal('mergeItems'), ids: z.array(id).min(2).max(500), label: z.string().trim().max(500).optional(), category: category.optional() }).strict(),
  z.object({ op: z.literal('splitItem'), id }).strict(),
]);

export const PatchDraftBody = z.object({
  expectedVersion: z.number().int().min(1),
  title: name.optional(),
  metadata: DraftMetadata.optional(),
  /** The donor the draft is uploaded for (0052); null clears it, absent leaves it. */
  attributedUserId: z.uuid().nullable().optional(),
  operations: z.array(TreeOperationSchema).max(1000).optional(),
}).strict();

export const ConfirmBody = z.object({ fileIds: z.array(id).min(1).max(MAX_LOCAL_FILES) }).strict();
export const PublishBody = z.object({ expectedVersion: z.number().int().min(1) }).strict();
