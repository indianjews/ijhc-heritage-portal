import 'server-only';
import { NextResponse } from 'next/server';
import { fail } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';
import type { DraftRow } from './server';
import { peopleNames } from './server';
import { createServerSupabase } from '@/lib/supabase/server';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';

/**
 * Staging drafts are for content experts and administrators only (role
 * `volunteer` or `admin`): not signed in → 401; any other account → 403,
 * including a pending account inside an archive-upload window (0043). RLS
 * (is_volunteer(), 0051) answers the same.
 */
export async function stagingExpert() {
  const expert = await getCurrentVolunteer();
  if (expert) return { expert, denied: null };
  const { t } = await getMessages();
  const signedIn = await getCurrentProfile().catch(() => null);
  return { expert: null, denied: fail(signedIn ? 403 : 401, signedIn ? 'forbidden' : 'unauthenticated', t('staging.err.forbidden')) };
}

/**
 * Who may work on staging drafts, and on which (0058, decided 24.12.2026 —
 * docs/decisions-own-drafts.md):
 * - content experts and administrators (`staff`): every draft;
 * - a non-expert account that may use Collection Upload right now
 *   (`getArchiveUploader()` = `can_archive_upload()`, its dated window): only
 *   the drafts it created, and never an attribution;
 * - anyone else: 401 signed out, 403 signed in.
 * RLS (0051 + 0058) answers the same on the session client, and `mayUseDraft`
 * is the same rule for reads made with the service role.
 */
export interface StagingActor { id: string; staff: boolean }

export async function stagingActor(): Promise<{ actor: StagingActor; denied: null } | { actor: null; denied: Response }> {
  const expert = await getCurrentVolunteer();
  if (expert) return { actor: { id: expert.id, staff: true }, denied: null };
  const uploader = await getArchiveUploader().catch(() => null);
  if (uploader) return { actor: { id: uploader.profile.id, staff: false }, denied: null };
  const { t } = await getMessages();
  const signedIn = await getCurrentProfile().catch(() => null);
  return { actor: null, denied: fail(signedIn ? 403 : 401, signedIn ? 'forbidden' : 'unauthenticated', t('staging.err.forbidden')) };
}

/** Staff: any draft. Anyone else: only one they created. */
export function mayUseDraft(actor: StagingActor, draft: Pick<DraftRow, 'created_by'>): boolean {
  return actor.staff || (draft.created_by !== null && draft.created_by === actor.id);
}

/** 409: someone saved (or started publishing) since this expert's copy. Never a silent overwrite. */
export async function conflictAnswer(draft: DraftRow, message: string) {
  const names = await peopleNames(await createServerSupabase(), [draft.updated_by]).catch(() => new Map<string, string>());
  return NextResponse.json({
    ok: false,
    error: { code: 'version_conflict', message },
    current: {
      version: draft.version, status: draft.status, updatedAt: draft.updated_at,
      updatedBy: { id: draft.updated_by, name: names.get(draft.updated_by ?? '') ?? null },
    },
  }, { status: 409 });
}
