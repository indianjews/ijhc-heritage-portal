import 'server-only';
import { DRIVE_ID } from './url';
import { DriveAccessError, type DriveEntry, type DriveLister } from './walk';

/**
 * Google Drive API v3, read-only, with the server's API key
 * (GOOGLE_DRIVE_API_KEY; never NEXT_PUBLIC_, never sent to the browser).
 *
 * Every request goes to one fixed host, https://www.googleapis.com/drive/v3/,
 * with an id that has already passed DRIVE_ID. Nothing a person pasted is
 * fetched, so the server cannot be pointed elsewhere (SSRF). An API key reads
 * only what is shared as "Anyone with the link".
 */

const API = 'https://www.googleapis.com/drive/v3/files';
const FIELDS = 'id,name,mimeType,size,md5Checksum';

export function driveApiKey(): string | null {
  return process.env.GOOGLE_DRIVE_API_KEY?.trim() || null;
}

function checkedId(id: string): string {
  if (!DRIVE_ID.test(id)) throw new DriveAccessError('not_found');
  return id;
}

/** 403/404 mean "not shared with anyone with the link" or "gone"; both are the folder's state, not a fault here. */
function accessError(status: number): DriveAccessError {
  if (status === 404) return new DriveAccessError('not_found');
  if (status === 403 || status === 401) return new DriveAccessError('not_shared');
  return new DriveAccessError('unavailable', `Google Drive answered ${status}`);
}

export function driveLister(apiKey: string, fetchImpl: typeof fetch = fetch): DriveLister {
  async function get(url: URL): Promise<unknown> {
    url.searchParams.set('key', apiKey);
    url.searchParams.set('supportsAllDrives', 'true');
    const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw accessError(response.status);
    return response.json();
  }
  return {
    async folder(id) {
      const url = new URL(`${API}/${checkedId(id)}`);
      url.searchParams.set('fields', FIELDS);
      return (await get(url)) as DriveEntry;
    },
    async children(folderId, pageToken) {
      const url = new URL(API);
      url.searchParams.set('q', `'${checkedId(folderId)}' in parents and trashed = false`);
      url.searchParams.set('fields', `nextPageToken,files(${FIELDS})`);
      url.searchParams.set('pageSize', '1000');
      url.searchParams.set('includeItemsFromAllDrives', 'true');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      return (await get(url)) as { files: DriveEntry[]; nextPageToken?: string };
    },
  };
}

/** The bytes of one file, as a stream. The caller checks `ok` and `status`. */
export function driveDownload(apiKey: string, fileId: string, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<Response> {
  const url = new URL(`${API}/${checkedId(fileId)}`);
  url.searchParams.set('alt', 'media');
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('key', apiKey);
  return fetchImpl(url, { signal });
}
