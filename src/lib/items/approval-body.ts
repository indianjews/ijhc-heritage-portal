import { fieldDef } from '@/lib/fields/registry';
import type { AccessLevel, ItemCategory, ItemField } from '@/lib/types';

/**
 * The approval body for one record, as /api/items/bulk-review takes it: the
 * record as it stands (its human and contributor values), with the
 * reviewer's category, access and tags. AI-sourced catalogue fields and
 * fields that live in columns are left out, so approving never copies the
 * reading by accident — AI values reach the record only when the reviewer
 * chose "with AI suggestions" and the server fills them (bulk-ai-fill.ts).
 * Pure and client-safe: the approval table, the card's Approve dialog and the
 * server's preview build it the same way.
 */
export interface ApprovalSource {
  item: {
    title: string; description: string | null; community: string | null; provenance: string | null;
    language: string | null; period: string | null; origin_place: string | null;
    fields: Pick<ItemField, 'field_key' | 'value' | 'source'>[];
    /** Already in the record (0059): sent back unchanged so neither choice clears it, and AI never replaces it. */
    item_text?: string | null;
    item_text_lang?: string | null;
  };
  familyIds: string[];
}

export function approvalReview(source: ApprovalSource, choice: { category: ItemCategory | '' | null; access: AccessLevel; keywords: string[] }): Record<string, unknown> {
  const { item } = source;
  return {
    title: item.title, description: item.description, category: choice.category || null,
    community: item.community, provenance: item.provenance, language: item.language,
    period: item.period, originPlace: item.origin_place, access: choice.access,
    keywords: choice.keywords, familyIds: source.familyIds,
    fields: item.fields.filter((field) => field.source !== 'ai' && !fieldDef(field.field_key)?.column)
      .map((field) => ({ key: field.field_key, value: field.value })),
    ...(item.item_text?.trim() ? { itemText: item.item_text, itemTextLang: item.item_text_lang ?? null } : {}),
  };
}
