import type { NextRequest } from 'next/server';
import { fail, ok, unexpected } from '@/lib/api';
import { getCurrentProfile } from '@/lib/supabase/server';
import { searchUsers } from '@/lib/users/queries';

/**
 * GET /api/users/search?q= — registered accounts by name or e-mail, for the
 * "Attribute to user" picker (0052). Content experts and administrators only:
 * 401 signed out, 403 anyone else (pending accounts included). At most 10
 * results of { id, name, email }; fewer than 2 characters finds nothing.
 */
export async function GET(request: NextRequest) {
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', 'Sign in first.');
    if (profile.role !== 'volunteer' && profile.role !== 'admin') return fail(403, 'forbidden', 'Only content experts and administrators can look up accounts.');
    const query = (request.nextUrl.searchParams.get('q') ?? '').slice(0, 120);
    return ok({ users: await searchUsers(query) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return unexpected(error, 'users/search');
  }
}
