// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  StagingError, applyOperation, applyOperations, effectiveFor, isEffectivelyExcluded, joinNotes, unionTags, validateTree,
  type DraftTree, type StagingFile, type StagingFolder, type StagingItem,
} from '@/lib/staging/tree';
import { checkVocabulary, hasProblems } from '@/lib/staging/vocabulary';
import { MAX_LOCAL_FILES, seedFromDrivePlan, seedFromLocal, stagingPath } from '@/lib/staging/seed';
import { metadataErrors } from '@/lib/staging/schema';

const folder = (id: string, parentId: string | null, extra: Partial<StagingFolder> = {}): StagingFolder =>
  ({ id, parentId, name: id, sortOrder: 0, noteText: null, category: null, tags: [], excluded: false, ...extra });
const item = (id: string, folderId: string | null, extra: Partial<StagingItem> = {}): StagingItem =>
  ({ id, folderId, label: id, sortOrder: 0, noteText: null, category: null, tags: [], excluded: false, ...extra });
const file = (id: string, itemId: string, extra: Partial<StagingFile> = {}): StagingFile => ({
  id, itemId, role: 'media', originalFileName: `${id}.jpg`, originalFolderPath: '', mimeType: 'image/jpeg', sizeBytes: 1, md5: null,
  sortOrder: 0, storagePath: `staging/d/${id}.jpg`, driveFileId: null, copyStatus: 'ready', ...extra,
});

/** root ─ 1950s ─ weddings ─ [w1]; root ─ [r1] */
function sample(): DraftTree {
  return {
    folders: [
      folder('root', null, { name: 'Levi', noteText: 'The Levi family collection.', tags: ['Levi family'], category: 'documents' }),
      folder('fifties', 'root', { name: '1950s', noteText: '  ', tags: ['1950s', 'levi family'] }),
      folder('weddings', 'fifties', { name: 'Weddings', noteText: 'Weddings in Bombay.', tags: ['Wedding'], category: 'material_culture' }),
    ],
    items: [
      item('w1', 'weddings', { noteText: 'Sara and David, 1954.', tags: ['Bombay', 'wedding'] }),
      item('w2', 'weddings', { sortOrder: 1, category: 'oral_histories' }),
      item('r1', 'root', { sortOrder: 0 }),
      item('top', null),
    ],
    files: [file('a', 'w1'), file('b', 'w1', { sortOrder: 1 }), file('c', 'w2'), file('d', 'r1'), file('e', 'top')],
  };
}

describe('inheritance', () => {
  it('text: every non-empty note from the root down, blank-line separated', () => {
    expect(effectiveFor(sample(), 'w1').text).toBe('The Levi family collection.\n\nWeddings in Bombay.\n\nSara and David, 1954.');
    expect(effectiveFor(sample(), 'top').text).toBeNull();
    expect(joinNotes([' a ', null, '', 'b'])).toBe('a\n\nb');
  });

  it('tags: the union, root first, each once whatever its case', () => {
    expect(effectiveFor(sample(), 'w1').tags).toEqual(['Levi family', '1950s', 'Wedding', 'Bombay']);
    expect(unionTags([['A', 'b'], ['a', 'B', ' c ']])).toEqual(['A', 'b', 'c']);
  });

  it('category: the closest one set wins, up to the root, else none', () => {
    expect(effectiveFor(sample(), 'w1').category).toBe('material_culture');
    expect(effectiveFor(sample(), 'w2').category).toBe('oral_histories');
    expect(effectiveFor(sample(), 'r1').category).toBe('documents');
    expect(effectiveFor(sample(), 'top').category).toBeNull();
  });

  it('the virtual folder path, root first', () => {
    expect(effectiveFor(sample(), 'w1').folderPath).toBe('Levi/1950s/Weddings');
    expect(effectiveFor(sample(), 'top').folderPath).toBe('');
  });

  it('exclusion cascades from a folder, and including it again restores the children as they were', () => {
    let tree = applyOperation(sample(), { op: 'updateItem', id: 'w2', excluded: true });
    tree = applyOperation(tree, { op: 'updateFolder', id: 'fifties', excluded: true });
    expect(isEffectivelyExcluded(tree, 'w1')).toBe(true);
    expect(isEffectivelyExcluded(tree, 'w2')).toBe(true);
    expect(isEffectivelyExcluded(tree, 'r1')).toBe(false);
    // The children's own flags were not touched.
    expect(tree.items.find((i) => i.id === 'w1')!.excluded).toBe(false);
    tree = applyOperation(tree, { op: 'updateFolder', id: 'fifties', excluded: false });
    expect(isEffectivelyExcluded(tree, 'w1')).toBe(false);
    expect(isEffectivelyExcluded(tree, 'w2')).toBe(true);
  });
});

describe('edits', () => {
  it('a folder cannot move into itself or anything below it', () => {
    expect(() => applyOperation(sample(), { op: 'moveFolder', id: 'fifties', parentId: 'fifties' })).toThrow(StagingError);
    expect(() => applyOperation(sample(), { op: 'moveFolder', id: 'root', parentId: 'weddings' })).toThrow(expect.objectContaining({ code: 'cycle' }));
    const moved = applyOperation(sample(), { op: 'moveFolder', id: 'weddings', parentId: 'root', index: 0 });
    expect(moved.folders.find((f) => f.id === 'weddings')).toMatchObject({ parentId: 'root', sortOrder: 0 });
    expect(moved.folders.find((f) => f.id === 'fifties')).toMatchObject({ sortOrder: 1 });
    validateTree(moved);
  });

  it('moves an item, renumbering both places; refuses an unknown folder', () => {
    const moved = applyOperation(sample(), { op: 'moveItem', id: 'w2', folderId: null, index: 0 });
    expect(moved.items.filter((i) => i.folderId === null).sort((a, b) => a.sortOrder - b.sortOrder).map((i) => i.id)).toEqual(['w2', 'top']);
    expect(moved.items.find((i) => i.id === 'w1')!.sortOrder).toBe(0);
    expect(() => applyOperation(sample(), { op: 'moveItem', id: 'w2', folderId: 'nowhere' })).toThrow(expect.objectContaining({ code: 'not_found' }));
  });

  it('reorders siblings only when the list names each exactly once', () => {
    const tree = applyOperation(sample(), { op: 'reorder', parentId: 'weddings', kind: 'item', ids: ['w2', 'w1'] });
    expect(tree.items.find((i) => i.id === 'w2')!.sortOrder).toBe(0);
    expect(tree.items.find((i) => i.id === 'w1')!.sortOrder).toBe(1);
    expect(() => applyOperation(sample(), { op: 'reorder', parentId: 'weddings', kind: 'item', ids: ['w1'] })).toThrow(expect.objectContaining({ code: 'bad_reorder' }));
    expect(() => applyOperation(sample(), { op: 'reorder', parentId: 'weddings', kind: 'item', ids: ['w1', 'w1'] })).toThrow(expect.objectContaining({ code: 'bad_reorder' }));
  });

  it('merges items: files in order, every distinct note kept, tags united, the category chosen or kept', () => {
    let tree = applyOperation(sample(), { op: 'updateItem', id: 'r1', noteText: 'A second page.', tags: ['Letter', 'Bombay'] });
    tree = applyOperation(tree, { op: 'mergeItems', ids: ['w1', 'r1', 'w2'], label: 'Wedding album' });
    const merged = tree.items.find((i) => i.id === 'w1')!;
    expect(tree.items.map((i) => i.id).sort()).toEqual(['top', 'w1']);
    expect(tree.files.filter((f) => f.itemId === 'w1').sort((a, b) => a.sortOrder - b.sortOrder).map((f) => f.id)).toEqual(['a', 'b', 'd', 'c']);
    expect(merged).toMatchObject({ label: 'Wedding album', noteText: 'Sara and David, 1954.\n\nA second page.', tags: ['Bombay', 'wedding', 'Letter'], category: 'oral_histories' });
    const chosen = applyOperation(sample(), { op: 'mergeItems', ids: ['w1', 'w2'], category: 'documents' });
    expect(chosen.items.find((i) => i.id === 'w1')!.category).toBe('documents');
    expect(() => applyOperation(sample(), { op: 'mergeItems', ids: ['w1', 'w1'] })).toThrow(expect.objectContaining({ code: 'merge_needs_two' }));
    validateTree(tree);
  });

  it('splits a multi-page item: the first page keeps the note; each other page becomes an item beside it', () => {
    let n = 0;
    const tree = applyOperation(sample(), { op: 'splitItem', id: 'w1' }, () => `new-${++n}`);
    expect(tree.items.find((i) => i.id === 'w1')!.noteText).toBe('Sara and David, 1954.');
    expect(tree.items.find((i) => i.id === 'new-1')).toMatchObject({ folderId: 'weddings', label: 'b', noteText: null, tags: ['Bombay', 'wedding'], sortOrder: 1 });
    expect(tree.items.find((i) => i.id === 'w2')!.sortOrder).toBe(2);
    expect(tree.files.find((f) => f.id === 'b')!.itemId).toBe('new-1');
    expect(tree.files.find((f) => f.id === 'b')!.originalFileName).toBe('b.jpg');
    expect(() => applyOperation(sample(), { op: 'splitItem', id: 'w2' })).toThrow(expect.objectContaining({ code: 'nothing_to_split' }));
    validateTree(tree);
  });

  it('moving a file out of an item leaves no empty item behind', () => {
    const tree = applyOperation(sample(), { op: 'moveFile', id: 'e', itemId: 'r1' });
    expect(tree.items.some((i) => i.id === 'top')).toBe(false);
    expect(tree.files.filter((f) => f.itemId === 'r1').map((f) => [f.id, f.sortOrder])).toEqual([['d', 0], ['e', 1]]);
  });

  it('creates, renames and deletes folders; only an empty one can go; depth is capped', () => {
    let tree = applyOperations(sample(), [
      { op: 'createFolder', id: 'new', parentId: 'root', name: ' Letters ' },
      { op: 'updateFolder', id: 'new', name: 'Letters 1950' },
    ]);
    expect(tree.folders.find((f) => f.id === 'new')).toMatchObject({ name: 'Letters 1950', parentId: 'root', sortOrder: 1 });
    expect(() => applyOperation(tree, { op: 'deleteFolder', id: 'weddings' })).toThrow(expect.objectContaining({ code: 'folder_not_empty' }));
    tree = applyOperation(tree, { op: 'deleteFolder', id: 'new' });
    expect(tree.folders.some((f) => f.id === 'new')).toBe(false);
    let deep = sample();
    let parent = 'weddings';
    for (let level = 4; level <= 10; level++) { deep = applyOperation(deep, { op: 'createFolder', id: `l${level}`, parentId: parent, name: `L${level}` }); parent = `l${level}`; }
    expect(() => applyOperation(deep, { op: 'createFolder', id: 'l11', parentId: parent, name: 'L11' })).toThrow(expect.objectContaining({ code: 'too_deep' }));
  });

  it('edits never change the input tree', () => {
    const before = sample();
    const snapshot = JSON.stringify(before);
    applyOperations(before, [{ op: 'mergeItems', ids: ['w1', 'w2'] }, { op: 'updateFolder', id: 'root', excluded: true }]);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it('validateTree refuses an item without files, a dangling reference, a cycle', () => {
    expect(() => validateTree({ ...sample(), files: sample().files.filter((f) => f.itemId !== 'top') })).toThrow(expect.objectContaining({ code: 'item_without_files' }));
    expect(() => validateTree({ ...sample(), items: [...sample().items, item('x', 'ghost')], files: [...sample().files, file('z', 'x')] })).toThrow(expect.objectContaining({ code: 'broken_tree' }));
    const looped = sample();
    looped.folders.find((f) => f.id === 'root')!.parentId = 'weddings';
    expect(() => validateTree(looped)).toThrow(StagingError);
  });
});

describe('vocabulary', () => {
  const vocabulary = [{ term: 'Wedding', variants: ['Weddings', 'wedding'] }, { term: 'Bombay', variants: ['Mumbai'] }, { term: 'Levi family', variants: [] }, { term: '1950s', variants: [] }];
  it('saves tags as the preferred terms and refuses unknown tags and categories', () => {
    const ok = checkVocabulary({ ...sample(), items: [item('w1', 'weddings', { tags: ['Mumbai', 'weddings', 'Wedding'] })], files: [file('a', 'w1')] }, vocabulary);
    expect(hasProblems(ok.problems)).toBe(false);
    expect(ok.tree.items[0].tags).toEqual(['Bombay', 'Wedding']);
    const bad = checkVocabulary({ ...sample(), items: [item('w1', null, { tags: ['Invented'], category: 'paintings' })], files: [file('a', 'w1')] }, vocabulary);
    expect(bad.problems).toEqual({ unknownCategories: ['paintings'], unknownTags: ['Invented'] });
  });
});

describe('seeding a draft', () => {
  it('local: mirrors folders, groups pages by name, puts the .txt into the note, and says what it left out', () => {
    let n = 0;
    const seed = seedFromLocal('draft-1', [
      { name: 'wedding__2.jpg', relativePath: 'Levi/1950s/wedding__2.jpg', type: 'image/jpeg', size: 10 },
      { name: 'wedding__1.jpg', relativePath: 'Levi/1950s/wedding__1.jpg', type: 'image/jpeg', size: 10 },
      { name: 'wedding.txt', relativePath: 'Levi/1950s/wedding.txt', type: 'text/plain', size: 30, text: '\uFEFFSara and David\r\n' },
      { name: 'song.mp3', relativePath: 'Levi/song.mp3', type: 'audio/mpeg', size: 10 },
      { name: 'huge.pdf', relativePath: 'Levi/huge.pdf', type: 'application/pdf', size: 60 * 1024 * 1024 },
      { name: 'lonely.txt', relativePath: 'Levi/lonely.txt', type: 'text/plain', size: 3, text: 'hi' },
      { name: 'scan.tif', relativePath: 'Levi/scan.tif', type: '', size: 10 },
    ], () => `id-${++n}`);
    expect(seed.tree.folders.map((f) => [f.name, f.parentId === null])).toEqual([['Levi', true], ['1950s', false]]);
    const wedding = seed.tree.items.find((i) => i.label === 'wedding')!;
    expect(wedding.noteText).toBe('Sara and David');
    const pages = seed.tree.files.filter((f) => f.itemId === wedding.id).sort((a, b) => a.sortOrder - b.sortOrder);
    expect(pages.map((p) => p.originalFileName)).toEqual(['wedding__1.jpg', 'wedding__2.jpg']);
    expect(pages.every((p) => p.storagePath!.startsWith('staging/draft-1/') && p.copyStatus === 'pending')).toBe(true);
    expect(seed.tree.files.find((f) => f.originalFileName === 'scan.tif')!.mimeType).toBe('image/tiff');
    expect(Object.fromEntries(seed.skipped.map((s) => [s.fileName, s.reasonKey]))).toEqual({ 'song.mp3': 'unsupported_type', 'huge.pdf': 'too_large', 'lonely.txt': 'orphan_text' });
    validateTree(seed.tree);
    expect(MAX_LOCAL_FILES).toBe(1000);
    expect(stagingPath('d', 'f', 'חתונה.jpg')).toBe('staging/d/f-file.jpg');
  });

  it('Drive: pages wait for the worker with their Drive ids; the .txt is a text file it reads into the note', () => {
    const seed = seedFromDrivePlan('draft-2', {
      rootName: 'Levi', skipped: [{ path: 'Levi', fileName: 'Notes', mimeType: 'application/vnd.google-apps.document', sizeBytes: null, reasonKey: 'google_workspace_doc' }],
      summary: { items: 1, files: 2, bytes: 2, skipped: 1 },
      items: [{
        key: 'levi/w', name: 'w', folderPath: 'Levi/1950s',
        media: [{ id: 'driveFile0001', name: 'w.jpg', mimeType: 'image/jpeg', type: 'image/jpeg', sizeBytes: 1, md5: 'm', folderPath: 'Levi/1950s' }],
        text: { id: 'driveFile0002', name: 'w.txt', mimeType: 'text/plain', sizeBytes: 1, md5: null, folderPath: 'Levi/1950s' },
      }],
    });
    expect(seed.tree.folders.map((f) => f.name)).toEqual(['Levi', '1950s']);
    expect(seed.tree.files.map((f) => [f.role, f.driveFileId, f.copyStatus, f.storagePath?.startsWith('staging/draft-2/') ?? null]))
      .toEqual([['media', 'driveFile0001', 'pending', true], ['text', 'driveFile0002', 'pending', null]]);
    expect(seed.skipped).toHaveLength(1);
  });
});

describe('batch answers before publishing', () => {
  it('needs dating, copyright (and a collector when credited) and consent', () => {
    expect(metadataErrors({})).toEqual(expect.arrayContaining(['bulk.err.consent']));
    expect(metadataErrors({ periodUnknown: true, creditRequired: false, consentVersion: 'v1' })).toEqual([]);
    expect(metadataErrors({ period: '1954', creditRequired: true, consentVersion: 'v1' }).length).toBeGreaterThan(0);
  });
});
