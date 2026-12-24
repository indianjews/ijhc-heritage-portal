import { CATEGORIES } from '@/lib/types';
import { resolveTerms, type VocabularyTerm } from '@/lib/vocabulary/thesaurus';
import { AI_DECIDES, type DraftTree } from './tree';

/**
 * Categories and tags in a draft follow the archive's own vocabulary, as the
 * review screens do: a category is one of the item categories, and a tag is a
 * term the vocabulary already holds is saved as its preferred spelling. A
 * category must be one of the item categories, or AI_DECIDES ("None — the AI
 * will decide"). Since PR #51 a tag the vocabulary does not hold is KEPT as
 * typed (trimmed, once): it is reported in `unknownTags` but is not a problem.
 * Publishing decides what becomes of it — a new vocabulary term when an expert
 * publishes (as on /review), a suggestion for experts otherwise. Pure.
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
      const kept = term ?? tag.trim();
      if (!term) unknownTags.add(kept);
      if (kept && !out.some((o) => o.toLowerCase() === kept.toLowerCase())) out.push(kept);
    }
    return out;
  };
  const category = (value: string | null) => {
    if (value && value !== AI_DECIDES && !(CATEGORIES as string[]).includes(value)) unknownCategories.add(value);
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
  // New tags are welcome (kept as typed); only a category outside the list is refused.
  return problems.unknownCategories.length > 0;
}
