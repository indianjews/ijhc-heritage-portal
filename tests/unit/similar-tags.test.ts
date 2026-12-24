// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bilingual, existingTerm, fold, suggestTags } from '@/lib/vocabulary/similar';
import { AI_DECIDES, effectiveFor, type DraftTree } from '@/lib/staging/tree';
import { inheritedCategory, nodeEffective } from '@/lib/staging/view';
import { checkVocabulary, hasProblems } from '@/lib/staging/vocabulary';

/**
 * Similar tags in Hebrew and English (PR #51): instant, pure, no model call —
 * by spelling, typo, translation and curated meaning. And the separate
 * "None (AI will decide)" category.
 */

const TERMS = [
  { id: '1', term: 'Wedding', variants: ['Weddings', 'חתונה'], labels: { he: 'חתונה', en: 'Wedding' } },
  { id: '2', term: 'Ketubah', variants: ['כתובה'] },
  { id: '3', term: 'Synagogue', variants: ['Shul', 'בית כנסת'] },
  { id: '4', term: 'Mumbai', variants: ['Bombay', 'מומבאי'] },
  { id: '5', term: 'Cochin', variants: ['קוצ׳ין'] },
  { id: '6', term: 'Purim', variants: ['פורים'] },
  { id: '7', term: 'Torah scroll', variants: ['ספר תורה'] },
];
const names = (query: string) => suggestTags(TERMS, query).map((s) => `${s.term}:${s.match}`);

describe('suggestTags', () => {
  it('“חתונה” and “wedding” find Wedding first, and the related Ketubah', () => {
    expect(names('חתונה')).toEqual(['Wedding:exact', 'Ketubah:related']);
    expect(names('wedding')).toEqual(['Wedding:exact', 'Ketubah:related']);
  });
  it('“bride” and “כלה” — words that are not terms — bring the wedding terms by meaning', () => {
    expect(names('bride').sort()).toEqual(['Ketubah:related', 'Wedding:related']);
    expect(names('כלה').sort()).toEqual(['Ketubah:related', 'Wedding:related']);
  });
  it('a typo, a variant, a prefix, and Hebrew with or without a geresh', () => {
    expect(names('weding')[0]).toBe('Wedding:fuzzy');
    expect(names('bomb')).toEqual(['Mumbai:prefix']);
    expect(names('קוצין')).toEqual(['Cochin:exact']);
    expect(names('scroll')[0]).toBe('Torah scroll:prefix');
  });
  it('festivals: “חג” brings Purim; places: “Kerala” brings Cochin', () => {
    expect(names('חג')).toContain('Purim:related');
    expect(names('kerala')).toContain('Cochin:related');
  });
  it('leaves out what is already chosen (any spelling), and caps the list', () => {
    expect(names('חתונה')).toContain('Wedding:exact');
    expect(suggestTags(TERMS, 'חתונה', { exclude: ['wedding'] }).map((s) => s.term)).toEqual(['Ketubah']);
    expect(suggestTags(TERMS, 'wedding', { limit: 1 })).toHaveLength(1);
    expect(suggestTags(TERMS, '   ')).toEqual([]);
  });
  it('shows each term in both languages when it can', () => {
    expect(bilingual(TERMS[0])).toEqual({ he: 'חתונה', en: 'Wedding' });
    expect(bilingual(TERMS[1])).toEqual({ he: 'כתובה', en: 'Ketubah' });
  });
  it('resolves a full spelling in either language to the preferred term', () => {
    expect(existingTerm(TERMS, 'shul')).toBe('Synagogue');
    expect(existingTerm(TERMS, 'בית כנסת')).toBe('Synagogue');
    expect(existingTerm(TERMS, 'Mehndi night')).toBeNull();
    expect(fold('קוצ׳ין')).toBe(fold("קוצ'ין"));
  });
});

describe('“None (AI will decide)”', () => {
  const tree: DraftTree = {
    folders: [
      { id: 'a', parentId: null, name: 'Levi', sortOrder: 0, noteText: null, category: 'documents', tags: [], excluded: false },
      { id: 'b', parentId: 'a', name: '1950s', sortOrder: 0, noteText: null, category: AI_DECIDES, tags: [], excluded: false },
    ],
    items: [
      { id: 'i', folderId: 'b', label: 'Letter', sortOrder: 0, noteText: null, category: null, tags: [], excluded: false },
      { id: 'j', folderId: 'a', label: 'Photo', sortOrder: 0, noteText: null, category: null, tags: [], excluded: false },
    ],
    files: [],
  } as DraftTree;

  it('stops an inherited category: the item publishes with none, and the screen says the AI decides', () => {
    expect(effectiveFor(tree, 'i').category).toBeNull();
    expect(effectiveFor(tree, 'j').category).toBe('documents');
    expect(nodeEffective(tree, { kind: 'item', id: 'i' })).toMatchObject({ category: null, aiDecides: true, categoryFrom: { kind: 'folder', name: '1950s' } });
  });
  it('the inherit choice names what it would give, and from which folder', () => {
    expect(inheritedCategory(tree, { kind: 'item', id: 'j' })).toEqual({ category: 'documents', aiDecides: false, from: 'Levi' });
    expect(inheritedCategory(tree, { kind: 'item', id: 'i' })).toEqual({ category: null, aiDecides: true, from: '1950s' });
    expect(inheritedCategory(tree, { kind: 'folder', id: 'a' })).toBeNull();
  });
  it('is a valid value for the vocabulary check; a new tag is kept, not a problem', () => {
    const withTag = { ...tree, items: [{ ...tree.items[0], tags: ['Mehndi night'] }, tree.items[1]] };
    const checked = checkVocabulary(withTag, [{ term: 'Wedding', variants: [] }]);
    expect(hasProblems(checked.problems)).toBe(false);
    expect(checked.problems.unknownTags).toEqual(['Mehndi night']);
    expect(checked.tree.items[0].tags).toEqual(['Mehndi night']);
  });
});
