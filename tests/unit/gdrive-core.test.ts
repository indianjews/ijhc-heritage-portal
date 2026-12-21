// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { parseDriveFolderUrl } from '@/lib/gdrive/url';
import { DRIVE_FOLDER, DRIVE_SHORTCUT, DriveAccessError, classifyDriveFile, planDriveImport, walkDriveFolder, type DriveEntry, type DriveLister } from '@/lib/gdrive/walk';
import { csvCell, reportCsv, reportFileName } from '@/lib/gdrive/report';
import { driveDownload, driveLister } from '@/lib/gdrive/client';

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz_-012';

describe('parseDriveFolderUrl', () => {
  it.each([
    `https://drive.google.com/drive/folders/${ID}`,
    `https://drive.google.com/drive/folders/${ID}?usp=sharing`,
    `https://drive.google.com/drive/folders/${ID}/`,
    `https://drive.google.com/drive/u/0/folders/${ID}`,
    `https://drive.google.com/drive/u/12/folders/${ID}?resourcekey=abc`,
    `https://drive.google.com/drive/mobile/folders/${ID}`,
    `https://drive.google.com/folderview?id=${ID}`,
    `https://drive.google.com/open?id=${ID}`,
    `  https://drive.google.com/drive/folders/${ID}  `,
  ])('accepts %s', (url) => {
    expect(parseDriveFolderUrl(url)).toBe(ID);
  });

  it.each([
    ['http, not https', `http://drive.google.com/drive/folders/${ID}`],
    ['another host', `https://evil.example/drive/folders/${ID}`],
    ['a look-alike host', `https://drive.google.com.evil.example/drive/folders/${ID}`],
    ['a subdomain', `https://x.drive.google.com/drive/folders/${ID}`],
    ['credentials in the URL', `https://user:pw@drive.google.com/drive/folders/${ID}`],
    ['a port', `https://drive.google.com:8443/drive/folders/${ID}`],
    ['a single file', `https://drive.google.com/file/d/${ID}/view`],
    ['a Google Doc', `https://docs.google.com/document/d/${ID}/edit`],
    ['an id with a slash', `https://drive.google.com/drive/folders/${ID}/../../x`],
    ['an id with odd characters', 'https://drive.google.com/drive/folders/abc%2F..%2Fdef1234'],
    ['too short an id', 'https://drive.google.com/drive/folders/abc'],
    ['an internal address', `https://169.254.169.254/drive/folders/${ID}`],
    ['javascript:', `javascript:alert(1)//drive.google.com/drive/folders/${ID}`],
    ['not a URL', 'drive folders please'],
    ['empty', ''],
    ['far too long', `https://drive.google.com/drive/folders/${ID}?${'x'.repeat(3000)}`],
  ])('refuses %s', (_, url) => {
    expect(parseDriveFolderUrl(url)).toBeNull();
  });
});

function fakeLister(tree: Record<string, DriveEntry[]>, folders: Record<string, DriveEntry>, opts: { pageSize?: number; failing?: string[] } = {}): DriveLister & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async folder(id) {
      if (!folders[id]) throw new DriveAccessError('not_shared');
      return folders[id];
    },
    async children(folderId, token) {
      calls.push(`${folderId}:${token ?? ''}`);
      if (opts.failing?.includes(folderId)) throw new DriveAccessError('not_shared');
      const all = tree[folderId] ?? [];
      const size = opts.pageSize ?? 1000;
      const from = token ? Number(token) : 0;
      const next = from + size < all.length ? String(from + size) : undefined;
      return { files: all.slice(from, from + size), nextPageToken: next };
    },
  };
}
const folder = (id: string, name: string): DriveEntry => ({ id, name, mimeType: DRIVE_FOLDER });
const file = (id: string, name: string, mimeType: string, size: number | undefined = 1000): DriveEntry =>
  ({ id, name, mimeType, ...(size === undefined ? {} : { size: String(size) }), md5Checksum: `md5-${id}` });

describe('walkDriveFolder and planDriveImport', () => {
  const ROOT = 'rootFolder0001';
  const tree = {
    [ROOT]: [
      folder('sub1950s000001', '1950s'),
      file('a00000000001', 'wedding__1.jpg', 'image/jpeg'),
      file('a00000000002', 'wedding__2.jpg', 'image/jpeg'),
      file('a00000000003', 'wedding.txt', 'text/plain', 300),
      file('a00000000004', 'Notes', 'application/vnd.google-apps.document', undefined),
      file('a00000000005', 'song.mp3', 'audio/mpeg'),
      file('a00000000006', 'huge.pdf', 'application/pdf', 60 * 1024 * 1024),
      { id: 'a00000000007', name: 'link to elsewhere', mimeType: DRIVE_SHORTCUT },
      file('a00000000008', 'lonely.txt', 'text/plain', 10),
      file('a00000000009', 'scan.tif', 'application/octet-stream'),
    ],
    sub1950s000001: [
      folder('weddings00001', 'Weddings'),
      file('b00000000001', 'letter.pdf', 'application/pdf'),
      // The same folder reachable twice is walked once.
      folder('weddings00001', 'Weddings'),
    ],
    weddings00001: [file('c00000000001', 'חתונה.jpg', 'image/jpeg'), file('c00000000002', 'film.mp4', 'video/mp4')],
  };
  const folders = { [ROOT]: folder(ROOT, 'Collection') };

  it('walks every folder once, keeps each file’s folder path, and follows no shortcut', async () => {
    const walk = await walkDriveFolder(ROOT, fakeLister(tree, folders));
    expect(walk.rootName).toBe('Collection');
    const paths = Object.fromEntries(walk.files.map((f) => [f.name, f.folderPath]));
    expect(paths['letter.pdf']).toBe('Collection/1950s');
    expect(paths['חתונה.jpg']).toBe('Collection/1950s/Weddings');
    expect(walk.files.filter((f) => f.name === 'חתונה.jpg')).toHaveLength(1);
    expect(walk.skipped).toEqual([expect.objectContaining({ fileName: 'link to elsewhere', reasonKey: 'inaccessible_or_shortcut', path: 'Collection' })]);
  });

  it('pages through large folders', async () => {
    const big = Array.from({ length: 2500 }, (_, i) => file(`p${String(i).padStart(11, '0')}`, `p${i}.jpg`, 'image/jpeg'));
    const lister = fakeLister({ [ROOT]: big }, folders, { pageSize: 1000 });
    const walk = await walkDriveFolder(ROOT, lister);
    expect(walk.files).toHaveLength(2500);
    expect(lister.calls).toEqual([`${ROOT}:`, `${ROOT}:1000`, `${ROOT}:2000`]);
  });

  it('stops at the depth limit and reports the folder it did not enter', async () => {
    const deep: Record<string, DriveEntry[]> = {};
    let parent = ROOT;
    for (let level = 1; level <= 4; level++) {
      const id = `level${String(level).padStart(9, '0')}`;
      deep[parent] = [folder(id, `L${level}`)];
      parent = id;
    }
    const walk = await walkDriveFolder(ROOT, fakeLister(deep, folders), { maxDepth: 2 });
    expect(walk.skipped).toEqual([expect.objectContaining({ fileName: 'L3', path: 'Collection/L1/L2', reasonKey: 'too_deep' })]);
  });

  it('a private folder is refused; a private subfolder is reported and the rest walked', async () => {
    await expect(walkDriveFolder('privateFolder01', fakeLister({}, {}))).rejects.toMatchObject({ code: 'not_shared' });
    const walk = await walkDriveFolder(ROOT, fakeLister(tree, folders, { failing: ['sub1950s000001'] }));
    expect(walk.skipped).toContainEqual(expect.objectContaining({ path: 'Collection', fileName: '1950s', reasonKey: 'inaccessible_or_shortcut' }));
    expect(walk.files.some((f) => f.name === 'wedding__1.jpg')).toBe(true);
  });

  it('a link to a file, not a folder, is refused', async () => {
    await expect(walkDriveFolder('aFile00000001', fakeLister({}, { aFile00000001: file('aFile00000001', 'x.jpg', 'image/jpeg') })))
      .rejects.toMatchObject({ code: 'not_a_folder' });
  });

  it('too many entries stops the walk with a clear code', async () => {
    const big = Array.from({ length: 30 }, (_, i) => file(`q${String(i).padStart(11, '0')}`, `q${i}.jpg`, 'image/jpeg'));
    await expect(walkDriveFolder(ROOT, fakeLister({ [ROOT]: big }, folders), { maxEntries: 10 })).rejects.toMatchObject({ code: 'too_many_files' });
  });

  it('classifies: supported, Google Docs, unsupported, too large, unreadable, by extension', () => {
    const base = { id: 'x0000000001', md5: null, folderPath: 'C' };
    expect(classifyDriveFile({ ...base, name: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 10 })).toEqual({ type: 'image/jpeg', text: false });
    expect(classifyDriveFile({ ...base, name: 'Doc', mimeType: 'application/vnd.google-apps.spreadsheet', sizeBytes: null })).toEqual({ reason: 'google_workspace_doc' });
    expect(classifyDriveFile({ ...base, name: 'a.mp3', mimeType: 'audio/mpeg', sizeBytes: 10 })).toEqual({ reason: 'unsupported_type' });
    expect(classifyDriveFile({ ...base, name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 51 * 1024 * 1024 })).toEqual({ reason: 'too_large' });
    expect(classifyDriveFile({ ...base, name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: null })).toEqual({ reason: 'inaccessible_or_shortcut' });
    expect(classifyDriveFile({ ...base, name: 'a.tif', mimeType: 'application/octet-stream', sizeBytes: 10 })).toEqual({ type: 'image/tiff', text: false });
    expect(classifyDriveFile({ ...base, name: 'a.txt', mimeType: 'text/plain', sizeBytes: 600 * 1024 })).toEqual({ reason: 'too_large' });
  });

  it('plans items with the archive-upload naming rules and lists every file left out', async () => {
    const plan = planDriveImport(await walkDriveFolder(ROOT, fakeLister(tree, folders)));
    const wedding = plan.items.find((i) => i.name === 'wedding')!;
    expect(wedding.media.map((f) => f.name)).toEqual(['wedding__1.jpg', 'wedding__2.jpg']);
    expect(wedding.text?.name).toBe('wedding.txt');
    expect(wedding.folderPath).toBe('Collection');
    expect(plan.items.map((i) => i.name).sort()).toEqual(['film', 'letter', 'scan', 'wedding', 'חתונה'].sort());
    expect(plan.items.find((i) => i.name === 'scan')!.media[0].type).toBe('image/tiff');
    const reasons = Object.fromEntries(plan.skipped.map((s) => [s.fileName, s.reasonKey]));
    expect(reasons).toEqual({
      'link to elsewhere': 'inaccessible_or_shortcut', Notes: 'google_workspace_doc', 'song.mp3': 'unsupported_type',
      'huge.pdf': 'too_large', 'lonely.txt': 'orphan_text',
    });
    expect(plan.summary).toEqual({ items: 5, files: 7, bytes: 6 * 1000 + 300, skipped: 5 });
  });
});

describe('the Drive client talks only to googleapis.com', () => {
  it('lists and downloads by id on the fixed host, with the key and shared-drive flags', async () => {
    const urls: URL[] = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      urls.push(new URL(String(input)));
      return new Response(JSON.stringify({ id: ID, name: 'C', mimeType: DRIVE_FOLDER, files: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const lister = driveLister('test-key', fetchImpl);
    await lister.folder(ID);
    await lister.children(ID, 'next-page');
    await driveDownload('test-key', ID, fetchImpl);
    for (const url of urls) {
      expect(url.origin).toBe('https://www.googleapis.com');
      expect(url.pathname.startsWith('/drive/v3/files')).toBe(true);
      expect(url.searchParams.get('key')).toBe('test-key');
      expect(url.searchParams.get('supportsAllDrives')).toBe('true');
    }
    expect(urls[1].searchParams.get('includeItemsFromAllDrives')).toBe('true');
    expect(urls[1].searchParams.get('q')).toBe(`'${ID}' in parents and trashed = false`);
    expect(urls[1].searchParams.get('pageToken')).toBe('next-page');
    expect(urls[2].searchParams.get('alt')).toBe('media');
  });

  it('403 and 404 mean "not shared" / "not found"; a bad id never reaches the network', async () => {
    for (const [status, code] of [[403, 'not_shared'], [404, 'not_found'], [500, 'unavailable']] as const) {
      const lister = driveLister('k', (async () => new Response('{}', { status })) as unknown as typeof fetch);
      await expect(lister.folder(ID)).rejects.toMatchObject({ code });
    }
    const never = vi.fn();
    await expect(driveLister('k', never as unknown as typeof fetch).folder("x' or 1=1 or 'y")).rejects.toMatchObject({ code: 'not_found' });
    expect(never).not.toHaveBeenCalled();
  });
});

describe('the skipped / failed files report', () => {
  it('UTF-8 with a BOM, CRLF, the three columns, quotes doubled', () => {
    const csv = reportCsv([
      { path: 'אוסף/1950s', fileName: 'חתונה, "גדולה".docx', reason: 'A Google Docs file' },
      { path: 'Box 1', fileName: 'a\nb.txt', reason: 'Too large' },
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('"Path","File Name","Reason"');
    expect(lines[1]).toBe('"אוסף/1950s","חתונה, ""גדולה"".docx","A Google Docs file"');
    expect(lines[2]).toBe('"Box 1","a\nb.txt","Too large"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
  it('a cell that would start a formula is shown as text', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    for (const start of ['+', '-', '@', '\t']) expect(csvCell(`${start}1`).startsWith(`"'`)).toBe(true);
    expect(csvCell('plain')).toBe('"plain"');
  });
  it('names the file in ASCII', () => {
    expect(reportFileName('אוסף Levi 1950')).toBe('drive-import-Levi-1950-skipped.csv');
    expect(reportFileName('אוסף')).toBe('drive-import-folder-skipped.csv');
  });
});
