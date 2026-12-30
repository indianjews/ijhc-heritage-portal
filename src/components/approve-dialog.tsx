'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Check, Loader2, Sparkles } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { useMessages } from '@/lib/i18n/provider';
import { categoryKey, communityKey } from '@/lib/i18n/labels';
import { approvalReview } from '@/lib/items/approval-body';
import type { AiPreview } from '@/lib/items/bulk-ai-fill';
import { fieldDef } from '@/lib/fields/registry';
import { normaliseChosen, type VocabularyTerm } from '@/lib/vocabulary/thesaurus';
import { CATEGORIES, type AccessLevel, type Community, type ItemCategory, type ItemField } from '@/lib/types';

/**
 * Approving one record from its /review card (PR #52): a dialog, never a
 * silent click. AGENTS.md rule 1 — AI output reaches `items` only by a
 * human's explicit choice — is the whole point of it:
 *
 * - When the record's own reading would add something, the dialog shows
 *   exactly what (the server's own preview: empty fields only, known tags
 *   only) and offers "Approve with AI suggestions" (the server fills those,
 *   from a fresh read — the browser only says whether) or "Approve without
 *   AI suggestions" (the record exactly as it stands).
 * - When there is nothing to add, one "Approve item" button.
 * - A record without a category gets a category picker here; "with AI" may
 *   leave it to the reading's suggested category when there is one.
 *
 * Both go through POST /api/items/bulk-review with one item, the same checks
 * as "Approve selected": the expert's session, a contributor's deletion
 * request refuses it, everything else per record. Focus starts on Cancel;
 * Escape closes; focus returns to the Approve button that opened it.
 */
type Loaded = {
  item: {
    id: string; title: string; description: string | null; category: ItemCategory | null; community: string | null;
    provenance: string | null; language: string | null; period: string | null; origin_place: string | null;
    access: AccessLevel; keywords: string[]; fields: Pick<ItemField, 'field_key' | 'value' | 'source'>[];
    contributor_delete_requested: boolean;
    item_text?: string | null;
    item_text_lang?: string | null;
  };
  familyIds: string[];
  suggestedCategory: ItemCategory | null;
  aiPreview: AiPreview | null;
};

const choice = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border px-5 py-2 text-start font-medium disabled:opacity-50';

export function ApproveDialog({ itemId, itemTitle, onClose, onApproved }: {
  itemId: string; itemTitle: string; onClose: () => void; onApproved: (message: string) => void;
}) {
  const t = useMessages();
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [vocabulary, setVocabulary] = useState<VocabularyTerm[]>([]);
  const [category, setCategory] = useState<ItemCategory | ''>('');
  const [busy, setBusy] = useState<'ai' | 'plain' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/items/bulk-review?id=${encodeURIComponent(itemId)}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((body) => {
        if (!body.ok) throw new Error(body.error?.message ?? t('review3.failed'));
        const row = body.data.items[0] as Loaded | undefined;
        if (!row) throw new Error(t('review3.changed'));
        setVocabulary(body.data.vocabulary);
        setLoaded({ ...row, aiPreview: row.aiPreview ?? null, suggestedCategory: row.suggestedCategory ?? null });
        setCategory(row.item.category ?? '');
      })
      .catch((e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : t('review3.failed')); });
    return () => controller.abort();
  }, [itemId, t]);

  const preview = loaded?.aiPreview ?? null;
  const needsCategory = Boolean(loaded) && !loaded!.item.category;
  // With AI, an empty category may be the reading's own suggestion; without, the reviewer must pick one.
  const canWithAi = Boolean(loaded) && Boolean(category || loaded!.suggestedCategory);
  const canPlain = Boolean(loaded) && Boolean(category);
  const deletion = Boolean(loaded?.item.contributor_delete_requested);

  async function approve(withAi: boolean) {
    if (!loaded || busy) return;
    setBusy(withAi ? 'ai' : 'plain');
    setError(null);
    try {
      const review = approvalReview(loaded, {
        category, access: loaded.item.access, keywords: normaliseChosen(vocabulary, loaded.item.keywords),
      });
      const response = await fetch('/api/items/bulk-review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adoptAiCategory: withAi, adoptAiOtherFields: withAi, items: [{ id: loaded.item.id, review }] }),
      });
      const body = await response.json().catch(() => null);
      const result = body?.ok ? body.data.results[0] : null;
      if (!result?.ok) throw new Error(result?.error?.message ?? body?.error?.message ?? t('review3.failed'));
      onApproved(t(withAi ? 'approve.doneWithAi' : 'approve.done', { title: loaded.item.title }));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('review3.failed'));
      setBusy(null);
    }
  }

  const rows: [string, React.ReactNode][] = preview ? [
    ...(preview.category ? [[t('approve.field.category'), t(categoryKey(preview.category as ItemCategory))] as [string, React.ReactNode]] : []),
    ...(preview.description ? [[t('approve.field.description'), <span key="d" dir="auto" className="line-clamp-3">{preview.description}</span>] as [string, React.ReactNode]] : []),
    ...(preview.community ? [[t('approve.field.community'), t(communityKey(preview.community as Community))] as [string, React.ReactNode]] : []),
    ...(preview.language ? [[t('approve.field.language'), <bdi key="l" dir="auto">{preview.language}</bdi>] as [string, React.ReactNode]] : []),
    ...(preview.period ? [[t('approve.field.period'), <bdi key="p" dir="auto">{preview.period}</bdi>] as [string, React.ReactNode]] : []),
    ...(preview.originPlace ? [[t('approve.field.origin'), <bdi key="o" dir="auto">{preview.originPlace}</bdi>] as [string, React.ReactNode]] : []),
    ...(preview.keywords?.length ? [[t('approve.field.tags'), <span key="k" dir="auto">{preview.keywords.join(', ')}</span>] as [string, React.ReactNode]] : []),
    // The text read from the file (0059): what "with AI suggestions" would publish on the record page.
    ...(preview.itemText ? [[t('approve.field.itemText'), <span key="it" dir="auto" className="line-clamp-4 whitespace-pre-wrap" data-preview-item-text>{preview.itemText}</span>] as [string, React.ReactNode]] : []),
    ...(preview.fields ?? []).map((field) => [fieldDef(field.key)?.label ?? field.key, <span key={field.key} dir="auto">{field.value}</span>] as [string, React.ReactNode]),
  ] : [];

  return (
    <Modal title={t('approve.title')} onClose={onClose} describedBy={`${id}-body`} initialFocus={cancel} closeDisabled={Boolean(busy)}>
      <div id={`${id}-body`} className="space-y-3" data-approve-dialog={loaded ? (preview ? 'with-ai' : 'no-ai') : 'loading'}>
        <p className="rounded-lg border border-rule-strong bg-paper-2 px-3 py-2 font-medium break-words" dir="auto">{itemTitle}</p>
        {!loaded && !error && <p role="status" className="inline-flex items-center gap-2 text-muted"><Loader2 size={16} className="animate-spin" aria-hidden />{t('review3.loading')}</p>}
        {loaded && preview && (
          <section aria-labelledby={`${id}-ai`} className="space-y-2 rounded-lg border border-primary/40 bg-primary-wash/50 p-3">
            <h3 id={`${id}-ai`} className="flex items-center gap-2 font-medium"><Sparkles size={16} aria-hidden />{t('approve.aiHeading')}</h3>
            <p className="text-sm text-ink">{t('approve.aiIntro')}</p>
            <dl className="grid gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[auto_minmax(0,1fr)]" data-ai-preview>
              {rows.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="font-medium text-ink">{label}</dt>
                  <dd className="min-w-0 break-words text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {loaded && !preview && <p className="text-sm text-ink" data-no-ai>{t('approve.noAi')}</p>}
        {loaded && needsCategory && (
          <div className="space-y-1.5">
            <label htmlFor={`${id}-category`} className="block font-medium">{t('approve.category')}</label>
            <select id={`${id}-category`} value={category} onChange={(e) => setCategory(e.target.value as ItemCategory | '')} disabled={Boolean(busy)}
              aria-describedby={`${id}-category-hint`} className="min-h-11 w-full rounded-lg border border-control bg-paper px-2">
              <option value="">{t('approve.categoryChoose')}</option>
              {CATEGORIES.map((value) => <option key={value} value={value}>{t(categoryKey(value))}</option>)}
            </select>
            <p id={`${id}-category-hint`} className="text-sm text-muted">
              {loaded.suggestedCategory && preview
                ? t('approve.categoryAiHint', { category: t(categoryKey(loaded.suggestedCategory)) })
                : t('approve.categoryRequired')}
            </p>
          </div>
        )}
        {deletion && <p role="alert" className="text-sm text-critical">{t('del.noBulk')}</p>}
      </div>
      {error && <p role="alert" className="mt-3 text-critical">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-3">
        <button ref={cancel} type="button" onClick={onClose} disabled={Boolean(busy)}
          className={`${choice} border-rule-strong bg-paper hover:bg-paper-2`}>{t('review4.cancel')}</button>
        {loaded && preview && (
          <>
            <button type="button" onClick={() => void approve(true)} disabled={Boolean(busy) || deletion || !canWithAi} data-approve="with-ai"
              className={`${choice} border-positive bg-paper text-[#166534] hover:bg-[#eef4fb]`}>
              {busy === 'ai' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Sparkles size={16} aria-hidden />}{t('approve.withAi')}
            </button>
            <button type="button" onClick={() => void approve(false)} disabled={Boolean(busy) || deletion || !canPlain} data-approve="without-ai"
              className={`${choice} border-control bg-paper text-ink hover:bg-[#eef4fb]`}>
              {busy === 'plain' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Check size={16} aria-hidden />}{t('approve.withoutAi')}
            </button>
          </>
        )}
        {loaded && !preview && (
          <button type="button" onClick={() => void approve(false)} disabled={Boolean(busy) || deletion || !canPlain} data-approve="plain"
            className={`${choice} border-positive bg-paper text-[#166534] hover:bg-[#eef4fb]`}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Check size={16} aria-hidden />}{t('approve.approveItem')}
          </button>
        )}
      </div>
    </Modal>
  );
}
