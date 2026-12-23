import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { likeTerm } from '@/lib/items/queries';

/**
 * Registered accounts, as experts and administrators look them up to
 * attribute a Collection Upload to a donor (0052). Only what the picker needs:
 * id, name and e-mail; never role, auth data or anything else on the row.
 * Callers check the role first (route handler); this reads with the service
 * role so the projection, not RLS, decides what leaves the server.
 */
export interface UserSummary { id: string; name: string | null; email: string }

export const USER_SEARCH_MIN = 2;
export const USER_SEARCH_LIMIT = 10;

export async function searchUsers(query: string, limit = USER_SEARCH_LIMIT): Promise<UserSummary[]> {
  // Commas and parentheses would break PostgREST's or=() list; they are never part of a name worth finding.
  const cleaned = query.normalize('NFC').replace(/[,()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length < USER_SEARCH_MIN) return [];
  const term = `%${likeTerm(cleaned)}%`;
  const { data, error } = await createAdminSupabase().from('profiles')
    .select('id, full_name, email')
    .or(`full_name.ilike.${term},email.ilike.${term}`)
    .order('full_name', { ascending: true, nullsFirst: false })
    .limit(Math.min(Math.max(limit, 1), 25));
  if (error) throw error;
  return (data ?? []).map((row) => ({ id: row.id as string, name: (row.full_name as string | null)?.trim() || null, email: row.email as string }));
}

/** Names for ids already chosen (a batch's or an item's attribution). */
export async function getUserSummaries(ids: (string | null | undefined)[]): Promise<Record<string, UserSummary>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return {};
  const { data, error } = await createAdminSupabase().from('profiles').select('id, full_name, email').in('id', unique);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((row) => [row.id, { id: row.id as string, name: (row.full_name as string | null)?.trim() || null, email: row.email as string }]));
}

/** Whether an id names a registered account (an attribution must point at one). */
export async function userExists(id: string): Promise<boolean> {
  return Boolean((await getUserSummaries([id]))[id]);
}
