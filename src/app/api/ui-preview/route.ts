import { cookies } from 'next/headers';
import { z } from 'zod';
import { fail, invalid, ok, unexpected } from '@/lib/api';
import { getCurrentProfile } from '@/lib/supabase/server';
import { UI_PREVIEW_COOKIE, UI_PREVIEW_MAX_AGE, parseUiMode } from '@/lib/ui-preview';

const Body = z.object({ mode: z.enum(['classic', 'redesign']).optional() }).strict();

/**
 * Switches an administrator's own view between the classic site and the
 * redesign preview. Administrators only: 401 signed out, 403 for everyone else
 * (content experts and pending accounts included). Without `mode` it toggles.
 * The cookie is only a preference; the server checks the role again on every
 * page (`resolveUiPreview`).
 */
export async function POST(request: Request) {
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', 'Sign in first.');
    if (profile.role !== 'admin') return fail(403, 'forbidden', 'Only administrators can preview the new design.');
    const raw = await request.text();
    const parsed = Body.safeParse(raw.trim() ? JSON.parse(raw) : {});
    if (!parsed.success) return invalid(parsed.error);
    const current = parseUiMode((await cookies()).get(UI_PREVIEW_COOKIE)?.value);
    const mode = parsed.data.mode ?? (current === 'redesign' ? 'classic' : 'redesign');
    const response = ok({ mode });
    response.cookies.set(UI_PREVIEW_COOKIE, mode, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: UI_PREVIEW_MAX_AGE,
    });
    return response;
  } catch (error) {
    if (error instanceof SyntaxError) return fail(400, 'invalid_request', 'The request body is not JSON.');
    return unexpected(error, 'ui-preview');
  }
}
