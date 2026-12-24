import { describe, expect, it } from 'vitest';
import { coalesce, withConcurrency } from '@/lib/staging/client';
import { folderPathOf } from '@/lib/staging/seed';
import type { DraftTree, StagingFile, StagingFolder, StagingItem } from '@/lib/staging/tree';
import { folderCounts, moveTargets, nodeEffective, pagesOf, publishSummary } from '@/lib/staging/view';

/** The workbench's pure helpers: what a node publishes with, counts, and where it may move. */

const folder = (id: string, parentId: string | null, over: Partial<StagingFolder> = {}): StagingFolder =>
  ({ id, parentId, name: id, sortOrder: 0, noteText: null, category: null, tags: [], excluded: false, ...over });
const item = (id: string, folderId: string | null, over: Partial<StagingItem> = {}): StagingItem =>
  ({ id, folderId, label: id, sortOrder: 0, noteText: null, category: null, tags: [], excluded: false, ...over });
const file = (id: string, itemId: string, over: Partial<StagingFile> = {}): StagingFile => ({
  id, itemId, role: 'media', originalFileName: `${id}.jpg`, originalFolderPath: '', mimeType: 'image/jpeg', sizeBytes: 1,
  md5: null, sortOrder: 0, storagePath: null, driveFileId: null, copyStatus: 'ready', ...over,
});

const tree: DraftTree = {
  folders: [
    folder('a', null, { noteText: 'A', category: 'documents', tags: ['x'] }),
    folder('b', 'a', { noteText: 'B', excluded: true }),
    folder('c', 'b', { tags: ['y'] }),
    folder('d', null),
  ],
  items: [item('i1', 'c', { noteText: 'I' }), item('i2', 'a'), item('i3', null)],
  files: [
    file('f2', 'i1', { sortOrder: 1, copyStatus: 'pending' }), file('f1', 'i1'),
    file('t1', 'i1', { role: 'text', sortOrder: 2 }), file('g', 'i2', { copyStatus: 'failed' }), file('h', 'i3'),
  ],
};

describe('nodeEffective', () => {
  it('an item: notes root-first, the closest category and where from, every tag, and the excluding ancestor', () => {
    expect(nodeEffective(tree, { kind: 'item', id: 'i1' })).toEqual({
      text: 'A\n\nB\n\nI', tags: ['x', 'y'], category: 'documents', aiDecides: false, categoryFrom: { kind: 'folder', name: 'a' },
      excluded: true, excludedBy: 'b', folderPath: 'a/b/c', path: ['a', 'b', 'c'],
    });
  });
  it('a folder: what its items inherit; its own exclusion is not "by an ancestor"', () => {
    expect(nodeEffective(tree, { kind: 'folder', id: 'b' })).toMatchObject({ text: 'A\n\nB', excluded: true, excludedBy: null, categoryFrom: { kind: 'folder', name: 'a' } });
    expect(nodeEffective(tree, { kind: 'folder', id: 'a' })).toMatchObject({ categoryFrom: { kind: 'self' } });
  });
});

describe('counts', () => {
  it('pages are the media files in order; folder counts reach every depth', () => {
    expect(pagesOf(tree, 'i1').map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(folderCounts(tree, 'a')).toEqual({ subfolders: 2, included: 1, excluded: 1, copying: 1, failed: 1 });
  });
  it('the publish summary counts included items and the files they still wait for', () => {
    expect(publishSummary(tree)).toEqual({ included: 2, excluded: 1, copying: 0 });
  });
});

describe('moveTargets', () => {
  it('a folder cannot go into itself or anything inside it; an item can go anywhere', () => {
    const allowed = (moving: Parameters<typeof moveTargets>[1]) => moveTargets(tree, moving).filter((x) => x.allowed).map((x) => x.id);
    expect(allowed({ kind: 'folder', id: 'b' })).toEqual([null, 'a', 'd']);
    expect(allowed({ kind: 'item', id: 'i1' })).toEqual([null, 'a', 'b', 'c', 'd']);
  });
});

describe('client helpers', () => {
  it('coalesce folds consecutive edits of one node and keeps everything else', () => {
    let ops = coalesce([], { op: 'updateItem', id: 'i1', noteText: 'a' });
    ops = coalesce(ops, { op: 'updateItem', id: 'i1', noteText: 'ab', category: 'documents' });
    ops = coalesce(ops, { op: 'updateItem', id: 'i2', excluded: true });
    ops = coalesce(ops, { op: 'updateItem', id: 'i1', tags: ['x'] });
    expect(ops).toEqual([
      { op: 'updateItem', id: 'i1', noteText: 'ab', category: 'documents' },
      { op: 'updateItem', id: 'i2', excluded: true },
      { op: 'updateItem', id: 'i1', tags: ['x'] },
    ]);
  });
  it('withConcurrency never runs more than the limit at once and runs every task', async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await withConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running += 1; peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1; done.push(n);
    });
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it('the browser places a file in a folder exactly as the server does', () => {
    expect(folderPathOf('Levi/1950s/wedding.jpg')).toBe('Levi/1950s');
    expect(folderPathOf(undefined)).toBe('');
  });
});
