import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { isMigrationMissing } from '@/lib/batches/errors';
import { conflictAnswer, mayUseDraft, stagingActor } from '@/lib/staging/guard';
import { PatchDraftBody } from '@/lib/staging/schema';
import { deleteDraft, loadDraft, saveDraft, setDraftAttribution } from '@/lib/staging/server';
import { getUserSummaries, userExists } from '@/lib/users/queries';
import { StagingError, applyOperations, effectiveFor, validateTree } from '@/lib/staging/tree';
import { checkVocabulary, hasProblems } from '@/lib/staging/vocabulary';
import { readVocabulary } from '@/lib/vocabulary/load';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { CATEGORIES } from '@/lib/types';

/**
 * One staging draft. Experts and administrators: any draft; a permitted
 * uploader (0058): only one they created — anyone else's answers 404.
 *
 * GET: everything to organise it — batch answers, folders, items, files (with
 * copy status), what each item will publish with (inherited text, tags,
 * category, exclusion), and the vocabulary to choose from.
 * PATCH: edits, applied in order to the draft as stored, checked (no cycles,
 * vocabulary terms only), and saved only if `expectedVersion` is still current;
 * otherwise 409 with who saved last. Never a silent overwrite.
 * DELETE: the draft and every staging/{draft}/ object (not while publishing).
 */
const Id = z.string().uuid();

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    const { id } = await params;
    if (!Id.safeParse(id).success) return fail(404, 'not_found', t('staging.err.notFound'));
    const loaded = await loadDraft(await createServerSupabase(), id);
    // Staff: any draft; anyone else: only their own (0058; RLS hides the rest too).
    if (!loaded || !mayUseDraft(actor, loaded.draft)) return fail(404, 'not_found', t('staging.err.notFound'));
    const effective = Object.fromEntries(loaded.tree.items.map((item) => [item.id, effectiveFor(loaded.tree, item.id)]));
    const attributed = loaded.draft.attributed_user_id ? (await getUserSummaries([loaded.draft.attributed_user_id]))[loaded.draft.attributed_user_id] ?? null : null;
    return ok({ draft: loaded.draft, ...loaded.tree, effective, attribution: attributed, vocabulary: { categories: CATEGORIES, terms: await readVocabulary() } });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('staging.err.migration'));
    return unexpected(error, '/api/staging/drafts/[id]');
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    const { id } = await params;
    if (!Id.safeParse(id).success) return fail(404, 'not_found', t('staging.err.notFound'));
    const parsed = PatchDraftBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const body = parsed.data;
    if (body.attributedUserId !== undefined && !actor.staff) return fail(403, 'forbidden', t('staging.err.forbidden'));
    if (body.attributedUserId && !(await userExists(body.attributedUserId))) return fail(422, 'unknown_user', t('attr.err.unknownUser'));

    const loaded = await loadDraft(await createServerSupabase(), id);
    // Staff: any draft; anyone else: only their own (0058; RLS hides the rest too).
    if (!loaded || !mayUseDraft(actor, loaded.draft)) return fail(404, 'not_found', t('staging.err.notFound'));
    if (loaded.draft.version !== body.expectedVersion || loaded.draft.status !== 'draft') {
      return conflictAnswer(loaded.draft, t('staging.err.conflict'));
    }

    let tree = loaded.tree;
    try {
      tree = applyOperations(tree, body.operations ?? []);
      validateTree(tree);
    } catch (error) {
      if (error instanceof StagingError) return fail(422, error.code, t(`staging.err.tree.${error.code}` as never));
      throw error;
    }
    const checked = checkVocabulary(tree, await readVocabulary());
    if (hasProblems(checked.problems)) {
      return Response.json({ ok: false, error: { code: 'vocabulary', message: t('staging.err.vocabulary') }, problems: checked.problems }, { status: 422 });
    }

    const version = await saveDraft(id, body.expectedVersion, body.title, body.metadata, checked.tree);
    if (version === null) {
      // Someone saved between our read and our write: tell who, change nothing.
      const current = await loadDraft(await createServerSupabase(), id);
      return current ? conflictAnswer(current.draft, t('staging.err.conflict')) : fail(404, 'not_found', t('staging.err.notFound'));
    }
    // Only after the version check passed: an attribution never lands on a draft someone else just changed.
    if (body.attributedUserId !== undefined) await setDraftAttribution(id, body.attributedUserId);
    return ok({ version });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('staging.err.migration'));
    return unexpected(error, '/api/staging/drafts/[id]');
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    const { id } = await params;
    if (!Id.safeParse(id).success) return fail(404, 'not_found', t('staging.err.notFound'));
    const loaded = await loadDraft(createAdminSupabase(), id);
    // Staff: any draft; anyone else: only their own (0058; RLS hides the rest too).
    if (!loaded || !mayUseDraft(actor, loaded.draft)) return fail(404, 'not_found', t('staging.err.notFound'));
    if (loaded.draft.status === 'publishing') return fail(409, 'publishing', t('staging.err.publishing'));
    return ok(await deleteDraft(id));
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('staging.err.migration'));
    return unexpected(error, '/api/staging/drafts/[id]');
  }
}
