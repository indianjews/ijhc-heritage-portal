import 'server-only';
import { fail } from '@/lib/api';
import type { MessageKey } from '@/lib/i18n/messages';
import { isMigrationMissing } from '@/lib/batches/errors';
import { DriveNotConfigured, InvalidDriveLink } from './import';
import { DriveAccessError } from './walk';

/** The plain answer for an expected Drive import failure, or null for anything else. */
export function driveErrorAnswer(error: unknown, t: (key: MessageKey, vars?: Record<string, string | number>) => string) {
  if (error instanceof DriveNotConfigured) return fail(503, 'not_configured', t('gdrive.err.notConfigured'));
  if (error instanceof InvalidDriveLink) return fail(400, 'invalid_link', t('gdrive.err.invalidLink'));
  if (error instanceof DriveAccessError) {
    if (error.code === 'not_shared' || error.code === 'not_found') return fail(422, error.code, t('gdrive.err.notShared'));
    if (error.code === 'not_a_folder') return fail(422, 'not_a_folder', t('gdrive.err.notAFolder'));
    if (error.code === 'too_many_files') return fail(422, 'too_many_files', t('gdrive.err.tooMany'));
    return fail(502, 'drive_unavailable', t('gdrive.err.unavailable'));
  }
  if (isMigrationMissing(error)) return fail(503, 'migration_required', t('gdrive.err.migration'));
  return null;
}
