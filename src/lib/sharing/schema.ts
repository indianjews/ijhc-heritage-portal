import { z } from 'zod';

/** A new share link (0053): one item, a selection, or every owned item matching tags. Nothing else is accepted. */
const title = z.string().trim().max(120).optional().transform((value) => value || null);
export const MAX_SELECTION = 200;
export const MAX_TAG_FILTERS = 20;

export const CreateShareBody = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('single'), itemId: z.uuid(), title }).strict(),
  z.object({
    mode: z.literal('selection'), title,
    itemIds: z.array(z.uuid()).min(1).max(MAX_SELECTION).refine((ids) => new Set(ids).size === ids.length, 'duplicate'),
  }).strict(),
  z.object({
    mode: z.literal('tags'), title,
    tagFilters: z.array(z.string().trim().min(1).max(80)).min(1).max(MAX_TAG_FILTERS),
    tagMatchMode: z.enum(['and', 'or']).default('and'),
  }).strict(),
]);
export type CreateShareRequest = z.infer<typeof CreateShareBody>;

/** An administrator's change to an account's sharing (0053). */
export const AdminSharingBody = z.object({
  sharingBlocked: z.boolean().optional(),
  /** With a block: revoke every active link too (blocking alone already stops them resolving). */
  revokeLinks: z.boolean().optional(),
  unapprovedMode: z.enum(['disabled', 'temporary', 'permanent']).optional(),
  unapprovedExpiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
}).strict().refine((body) => body.sharingBlocked !== undefined || body.unapprovedMode !== undefined || body.revokeLinks, 'empty');

/** Temporary permission needs an end in the future, and at most a year away. */
export function expiryProblem(mode: string | undefined, expiresAt: string | null | undefined, now: Date): 'needed' | 'past' | 'too_far' | 'not_allowed' | null {
  if (mode === undefined) return expiresAt ? 'not_allowed' : null;
  if (mode !== 'temporary') return expiresAt ? 'not_allowed' : null;
  if (!expiresAt) return 'needed';
  const at = Date.parse(expiresAt);
  if (!Number.isFinite(at) || at <= now.getTime()) return 'past';
  if (at - now.getTime() > 366 * 24 * 60 * 60 * 1000) return 'too_far';
  return null;
}
