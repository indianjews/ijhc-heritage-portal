/**
 * The public pages drawn in the museum design (60-30-10 parchment, indigo,
 * saffron; `redesign.css`): the home page, the archive search and every
 * record, and the signed-in person's own space (/my-space, 0052). They are the design for everyone since PR #33 (it began as an
 * administrators' preview in PRs #30–#31). The work areas (/review,
 * /archive-upload, /manage …) and the other pages keep the archive's working
 * look, inside the same header and with the same Home link.
 */
export function isMuseumRoute(pathname: string | null | undefined): boolean {
  return pathname === '/' || pathname === '/portal' || Boolean(pathname?.startsWith('/portal/')) || pathname === '/my-space' || Boolean(pathname?.startsWith('/share/'));
}
