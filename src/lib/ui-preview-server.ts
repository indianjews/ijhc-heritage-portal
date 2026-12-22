import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { getCurrentProfile } from '@/lib/supabase/server';
import { UI_PREVIEW_COOKIE, isRedesignActive, parseUiMode, type UiMode } from '@/lib/ui-preview';

export interface UiPreview {
  /** Shows the switch: administrators only. */
  isAdmin: boolean;
  /** What the cookie asks for (meaningless unless `isAdmin`). */
  mode: UiMode;
  /** `isAdmin && cookie === 'redesign'` — resolved here, on the server, every request. */
  active: boolean;
}

/**
 * Read once per request (the layout and the page both ask), on the server, so
 * the first byte is already the right design: no flash, and no way for a
 * browser to switch it on by editing its own cookie.
 */
export const resolveUiPreview = cache(async (): Promise<UiPreview> => {
  const [profile, jar] = await Promise.all([getCurrentProfile().catch(() => null), cookies()]);
  const cookie = jar.get(UI_PREVIEW_COOKIE)?.value;
  const isAdmin = profile?.role === 'admin';
  return { isAdmin, mode: parseUiMode(cookie), active: isRedesignActive(profile?.role, cookie) };
});
