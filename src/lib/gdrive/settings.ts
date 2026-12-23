import { z } from 'zod';
import { cardErrors, parsePeriod } from '@/lib/items/bulk-upload';

/**
 * What the expert answers once for a whole Drive import, the same questions
 * /archive-upload asks (dating, copyright and collector, consent), with the
 * same rules (`cardErrors`). Client-safe: the screen checks with it too.
 */
export const DriveImportBody = z
  .object({
    url: z.string().trim().min(1).max(2048),
    period: z.string().trim().max(40).optional(),
    periodUnknown: z.boolean(),
    creditRequired: z.boolean({ message: 'bulk.err.credit' }),
    collectorName: z.string().trim().max(200).optional(),
    consentVersion: z.string().trim().min(1).max(40),
    /** The donor this import is for (0052); experts only, checked by the route. */
    attributedUserId: z.uuid().nullable().optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const errors = cardErrors({
      fileCount: 1, youtubeUrl: '', period: body.period ?? '', periodUnknown: body.periodUnknown,
      creditRequired: body.creditRequired, collectorName: body.collectorName ?? '',
    });
    for (const [field, key] of Object.entries(errors)) {
      ctx.addIssue({ code: 'custom', path: [field === 'collector' ? 'collectorName' : field], message: key });
    }
    if (body.periodUnknown && body.period?.trim()) ctx.addIssue({ code: 'custom', path: ['period'], message: 'bulk.err.periodBoth' });
  });

export type DriveImportRequest = z.infer<typeof DriveImportBody>;

/** Stored on the batch (archive_batches.import_settings) and applied to every item the worker creates. */
export interface ImportSettings {
  period: string | null;
  collectorCreditRequired: boolean;
  collectorName: string | null;
  consentVersion: string;
  language: string;
}

export function importSettings(body: DriveImportRequest, language: string, now = new Date()): ImportSettings {
  return {
    period: body.periodUnknown ? null : parsePeriod(body.period ?? '', now),
    collectorCreditRequired: body.creditRequired,
    collectorName: body.creditRequired ? body.collectorName!.trim() : null,
    consentVersion: body.consentVersion,
    language,
  };
}
