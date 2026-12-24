import type { NextRequest } from 'next/server';
import { rejectStoredRecord } from '@/lib/items/review-handler';

/**
 * POST — reject a record as it is stored, from a /review queue card after the
 * reviewer confirmed it in a dialog. Approved experts only (route + RLS);
 * the body is ignored: nothing but the status changes.
 */
export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return rejectStoredRecord((await context.params).id);
}
