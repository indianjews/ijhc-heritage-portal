import 'server-only';
import { NextResponse } from 'next/server';
import { fail } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';
import type { DraftRow } from './server';
import { peopleNames } from './server';
import { createServerSupabase } from '@/lib/supabase/server';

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
