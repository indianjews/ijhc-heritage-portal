import 'server-only';
import { z } from 'zod';
import { readVocabulary } from './load';
import { normalise, normaliseChosen, type VocabularyTerm } from './thesaurus';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { fieldDef } from '@/lib/fields/registry';
import type { Community, UserRole } from '@/lib/types';

/**
 * Writes for the vocabulary, the family register, and the account roll.
 *
 * These run through the *session* client, not the service role, so RLS is doing
 * the enforcement rather than trusting this file. The route handler checks the
 * role too, and so does the render — three places, as the project rules require.
 * The service-role client appears once, to delete an auth user, which is the
 * only operation the anon-key client cannot perform at all.
 */

const Term = z.string().trim().min(1).max(80);

/** Shared session/RLS creation path for management, review and expert uploads. */
export async function addKeyword(term: string, community: Community | null, branchKey: string | null = null) {
  const vocabulary = await readVocabulary();
  const keyword = await resolveOrCreate(Term.parse(term), community, branchKey, vocabulary);
  await acceptMatchingCandidates(vocabulary, [keyword.term]);
  return keyword;
}

async function resolveOrCreate(term: string, community: Community | null, branchKey: string | null, vocabulary: VocabularyTerm[]) {
  const canonical = normaliseChosen(vocabulary, [term])[0];
  const existing = vocabulary.find(row => row.term === canonical);
  if (existing) return existing;
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.from('keywords')
    .insert({ term, community, branch_key: branchKey }).select().single();
  if (error) {
    // Another expert may have created this term while this tab was saving.
    if (error.code === '23505') {
      const fresh = await readVocabulary();
      const resolved = normaliseChosen(fresh, [term])[0];
      const winner = fresh.find(row => row.term === resolved);
      if (winner) { vocabulary.push(winner); return winner; }
    }
    throw error;
  }
  const created: VocabularyTerm = { id: data.id, term: data.term, variants: [], community: data.community,
    branchKey: data.branch_key, externalId: data.external_id };
  vocabulary.push(created);
  return created;
}

/** Explicitly chosen terms only; callers enforce the expert guard. */
export async function ensureKeywords(chosen: string[]): Promise<string[]> {
  const validated = z.array(Term).parse(chosen);
  if (!validated.length) return [];
  const vocabulary = await readVocabulary();
  const result: string[] = [];
  for (const term of normaliseChosen(vocabulary, validated)) {
    const keyword = await resolveOrCreate(term, null, null, vocabulary);
    if (!result.includes(keyword.term)) result.push(keyword.term);
  }
  await acceptMatchingCandidates(vocabulary, result);
  return result;
}

async function acceptMatchingCandidates(vocabulary: VocabularyTerm[], chosen: string[]) {
  const supabase = await createServerSupabase();
  const selected = new Set(chosen.map(normalise));
  const ids: string[] = [];
  // Read all pages before updating: changing status mid-pagination skips rows.
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from('keyword_candidates').select('id,term')
      .eq('status', 'open').order('id').range(offset, offset + 499);
    if (error) throw error;
    for (const row of data ?? []) {
      const canonical = normaliseChosen(vocabulary, [row.term])[0];
      if (canonical && selected.has(normalise(canonical))) ids.push(row.id);
    }
    if ((data?.length ?? 0) < 500) break;
  }
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { error } = await supabase.from('keyword_candidates')
      .update({ status: 'accepted', updated_at: new Date().toISOString() })
      .in('id', ids.slice(offset, offset + 100)).eq('status', 'open');
    if (error) throw error;
  }
}

/** Hangs a term on a branch of the tree, or moves it to another one. */
/** Places a term in a branch. False when no row changed: no such term, or RLS refused (0047). */
export async function placeKeyword(id: string, branchKey: string): Promise<boolean> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.from('keywords').update({ branch_key: branchKey }).eq('id', id).select('id');
  if (error) throw error;
  return Boolean(data?.length);
}

export interface MergeResult {
  from: string;
  into: string;
  /** Records moved from the old spelling to the preferred one. */
  records: number;
}

/**
 * Makes one term a spelling of another, through `merge_keyword()` (0047).
 *
 * The operation the whole thesaurus exists for. Nothing is destroyed: both
 * spellings remain, both find the same records, and only the preferred one is
 * written from here on. The database function links the variant and moves
 * every record carrying the old spelling — published ones included — in one
 * transaction, so a merge is whole or not at all (it used to be two steps,
 * the second only reaching records the expert could edit). Each record moved
 * gets an `edited` event.
 *
 * The trigger from 0021 still refuses a chain — a variant of a variant — and
 * a term that already has variants of its own; its message comes back as the
 * error. Null when either term does not exist.
 */
export async function mergeKeyword(id: string, intoId: string): Promise<MergeResult | null> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc('merge_keyword', { p_from: id, p_into: intoId });
  if (error) throw error;
  return (data as MergeResult | null) ?? null;
}

/** Gives a variant its independence back. False when no row changed. */
export async function splitKeyword(id: string): Promise<boolean> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.from('keywords').update({ preferred_id: null })
    .eq('id', id).not('preferred_id', 'is', null).select('id');
  if (error) throw error;
  return Boolean(data?.length);
}

/** Removes a term. Administrators only (route and keywords_admin_delete). False when no row went. */
export async function deleteKeyword(id: string): Promise<boolean> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.from('keywords').delete().eq('id', id).select('id');
  if (error) throw error;
  return Boolean(data?.length);
}

/**
 * Promote a term the model suggested into the vocabulary proper.
 *
 * Both halves matter: the candidate is marked accepted so it stops appearing in
 * the queue, and the term becomes real. A conflict on insert is not a failure —
 * it means someone typed the same word by hand first.
 */
export async function acceptCandidate(id: string) {
  const supabase = await createServerSupabase();

  const { data: candidate, error: readError } = await supabase
    .from('keyword_candidates')
    .select('*')
    .eq('id', id)
    .single();

  if (readError) throw readError;

  const keyword = await addKeyword(candidate.term, candidate.community, candidate.branch_key);
  const { error } = await supabase.from('keyword_candidates')
    .update({ status: 'accepted', updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
  return keyword.term;

}

export async function declineCandidate(id: string) {
  const supabase = await createServerSupabase();
  const { error } = await supabase
    .from('keyword_candidates')
    .update({ status: 'declined', updated_at: new Date().toISOString() })
    .eq('id', id);

  if (error) throw error;
}

/**
 * Record every term the model proposed that the vocabulary does not hold.
 *
 * Called after an analysis. A closed vocabulary keeps cataloguing consistent;
 * this is what stops it also making the archive blind to whatever nobody has
 * thought of yet. Runs with the service role because the contributor who caused
 * the analysis is usually anonymous.
 *
 * ── Two rules, both learned from what the queue actually filled up with ─────
 *
 * **A proposal names the branch it subdivides.** Eight analysed files produced
 * thirty-six loose candidates, among them a bare year, four words describing
 * the archiving process, and three community names that duplicate the enum.
 * A term that cannot say which branch of the tree it belongs under is not a
 * subject term, and the model is now required to supply one — so this takes
 * `{ term, branchKey }` rather than a string, and drops anything unplaced.
 *
 * **Nothing is queued from material the model says is not ours.** Five terms
 * in that queue — Cusco, Peru, Plaza de Armas, Andean costume, Cusco flag —
 * came from a holiday photograph. The `off_topic` flag existed and was not
 * consulted here.
 *
 * Never throws into the caller's path: losing a candidate is a small loss, and
 * losing the submission that produced it is not.
 */
export interface TermProposal {
  term: string;
  /** A branch key from the logical tree. A proposal without one is discarded. */
  branchKey: string;
}

export async function recordCandidates(
  proposals: TermProposal[],
  community: Community | null,
  itemId: string | null,
  options: { offTopic?: boolean } = {},
): Promise<void> {
  if (!proposals.length || options.offTopic) return;

  try {
    const admin = createAdminSupabase();

    const { data: existing } = await admin.from('keywords').select('term');
    const known = new Set(
      (existing ?? []).map((k) => (k as { term: string }).term.trim().toLowerCase()),
    );

    // Last writer wins per term, so one file proposing the same word under two
    // branches queues once rather than twice.
    const fresh = new Map<string, TermProposal>();
    for (const proposal of proposals) {
      const term = proposal.term?.trim();
      const branchKey = proposal.branchKey?.trim();
      if (!term || !branchKey) continue;
      if (term.length < 1 || term.length > 80) continue;
      if (known.has(term.toLowerCase())) continue;
      if (!fieldDef(branchKey)) continue;
      fresh.set(term.toLowerCase(), { term, branchKey });
    }

    for (const { term, branchKey } of fresh.values()) {
      // Upsert by hand: the unique index is on lower(btrim(term)) and Postgres
      // cannot infer a conflict target from an expression index through PostgREST.
      const { data: seen } = await admin
        .from('keyword_candidates')
        .select('id, seen_count')
        .eq('source', 'ai')
        .ilike('term', term)
        .maybeSingle();

      if (seen) {
        await admin
          .from('keyword_candidates')
          .update({ seen_count: seen.seen_count + 1, updated_at: new Date().toISOString() })
          .eq('id', seen.id);
      } else {
        await admin
          .from('keyword_candidates')
          .insert({ term, community, branch_key: branchKey, first_item_id: itemId });
      }
    }
  } catch (error) {
    console.error('[vocabulary] could not record candidates', error);
  }
}

/** A contributor suggestion is tied to this submission, never an approved tag. */
export async function recordContributorCandidates(terms: string[], itemId: string): Promise<void> {
  const fresh = [...new Map(terms.map(term => [term.trim().toLowerCase(), term.trim()])).values()]
    .filter(term => term.length >= 1 && term.length <= 80);
  if (!fresh.length) return;
  const { error } = await createAdminSupabase().from('keyword_candidates').insert(
    fresh.map(term => ({ term, source: 'contributor', item_id: itemId, first_item_id: itemId })),
  );
  if (error) throw error;
}

export async function addFamily(name: string, community: Community, notes: string | null) {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from('families')
    .insert({ name: name.trim(), community, notes })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function deleteFamily(id: string) {
  const supabase = await createServerSupabase();
  const { error } = await supabase.from('families').delete().eq('id', id);
  if (error) throw error;
}

/** Replace the whole set of families on a record. */
export async function setItemFamilies(itemId: string, familyIds: string[]) {
  const supabase = await createServerSupabase();

  const { error: clearError } = await supabase.from('item_families').delete().eq('item_id', itemId);
  if (clearError) throw clearError;

  if (!familyIds.length) return;

  const { error } = await supabase
    .from('item_families')
    .insert(familyIds.map((family_id) => ({ item_id: itemId, family_id })));

  if (error) throw error;
}

/** Approve a requested account, or move an existing one between roles. */
export async function setAccountRole(id: string, role: UserRole, actorId: string) {
  const supabase = await createServerSupabase();
  const { error } = await supabase
    .from('profiles')
    .update({
      role,
      approved_by: role === 'pending' ? null : actorId,
      approved_at: role === 'pending' ? null : new Date().toISOString(),
    })
    .eq('id', id);

  if (error) throw error;
}

/**
 * An account's family-sharing permissions (0053), on the administrator's own
 * session so `profiles_admin_update` is the second gate. Who changed them and
 * when is stamped on the row. Returns false when no row changed.
 */
export async function setAccountSharing(
  id: string,
  change: { sharingBlocked?: boolean; unapprovedMode?: 'disabled' | 'temporary' | 'permanent'; unapprovedExpiresAt?: string | null },
  actorId: string,
): Promise<boolean> {
  const supabase = await createServerSupabase();
  const patch: Record<string, unknown> = { sharing_updated_at: new Date().toISOString(), sharing_updated_by: actorId };
  if (change.sharingBlocked !== undefined) patch.sharing_blocked = change.sharingBlocked;
  if (change.unapprovedMode !== undefined) {
    patch.unapproved_sharing_mode = change.unapprovedMode;
    patch.unapproved_sharing_expires_at = change.unapprovedMode === 'temporary' ? change.unapprovedExpiresAt : null;
  }
  const { data, error } = await supabase.from('profiles').update(patch).eq('id', id).select('id');
  if (error) throw error;
  return Boolean(data?.length);
}

/**
 * Which mail an account receives. Written on the administrator's own session,
 * so `profiles_admin_update` is what allows it.
 */
export async function setAccountNotices(
  id: string,
  notices: { notifyUploads?: boolean; notifyPublications?: boolean },
) {
  const supabase = await createServerSupabase();
  const patch: Record<string, boolean> = {};
  if (notices.notifyUploads !== undefined) patch.notify_uploads = notices.notifyUploads;
  if (notices.notifyPublications !== undefined) patch.notify_publications = notices.notifyPublications;
  const { error, count } = await supabase.from('profiles').update(patch, { count: 'exact' }).eq('id', id);
  if (error) throw error;
  if (!count) throw new Error('That account was not changed.');
}

/**
 * A pending account's archive-upload window (0043), set or cleared by an
 * administrator on their own session — profiles_admin_update allows it and
 * the check constraint keeps the pair consistent. Only for `pending`: experts
 * have the screen anyway, and a window on them would read as a restriction.
 * Returns false when the account is not (or no longer) pending.
 */
export async function setArchiveWindow(id: string, from: string | null, until: string | null): Promise<boolean> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from('profiles')
    .update({ archive_upload_from: from, archive_upload_until: until })
    .eq('id', id)
    .eq('role', 'pending')
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/**
 * Decline a request outright.
 *
 * Deletes the auth user, which cascades to the profile. The alternative —
 * leaving it pending forever — is a row that can be approved by mistake later,
 * and an address that can never request again.
 */
export async function declineAccount(id: string) {
  const admin = createAdminSupabase();
  const { error } = await admin.auth.admin.deleteUser(id);
  if (error) throw error;
}
