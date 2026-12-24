'use client';
import { SearchInput } from '@/components/search-input';
import { TagPicker } from './tag-picker';
export { TagPicker } from './tag-picker';

import { replacementFits, replaceReviewText, type ContributorText } from '@/lib/ai/replace-text';
import { buttonClass } from '@/components/primitives';
import { useMemo, useState } from 'react';
import { Eye, Languages, Loader2, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { AiRating } from '@/components/ai-rating';
import { FieldSheet } from '@/components/field-sheet';
import type { PickableLanguage } from '@/components/language-picker';
import { BackgroundNote } from '@/components/background-note';
import { SimulatedNotice } from '@/components/primitives';
import type { AnalysisResult } from '@/lib/ai/types';
import type { FieldValue } from '@/lib/fields/registry';
import { formatBytes } from '@/lib/utils';
import { materialLanguage } from '@/lib/i18n/material';

/**
 * What the archive found, before anything is submitted.
 *
 * The contributor may rewrite the description and the tags. What they write is
 * *theirs* — it lands in `items.contributor_description` and
 * `items.contributor_keywords`, beside the machine's version rather than on top
 * of it, and a volunteer decides what becomes the record. Accepting the
 * machine's text unchanged does not publish machine text.
 *
 * The panel can be closed. It is a working surface, not a wall between the
 * contributor and the submit button, and someone who has read it once should
 * not have to scroll past it again.
 *
 * There is no confidence percentage here. See ADR-012: the number is a model's
 * opinion of itself, it clustered on 0.95, and a reviewer can do nothing with
 * it. What each suggestion rests on is shown instead — and since the tree
 * arrived, the number decides only whether a field appears at all (70%, in
 * suggestions.ts). It is never shown, because it is not what anyone checks.
 */

export interface Draft {
  contributorText?: ContributorText;
  title: string;
  description: string;
  keywords: string[];
  /**
   * The catalogue fields, held per record rather than per file. A record is
   * what gets catalogued; five pages of one prayer book have one place of
   * origin between them, not five.
   */
  fields: FieldValue[];
  /**
   * The contributor's corrections to what the machine read off this file.
   * Absent means untouched. Per file, like the reading itself.
   */
  reading?: Partial<Record<'ocrText' | 'transcript', string>>;
}

export interface PreReviewEntry {
  id: string;
  fileName: string;
  previewUrl: string | null;
  analysis: AnalysisResult | null;
  analysisError: string | null;
  metadata: { mimeType: string; byteSize: number; width?: number; height?: number };
  durationMs: number | null;
  /**
   * The path this reading came from and the proof it is the caller's.
   *
   * Carried here only so the language switch under the scanned text can spend
   * it: at pre-review there is no record and no session, so the grant minted at
   * /api/uploads/sign is the only claim a contributor has to make.
   */
  path: string;
  grant: string;
  expiresAt: number;
  /**
   * Every language of this reading, made in one call as the screen opened.
   *
   * Null until it lands, and null forever for a passage too long to render
   * five times over. The switch reads it first and falls through to a single
   * call when a language is not here, so a missing head start costs a wait and
   * never a feature.
   */
  translations: Record<string, Record<string, string>> | null;
}

export interface OfferedTerm {
  term: string;
  variants: string[];
}

export function PreReview({
  entries,
  drafts,
  onDraftChange,
  groups,
  simulated,
  hidden,
  onHiddenChange,
  onSubmit,
  submitting,
  blocked,
  vocabulary,
  expert = false,
  languages,
  rating,
  onRating,
}: {
  entries: PreReviewEntry[];
  drafts: Record<string, Draft>;
  onDraftChange: (id: string, draft: Draft) => void;
  /**
   * Which files become which records, as file ids (lib/upload/groups.ts). One
   * group is one record: its first file carries the title and the catalogue
   * sheet. A single group is the old "one item" layout.
   */
  groups: string[][];
  simulated: boolean;
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  onSubmit: () => void;
  submitting: boolean;
  /** The terms have not been agreed to yet. */
  blocked: boolean;
  /** The complete vocabulary. New terms remain suggestions for expert review. */
  vocabulary: OfferedTerm[];
  expert?: boolean;
  /**
   * The languages the archive publishes in, for the switch under the scanned
   * text. Read from `archive_languages` on the server and handed down, so
   * adding Judeo-Arabic stays a row rather than a deploy.
   */
  languages: PickableLanguage[];
  /** "How accurate was the AI's reading?" See AiRating. */
  rating: number | null;
  onRating: (value: number | null) => void;
}) {
  const t = useMessages();
  const [edited, setEdited] = useState(false);
  const [tagsBusy, setTagsBusy] = useState(false);
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [applied, setApplied] = useState<number | null>(null);
  const preview = replaceReviewText(entries, drafts, find, replacement);
  const canReplace = preview.count > 0 && replacement.trim().length > 0 && replacementFits(preview.drafts);
  const changeDraft = (id: string, draft: Draft) => {
    setEdited(true);
    setConfirming(false);
    onDraftChange(id, draft);
  };
  const many = groups.length > 1;
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const submitButton = (
    <>
    {blocked && (
      <p className="mb-3 rounded-lg border-s-[3px] border-caution bg-accent-wash px-3 py-2 text-sm text-caution">
        {t('prereview.tickTheBox')}
      </p>
    )}
    <button
      onClick={onSubmit}
      disabled={submitting || tagsBusy || blocked}
      className="flex h-14 w-full items-center justify-center gap-2 rounded-full bg-accent-strong font-medium text-paper transition-colors duration-200 hover:bg-accent disabled:pointer-events-none disabled:opacity-60"
    >
      {submitting ? (
        <>
          <Loader2 size={17} className="animate-spin" /> {t('prereview.submitting')}
        </>
      ) : many ? (
        t('prereview.submitMany', { count: groups.length })
      ) : (
        t('prereview.submit')
      )}
    </button>
    </>
  );

  if (hidden) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => onHiddenChange(false)}
          className="flex h-11 items-center gap-2 rounded-full border border-rule bg-paper px-5 font-medium transition-colors duration-200 hover:border-accent-strong"
        >
          <Eye size={17} />
          {t('prereview.show')}
        </button>
        {submitButton}
      </div>
    );
  }

  return (
    <section className="card bg-paper-2/60">
      <header className="flex items-start gap-4 border-b border-rule px-6 py-5">
        <div className="flex-1">
          <h2 className="font-display text-xl sm:text-2xl">{t('prereview.heading')}</h2>
          <p className="mt-1 text-sm text-muted">{t('prereview.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => onHiddenChange(true)}
          className="rounded-md p-2 text-muted transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <X size={20} />
          <span className="sr-only">{t('prereview.hide')}</span>
        </button>
      </header>

      <div className="space-y-8 px-6 py-6">
        {submitButton}
        {edited && (
          <fieldset disabled={submitting} className="min-w-0 space-y-3 rounded-xl border border-rule bg-paper p-4">
            <legend className="px-1 font-medium">{t('replace.heading')}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="min-w-0"><span className="mb-1 block">{t('replace.find')}</span>
                <SearchInput type="text" value={find} onChange={(e) => { setFind(e.target.value); setConfirming(false); setApplied(null); }} maxLength={200}
                  className="h-11 w-full rounded-lg border border-control px-3 focus:outline-2 focus:outline-accent-strong" />
              </label>
              <label className="min-w-0"><span className="mb-1 block">{t('replace.with')}</span>
                <input value={replacement} onChange={(e) => { setReplacement(e.target.value); setConfirming(false); setApplied(null); }} dir="auto" maxLength={200}
                  className="h-11 w-full rounded-lg border border-control px-3 focus:outline-2 focus:outline-accent-strong" />
              </label>
            </div>
            <p className="text-sm text-muted">{t('replace.scope')}</p>
            <p aria-live="polite">{applied === null ? t('replace.count', { count: preview.count }) : t('replace.applied', { count: applied })}</p>
            {preview.count > 0 && !replacementFits(preview.drafts) && <p role="alert">{t('replace.tooLong')}</p>}
            {confirming ? (
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={!canReplace} className={buttonClass('primary', 'min-h-11 h-auto py-2')} onClick={() => {
                  for (const [id, draft] of Object.entries(preview.drafts)) {
                    if (draft !== drafts[id]) onDraftChange(id, draft);
                  }
                  setApplied(preview.count);
                  setConfirming(false);
                }}>{t('replace.confirm', { count: preview.count })}</button>
                <button type="button" className={buttonClass('quiet')} onClick={() => setConfirming(false)}>{t('replace.cancel')}</button>
              </div>
            ) : (
              <button type="button" disabled={!canReplace} className={buttonClass('quiet', 'min-h-11 h-auto py-2')} onClick={() => setConfirming(true)}>{t('replace.action')}</button>
            )}
          </fieldset>
        )}
        {simulated && <SimulatedNotice label={t('common.simulated')} />}

        {groups.map((ids, g) => {
          const members = ids.map((id) => byId.get(id)).filter((e): e is PreReviewEntry => Boolean(e));
          if (!members.length) return null;
          const first = members[0];
          // A record of one file keeps its sheet inside its own panel; a record
          // of several pages gets one sheet under them all, seeded from every
          // page, because per-page sheets would ask the same question of each.
          const pages = members.length > 1;
          const panels = members.map((entry, index) => (
            <EntryPanel
              vocabulary={vocabulary}
              expert={expert}
              tagsBusy={tagsBusy || submitting}
              onTagBusyChange={setTagsBusy}
              key={entry.id}
              entry={entry}
              index={index}
              total={members.length}
              draft={drafts[entry.id] ?? EMPTY_DRAFT}
              onChange={(draft) => changeDraft(entry.id, draft)}
              showTitle={many && index === 0}
              showFields={many && !pages}
              /* Every language but the one the item's own text is in - that is
                 the "Original" chip. Not the language the reading was written
                 in: see materialLanguage. */
              languages={languages.filter(
                (l) => l.code !== materialLanguage(entry.analysis?.language, languages),
              )}
            />
          ));
          const sheet = (many ? pages : true) && (
            <FieldSheet
              tone="contributor"
              includeBasics
              values={(drafts[first.id] ?? EMPTY_DRAFT).fields}
              onChange={(fields) => changeDraft(first.id, { ...(drafts[first.id] ?? EMPTY_DRAFT), fields })}
              disabled={submitting}
            />
          );
          if (!many) {
            return (
              <div key={first.id} className="space-y-8">
                {panels}
                {sheet}
              </div>
            );
          }
          return (
            <section key={first.id} className="space-y-6 rounded-2xl border border-rule bg-paper p-4 sm:p-5">
              <p className="eyebrow">
                {pages
                  ? t('prereview.recordPages', { n: g + 1, count: members.length })
                  : t('prereview.record', { n: g + 1 })}
              </p>
              {panels}
              {pages && sheet}
            </section>
          );
        })}

        {/* Only a real reading is worth rating. */}
        {!simulated && entries.some((entry) => entry.analysis) && (
          <AiRating value={rating} onChange={onRating} disabled={submitting} />
        )}

        {submitButton}
      </div>
    </section>
  );
}

const EMPTY_DRAFT: Draft = { title: '', description: '', keywords: [], fields: [] };

function EntryPanel({
  tagsBusy,
  onTagBusyChange,
  expert = false,
  entry,
  index,
  total,
  draft,
  onChange,
  showTitle,
  showFields,
  vocabulary,
  languages,
}: {
  expert?: boolean;
  tagsBusy: boolean;
  onTagBusyChange: (busy: boolean) => void;
  entry: PreReviewEntry;
  index: number;
  total: number;
  draft: Draft;
  onChange: (draft: Draft) => void;
  showTitle: boolean;
  /** Only when each file is its own record. Otherwise the sheet sits above. */
  showFields: boolean;
  vocabulary: OfferedTerm[];
  languages: PickableLanguage[];
}) {
  const t = useMessages();
  const analysis = entry.analysis && { ...entry.analysis, ...draft.contributorText };


  return (
    <article className={total > 1 ? 'border-l-2 border-rule pl-5' : undefined}>
      {total > 1 && (
        <p className="eyebrow mb-3">
          {t('prereview.fileOf', { n: index + 1, total })} · {entry.fileName}
        </p>
      )}

      {entry.analysisError && (
        <p className="mb-4 rounded-lg border-s-[3px] border-caution bg-accent-wash px-3 py-2 text-sm text-caution">
          {entry.analysisError}
        </p>
      )}

      {showTitle && (
        <label className="mb-5 block">
          <span className="eyebrow mb-1.5 block">{t('prereview.titleForItem')}</span>
          <input
            value={draft.title}
            onChange={(e) => onChange({ ...draft, title: e.target.value })}
            maxLength={200}
            className="h-11 w-full rounded-lg border border-control bg-paper px-4 focus:border-accent-strong focus:bg-accent-wash/30"
          />
        </label>
      )}

      {/*
        The file itself, beside what was read from it.
        
        It was not shown here at all until a TIFF made the absence obvious: a
        contributor checking whether the archive understood their scan had
        nothing to check it against.
      */}
      {entry.previewUrl && (
        <div className="mb-5 overflow-hidden rounded-lg border border-rule bg-paper-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={entry.previewUrl}
            alt={entry.fileName}
            className="max-h-72 w-full object-contain"
          />
        </div>
      )}

      <div className="mb-5">
        <TagPicker expert={expert} disabled={tagsBusy} onBusyChange={onTagBusyChange} chosen={draft.keywords} offered={vocabulary}
          suggested={analysis?.keywords ?? []} onChange={keywords => onChange({ ...draft, keywords })} />
      </div>


      {analysis && (
        <>
          {(
            <label className="mb-5 block">
              <span className="eyebrow mb-1.5 block">{t('prereview.yourDescription')}</span>
              <textarea
                aria-label={t('prereview.yourDescription')}
                value={draft.description}
                onChange={(e) => onChange({ ...draft, description: e.target.value })}
                rows={4}
                maxLength={4000}
                className="w-full resize-y rounded-lg border border-control bg-paper px-4 py-3 leading-relaxed focus:border-accent-strong"
              />
              <Suggested
                value={analysis.summary}
                current={draft.description}
                onUse={(v) => onChange({ ...draft, description: v })}
              />
              <span className="mt-1.5 block text-sm text-muted">
                {t('prereview.prefilled')}
              </span>
            </label>
          )}

          {showFields && (
            <div className="mb-6">
              <FieldSheet
                tone="contributor"
                includeBasics
                values={draft.fields}
                onChange={(fields) => onChange({ ...draft, fields })}
              />
            </div>
          )}

          {/*
            Only what was measured from the file itself.

            Community, period, place and language used to sit here as read-only
            text. They are findings, and a finding a person cannot correct is
            one they have to argue about with a knowledge expert later — so they moved
            into the sheet above, where they can be edited. What is left is the
            bytes: nothing here was generated, and nothing here is arguable.
          */}
          <dl className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Fact label={t('prereview.size')}>{formatBytes(entry.metadata.byteSize)}</Fact>
            <Fact label={t('prereview.dimensions')}>
              {entry.metadata.width && entry.metadata.height
                ? `${entry.metadata.width} × ${entry.metadata.height}`
                : t('prereview.notMeasured')}
            </Fact>
            <Fact label={t('prereview.type')}>{entry.metadata.mimeType}</Fact>
            {entry.durationMs !== null && (
              <Fact label={t('prereview.duration')}>{Math.round(entry.durationMs / 1000)}s</Fact>
            )}
          </dl>

          {/*
            The evidence ledger used to be here, collecting every basis into one
            block at the bottom under "What each answer rests on". It is gone,
            and nothing was lost: `FieldSheet` already prints the basis beneath
            the field it belongs to, which is where somebody checking that field
            is actually looking. A second copy at the end of the page was one
            more thing to scroll past and one more place to disagree with.
          */}

          <Reading
            key={JSON.stringify(draft.contributorText ?? null)}
            entry={entry}
            analysis={analysis}
            languages={languages}
            correction={draft.reading}
            onCorrect={(key, text) => onChange({ ...draft, reading: { ...draft.reading, [key]: text } })}
          />
          {draft.contributorText && <p className="text-sm text-muted">{t('replace.contributorText')}</p>}
          <BackgroundNote
            background={
              analysis.background
                ? { text: analysis.background, sources: analysis.backgroundSources ?? [] }
                : null
            }
          />
        </>
      )}
    </article>
  );
}

/**
 * What the AI proposed for this field, under the field.
 *
 * It used to sit in one block at the top ("The machine's reading") and again
 * in one at the bottom ("What each answer rests on"), which meant a person
 * correcting the description had the thing they were correcting two scrolls
 * away in either direction. Suggestions belong under the box they are a
 * suggestion for.
 *
 * Hidden once the value matches, because at that point it is not a suggestion
 * any more, it is the answer — and a line saying "the AI suggested" above
 * identical text reads as a disagreement that is not there.
 */
function Suggested({
  value,
  current,
  onUse,
}: {
  value: string | null;
  current: string;
  onUse: (value: string) => void;
}) {
  const t = useMessages();
  if (!value?.trim() || value.trim() === current.trim()) return null;

  return (
    <span className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-lg bg-paper-2/70 px-3 py-2 text-sm">
      <span className="eyebrow shrink-0 text-[0.7rem]">{t('prereview.aiSuggested')}</span>
      <span className="machine flex-1 leading-relaxed text-ink-2">{value}</span>
      <button
        type="button"
        onClick={() => onUse(value)}
        className="shrink-0 text-accent underline underline-offset-2 hover:text-accent-strong"
      >
        {t('prereview.useThis')}
      </button>
    </span>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="eyebrow mb-1">{label}</dt>
      <dd className="machine">{children}</dd>
    </div>
  );
}

/**
 * What was read off the document, and the switch that renders it in a language
 * the contributor actually reads.
 *
 * ── the question this answers ───────────────────────────────────────────────
 *
 * Pre-review asks one thing: did the machine read your document correctly? A
 * family bringing a Marathi ketubah or a Malayalam letter was being asked that
 * about a transcription they could not read, which is not a question, it is a
 * form. The switch is what turns it back into one.
 *
 * ── three decisions worth keeping ───────────────────────────────────────────
 *
 * **The original is a chip, not a back button.** It is first in the row and it
 * is where the panel starts. A translation is a lens over the reading, never a
 * replacement for it, and the thing that gets submitted is always the original
 * — which the note under the row says outright.
 *
 * **A language is fetched when it is asked for, and once.** Translating into
 * five languages the moment a file is read would spend five times the day's
 * allowance to answer a question nobody asked; the archive runs on twenty model
 * calls a day per model. Clicking Hebrew costs one call, clicking back to the
 * original costs nothing, and clicking Hebrew again costs nothing.
 *
 * **The text and the transcript move together.** They are two halves of one
 * document — a recording's transcript and the text on its label — and one call
 * carries both, so a page that has both does not cost two.
 */
function Reading({
  entry,
  analysis,
  languages,
  correction,
  onCorrect,
}: {
  entry: PreReviewEntry;
  analysis: AnalysisResult;
  languages: PickableLanguage[];
  /** The contributor's own version of the text, where they changed it. */
  correction?: Partial<Record<'ocrText' | 'transcript', string>>;
  onCorrect: (key: 'ocrText' | 'transcript', text: string) => void;
}) {
  const t = useMessages();
  const [lang, setLang] = useState<string | null>(null);
  const [fetched, setFetched] = useState<Record<string, Record<string, string>>>({});
  /*
   * Once the text is corrected, a translation made earlier is a translation of
   * the wrong text. The prefetch is set aside and the switch asks again, of
   * what the contributor wrote.
   */
  const corrected = Boolean(correction && Object.keys(correction).length);

  /*
   * What is known, worked out during render rather than copied into state.
   *
   * The batch arrives after this component has mounted, so holding it in state
   * would mean an effect that writes state on every render where the two agree.
   * The prefetch is a prop and the on-demand calls are state; the switch reads
   * the union, and a language present in both is the same translation twice.
   */
  const made = useMemo(
    () => (corrected ? fetched : { ...(entry.translations ?? {}), ...fetched }),
    [corrected, entry.translations, fetched],
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const blocks = useMemo(() => {
    const found: { key: 'ocrText' | 'transcript'; label: string; text: string }[] = [];
    if (analysis.ocrText)
      found.push({ key: 'ocrText', label: t('prereview.textFound'), text: correction?.ocrText ?? analysis.ocrText });
    if (analysis.transcript)
      found.push({
        key: 'transcript',
        label: t('prereview.transcript'),
        text: correction?.transcript ?? analysis.transcript,
      });
    return found;
  }, [analysis.ocrText, analysis.transcript, correction, t]);

  if (!blocks.length) return null;

  const showing = lang ? made[lang] : null;
  const chosen = languages.find((l) => l.code === lang) ?? null;

  async function choose(code: string | null) {
    setFailed(null);
    if (code === null || made[code]) return setLang(code);

    setBusy(code);
    try {
      const response = await fetch('/api/analyze/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: entry.path,
          grant: entry.grant,
          expiresAt: entry.expiresAt,
          lang: code,
          sourceLanguage: analysis.language,
          blocks: blocks.map((block) => ({ key: block.key, text: block.text })),
        }),
      });
      const body = await response.json();

      /*
       * The status is not the answer; the envelope is.
       *
       * Every route in this app answers `{ ok, data | error }`, and a 200 with
       * `ok: false` is a failure however encouraging the status line looks.
       * Checking both is what stops a failed switch from clearing the text and
       * showing nothing.
       */
      if (!response.ok || !body?.ok) {
        setFailed(body?.error?.message ?? t('reading.failed'));
        return;
      }

      setFetched((held) => ({ ...held, [code]: body.data.values as Record<string, string> }));
      setLang(code);
    } catch {
      setFailed(t('reading.failed'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-5">
      {blocks.map((block) =>
        /*
         * The original is where a wrong reading gets fixed.
         *
         * It was a paragraph, so a contributor who saw the machine misread an
         * inscription had nowhere to say so (Tirza, 22.09.2026). A translation
         * stays read-only: it is a lens over the text, and correcting a lens
         * would correct nothing that is kept.
         */
        lang === null ? (
          <label key={block.key} className="mt-5 block first:mt-0">
            <span className="eyebrow mb-1.5 block">{block.label}</span>
            <textarea
              dir="auto"
              value={block.text}
              onChange={(e) => {
                setFetched({});
                onCorrect(block.key, e.target.value);
              }}
              rows={Math.min(12, Math.max(4, block.text.split('\n').length + 1))}
              className="transcription w-full resize-y rounded-lg border border-control bg-paper p-3 focus:border-accent-strong"
            />
            <span className="mt-1.5 block text-sm text-muted">
              {correction?.[block.key] !== undefined && correction[block.key] !== (analysis[block.key] ?? '')
                ? t('reading.corrected')
                : t('reading.correctHere')}
            </span>
          </label>
        ) : (
          <Excerpt
            key={block.key}
            label={block.label}
            text={showing?.[block.key] ?? block.text}
            rtl={showing?.[block.key] ? chosen?.rtl : undefined}
          />
        ),
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="flex items-center gap-1.5 text-muted">
          <Languages size={15} aria-hidden />
          <span className="eyebrow text-[0.7rem]">{t('reading.readIn')}</span>
        </span>

        <Chip label={t('reading.original')} active={lang === null} onClick={() => choose(null)} />
        {languages.map((language) => (
          <Chip
            key={language.code}
            label={language.label_native}
            rtl={language.rtl}
            active={lang === language.code}
            pending={busy === language.code}
            disabled={busy !== null}
            onClick={() => choose(language.code)}
          />
        ))}
      </div>

      {/* Said where it is read, not once at the top of the panel: somebody
          looking at Marathi they cannot check needs to know, right there,
          that a machine wrote it and that the original is one click away. */}
      {lang !== null && !failed && (
        <p className="mt-2 text-sm leading-relaxed text-muted">{t('reading.machine')}</p>
      )}
      {failed && (
        <p
          role="status"
          className="mt-2 rounded-lg border-s-[3px] border-caution bg-accent-wash px-3 py-2 text-sm text-caution"
        >
          {failed}
        </p>
      )}
    </div>
  );
}

function Chip({
  label,
  active,
  pending,
  disabled,
  rtl,
  onClick,
}: {
  label: string;
  active: boolean;
  pending?: boolean;
  disabled?: boolean;
  rtl?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled && !active}
      onClick={onClick}
      dir={rtl ? 'rtl' : undefined}
      className={
        active
          ? // 44px on a phone, which is the tap target, and tighter once there
          // is a mouse. The switch is a thing people use at a table with a
          // document in one hand.
            'flex h-11 items-center gap-1.5 rounded-full border border-accent-strong bg-accent-strong px-3.5 text-sm text-paper sm:h-9'
          : 'flex h-11 items-center gap-1.5 rounded-full border border-rule bg-paper px-3.5 text-sm text-ink-2 transition-colors hover:border-accent hover:text-ink disabled:opacity-50 sm:h-9'
      }
    >
      {pending && <Loader2 size={13} className="animate-spin" aria-hidden />}
      {label}
    </button>
  );
}

function Excerpt({ label, text, rtl }: { label: string; text: string; rtl?: boolean }) {
  return (
    <div className="mt-5 first:mt-0">
      <p className="eyebrow mb-1.5">{label}</p>
      <p
        /* `auto` reads the first strong character, which is right for a
           document quoted back. A translation knows its own direction, so it
           says so — a Hebrew rendering of an English page opens with a Latin
           name often enough that guessing gets it wrong. */
        dir={rtl === undefined ? 'auto' : rtl ? 'rtl' : 'ltr'}
        className="transcription max-h-56 overflow-auto border border-rule bg-paper p-3"
      >
        {text}
      </p>
    </div>
  );
}
