/**
 * The admin-only redesign preview: the rules, with no I/O (client-safe).
 *
 * A preference cookie says which design an administrator asked to see, but the
 * cookie alone never turns anything on: the server decides, and only for an
 * account whose role is `admin`. Anyone else — signed out, a contributor, a
 * pending account (windowed or not), a content expert — always gets the classic
 * site, whatever cookie their browser carries.
 *
 * Removing the preview later is this file, `ui-preview-server.ts`,
 * `src/app/api/ui-preview/` and `src/components/redesign/`; promoting it is the
 * same set with the gate removed.
 */

export const UI_PREVIEW_COOKIE = 'ijhc_ui_preview';
/** Half a year: a preference, not a session. */
export const UI_PREVIEW_MAX_AGE = 60 * 60 * 24 * 180;

export type UiMode = 'classic' | 'redesign';

export function parseUiMode(value: string | null | undefined): UiMode {
  return value === 'redesign' ? 'redesign' : 'classic';
}

/** The whole gate: an administrator who asked for it. Nothing else. */
export function isRedesignActive(role: string | null | undefined, cookie: string | null | undefined): boolean {
  return role === 'admin' && cookie === 'redesign';
}

/**
 * The pages that have a redesigned version: the home page and the archive's
 * search (`/portal`, exactly — record pages `/portal/[id]` stay classic). Every
 * other page keeps the classic look even while the preview is on (the admin
 * bar is there to switch back).
 */
export const REDESIGN_ROUTES: readonly string[] = ['/', '/portal'];

export function isRedesignRoute(pathname: string | null | undefined): boolean {
  return pathname != null && REDESIGN_ROUTES.includes(pathname);
}
