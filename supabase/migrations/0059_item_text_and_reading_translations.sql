-- 0059 — Text in this item: an approved transcription that may be published,
-- and the reading's own translations for reviewers.
--
-- Decision (30.12.2026, docs/decisions-item-text.md). 0024 kept the machine's
-- reading of a document — OCR, transcript, and their translations — for the
-- people cataloguing, never public. That stays true of the READING. What
-- changes: a content expert may now adopt the text written in an item (as
-- read, or corrected) into the record itself, `items.item_text`, and only
-- then is it published, like the title or the description, with its
-- translations made at publish. AGENTS.md rule 1 holds: AI output reaches
-- `items` only by a person's explicit act on /review/[id] or by choosing
-- "Approve with AI suggestions".
--
-- 1. `items.item_text` (+ `item_text_lang`, the language it is written in).
--    Nullable; set only through `review_item_with_text` below.
-- 2. `item_translations.field` may be 'item_text' — a PUBLIC field: the
--    existing policy publishes every field but 'transcript' as far as the
--    record is visible, so an unpublished record's rows stay invisible.
-- 3. `ai_analyses.translations` — the reading's own Hebrew and English of its
--    summary and OCR text, made in the same model call. On `ai_analyses`, so
--    experts and administrators only (0002), like the reading itself.
-- 4. `review_item_with_text(...)`: `review_item` (unchanged, still callable)
--    and then the item text, in one transaction, on the caller's session
--    (RLS decides, exactly as for review_item).
--
-- Undo: docs/RUNBOOK.md (0059).

begin;

alter table public.items
  add column if not exists item_text text,
  add column if not exists item_text_lang text;
alter table public.items drop constraint if exists items_item_text_check;
alter table public.items add constraint items_item_text_check check (
  (item_text is null or (length(btrim(item_text)) > 0 and length(item_text) <= 60000))
  and (item_text_lang is null or length(item_text_lang) <= 40)
  and (item_text is not null or item_text_lang is null)
);
comment on column public.items.item_text is
  'Text written in the item (a letter, a plaque, a certificate), adopted by a content expert from the reading or typed. Published with the record. Never written by the AI on its own (AGENTS.md rule 1).';

alter table public.item_translations drop constraint if exists item_translations_field_check;
alter table public.item_translations add constraint item_translations_field_check check (field in (
  'title', 'description', 'provenance', 'period', 'origin_place', 'transcript', 'item_text'
));

alter table public.ai_analyses add column if not exists translations jsonb;
alter table public.ai_analyses drop constraint if exists ai_analyses_translations_check;
alter table public.ai_analyses add constraint ai_analyses_translations_check check (
  translations is null or (jsonb_typeof(translations) = 'object' and octet_length(translations::text) <= 400000)
);
comment on column public.ai_analyses.translations is
  'The reading''s own translations, made in the same call: { "he": { "summary", "ocrText" }, "en": {...}, "sourceHash": {...} }. Experts only, like the reading.';

create or replace function public.review_item_with_text(
  p_item_id        uuid,
  p_status         item_status,
  p_title          text,
  p_category       item_category,
  p_description    text,
  p_community      community,
  p_provenance     text,
  p_keywords       text[],
  p_language       text,
  p_period         text,
  p_origin_place   text,
  p_access         access_level,
  p_fields         jsonb,
  p_item_text      text,
  p_item_text_lang text
)
returns items
language plpgsql
security invoker
set search_path = public
as $$
declare
  updated items;
  text_value text := nullif(btrim(coalesce(p_item_text, '')), '');
begin
  updated := review_item(p_item_id, p_status, p_title, p_category, p_description, p_community,
    p_provenance, p_keywords, p_language, p_period, p_origin_place, p_access, p_fields);
  if updated.id is null then
    return null;
  end if;
  update items set
    item_text = text_value,
    item_text_lang = case when text_value is null then null else nullif(btrim(coalesce(p_item_text_lang, '')), '') end
  where id = p_item_id
  returning * into updated;
  return updated;
end;
$$;
revoke all on function public.review_item_with_text(uuid, item_status, text, item_category, text, community, text, text[], text, text, text, access_level, jsonb, text, text) from public, anon;
grant execute on function public.review_item_with_text(uuid, item_status, text, item_category, text, community, text, text[], text, text, text, access_level, jsonb, text, text) to authenticated;

commit;
