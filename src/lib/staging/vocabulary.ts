import { CATEGORIES } from '@/lib/types';
import { resolveTerms, type VocabularyTerm } from '@/lib/vocabulary/thesaurus';
import type { DraftTree } from './tree';

/**
 * Categories and tags in a draft follow the archive's own vocabulary, as the
 * review screens do: a category is one of the item categories, and a tag is a
 * term the vocabulary already holds (under any spelling; saved as the
 * preferred one). Unknown tags are refused, never created here: experts add
 * new terms through the vocabulary first (0047). Pure.
 */

export interface VocabularyProblems {
  unknownCategories: string[];
  unknownTags: string[];
}

export function checkVocabulary(tree: DraftTree, vocabulary: Pick<VocabularyTerm, 'term' | 'variants'>[]): { tree: DraftTree; problems: VocabularyProblems } {
  const unknownCategories = new Set<string>();
  const unknownTags = new Set<string>();
  const canonical = (tags: string[]) => {
    const out: string[] = [];
    for (const tag of tags) {
      const [term] = resolveTerms(vocabulary as VocabularyTerm[], [tag]);
      if (!term) unknownTags.add(tag);
      else if (!out.includes(term)) out.push(term);
    }
    return out;
  };
  const category = (value: string | null) => {
    if (value && !(CATEGORIES as string[]).includes(value)) unknownCategories.add(value);
    return value;
  };
  const next: DraftTree = {
    folders: tree.folders.map((f) => ({ ...f, category: category(f.category), tags: canonical(f.tags) })),
    items: tree.items.map((i) => ({ ...i, category: category(i.category), tags: canonical(i.tags) })),
    files: tree.files,
  };
  return { tree: next, problems: { unknownCategories: [...unknownCategories], unknownTags: [...unknownTags] } };
}

export function hasProblems(problems: VocabularyProblems): boolean {
  return problems.unknownCategories.length > 0 || problems.unknownTags.length > 0;
}
