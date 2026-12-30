# Decision: the text written in an item, and translations for reviewers (0059, PR #56)

Recorded 30.12.2026. Chosen by the project lead as "A and 1" from the options proposed before coding.

## The question

The machine reading already extracts the words written in a photograph or document (`ai_analyses.ocr_text`,
corrected by a reviewer into `ocr_text_corrected`). That table is experts-only, and AGENTS.md rule 1 says
the public portal reads `items` only. Showing that text on `/portal/[id]` therefore needed either a new
published field or a change of rules. Separately, reviewers had to press "Translate" on every record.

## What was decided

**A — a published field, adopted only by a person.**

- `items.item_text` (≤ 60,000 characters, never blank) and `items.item_text_lang` (the language it is written
  in, as the reviewer recorded it). Published with the record like its title, so anon reads it on a published
  row, which is exactly what the portal page needs.
- It is set **only** by a reviewer's decision:
  - in the workbench, through "Use the text read from the file" (which copies the reading's text, the
    correction first), an edit, or typing;
  - or by the `/review` Approve dialog's "with AI suggestions", whose preview shows the text, and only when
    the record has none yet. "Without AI" never fills it, and neither choice clears or replaces text the
    record already has.
- It is saved with the decision in one transaction: `review_item_with_text` calls `review_item` and then
  sets the text (security invoker, so RLS decides exactly as before).
- `item_translations.field` may be `'item_text'`. Those rows follow the item's visibility (the 0024
  policy, untouched). The reading's own text (`'transcript'`) stays experts-only.
- On publication the item text is translated into every published language except its own, English
  included, in one batched call. The record page leads with the visitor's language and keeps the text as
  written one disclosure away (`<details>`, with `lang` and `dir="auto"`). Nothing renders when there is no
  item text.

**1 — translations in the same call, then cached on open.**

- The reading prompt also asks for Hebrew and English of its summary and of the OCR text (the OCR only
  under ~6,000 characters). There is no extra model call. The answer is stored in `ai_analyses.translations`,
  experts-only, with a fingerprint of the text it was made from: a corrected text shows no stale translation.
- It is stored only by the queued (background) reading. The live `/upload` path drops it: it is never sent to
  a contributor's browser, and `/api/items` never accepts it from one.
- Opening `/review/[id]` shows the record in the reviewer's language (Hebrew or English) with no button.
  Whatever is still missing is made **once**, for that language only, through `meteredClient`, and cached in
  `item_translations`. A tab does not ask twice. Past the daily cap, or when the translator is down, a quiet
  `role="status"` note says so and the original stays. "Show original / הצג מקור" (`aria-pressed`) swaps
  back.
- The `/review` list shows only what is already stored (the reading's summary translation). It never calls
  the model.

## What did not change

- Who can do what: experts and administrators review; nobody else writes `item_text`.
- `/my-space` and `/share/*` read no reading and show no item text. A share link shows a published item as
  the portal's card data, and this PR adds nothing there.
- The manual TranslationDeck stays for corrections and for the other languages.

## Undo

See `docs/RUNBOOK.md`, row 0059.
