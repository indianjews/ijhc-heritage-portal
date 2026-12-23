import { z } from 'zod';
import { COMMUNITY_ORDER } from '@/lib/communities';
import type { Community } from '@/lib/types';

/**
 * What a contributor may do to their own item while it is still pending
 * (0052, "My Personal Space"). Two separate things, never mixed in one call:
 *
 *  - `edit`: the words they gave it — title, notes, period, place, community
 *    and their own tag suggestions (kept as proposals, `contributor_keywords`,
 *    as at upload: only experts add vocabulary terms). The category is the
 *    expert's cataloguing decision and stays theirs. Files, status and
 *    attribution are not in the schema at all: `.strict()` refuses any other key.
 *  - `deleteRequest` / `cancelDeleteRequest`: a critical note to the expert
 *    asking for the item to be removed, with the reason. Nothing is deleted
 *    by the contributor; the expert decides.
 */
const text = (max: number) => z.string().trim().max(max);

export const MyItemPatch = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('edit'),
    title: z.string().trim().min(1).max(200),
    notes: text(4000).nullable(),
    period: text(80).nullable(),
    place: text(200).nullable(),
    community: z.enum(COMMUNITY_ORDER as [Community, ...Community[]]).nullable(),
    tags: z.array(z.string().trim().min(1).max(80)).max(30),
  }).strict(),
  z.object({ mode: z.literal('deleteRequest'), note: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ mode: z.literal('cancelDeleteRequest') }).strict(),
]);
export type MyItemPatchBody = z.infer<typeof MyItemPatch>;

/** The account an item belongs to: who it was uploaded for, else who uploaded it. */
export function itemOwner(item: { attributed_user_id?: string | null; uploaded_by?: string | null }): string | null {
  return item.attributed_user_id ?? item.uploaded_by ?? null;
}

/** Status words for My Space, from the item's review status. */
export type MyItemState = 'pending' | 'approved' | 'declined';
export function myItemState(status: string): MyItemState {
  return status === 'accepted' ? 'approved' : status === 'pending' ? 'pending' : 'declined';
}
