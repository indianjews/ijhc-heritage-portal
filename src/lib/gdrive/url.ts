/**
 * The one thing taken from a pasted Google Drive link: the folder id. Pure.
 *
 * Nothing the expert pastes is ever fetched. The id is checked against a
 * strict pattern and then used only to build requests to
 * https://www.googleapis.com/drive/v3/ (see client.ts), so a pasted link can
 * never point the server at another host (SSRF).
 *
 * Accepted (https, host exactly drive.google.com):
 *   /drive/folders/<id>            /drive/u/<n>/folders/<id>
 *   /drive/mobile/folders/<id>     /folderview?id=<id>     /open?id=<id>
 * A trailing `?usp=sharing` or `/` is fine. Anything else is refused.
 */

export const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;

export function parseDriveFolderUrl(raw: string): string | null {
  const text = raw.trim();
  if (!text || text.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com' || url.port || url.username || url.password) return null;

  const path = url.pathname.replace(/\/+$/, '');
  const folder = /^\/drive(?:\/u\/\d{1,2}|\/mobile)?\/folders\/([^/]+)$/.exec(path)?.[1];
  const byQuery = path === '/folderview' || path === '/open' ? url.searchParams.get('id') : null;
  const id = folder ?? byQuery;
  return id && DRIVE_ID.test(id) ? id : null;
}
