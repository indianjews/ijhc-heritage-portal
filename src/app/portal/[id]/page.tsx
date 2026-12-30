import { creditSegments } from '@/lib/files/credit-text';
import Link from 'next/link';
import { RecordEditLink } from '@/components/record-edit-link';
import { RecordFeedback } from '@/components/record-feedback';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { publicToken } from '@/lib/items/public-tokens';
import { correctionFields } from '@/lib/items/correction-fields';
import { readRecordComments, readRecordCorrections, readApproverName } from '@/lib/items/queries';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft } from 'lucide-react';
import { FilePreview } from '@/components/file-preview';
import { YouTubeEmbed } from '@/components/youtube-embed';
import { youtubeVideoId } from '@/lib/links/youtube';
import { TranslationRequest } from '@/components/translation-request';
import { CommunityMark } from '@/components/community-mark';
import { Field } from '@/components/primitives';
import { Reveal } from '@/components/reveal';
import { GROUP_ORDER, fieldDef } from '@/lib/fields/registry';
import { fieldLabel, groupLabelKey } from '@/lib/fields/labels';
import { RelatedValue } from '@/components/related-value';
import { discreteField, fieldValue, personHref, portalHref, type Facet } from '@/lib/items/portal-facets';
import { getPublishedItem, getRelatedValueCounts, getKeywordLabels } from '@/lib/items/queries';
import { present } from '@/lib/translate/render';
import { readTranslation } from '@/lib/translate';
import { ItemTextSection } from '@/components/item-text-section';
import { listItemFamilies } from '@/lib/vocabulary/queries';
import { getMessages } from '@/lib/i18n';
import { categoryKey, communityKey } from '@/lib/i18n/labels';
import { formatBytes, formatDate, formatDuration } from '@/lib/utils';

type Params = Promise<{ id: string }>;
type Search = Promise<{ original?: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const item = await getPublishedItem(id).catch(() => null);
  if (!item) {
    const { t } = await getMessages();
    return { title: t('record.notFound') };
  }
  return {
    title: item.title,
    description: item.description ?? undefined,
  };
}

/**
 * The permanent record page the product outline calls for, in the museum design
 * (a public museum route, src/components/redesign/routes.ts). It has its own URL,
 * so it can be cited, shared with a family, or linked from a paper. In the demo
 * this was a modal with no address.
 */
export default async function RecordPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { id } = await params;
  const item = await getPublishedItem(id);
  if (!item) notFound();

  const expert = await getCurrentVolunteer();
  const [comments, corrections, approver] = await Promise.all([readRecordComments(id, Boolean(expert)), expert ? readRecordCorrections(id) : Promise.resolve([]), readApproverName(id)]);
  const formToken = publicToken('form', id);
  const file = item.file;
  const [families, related] = await Promise.all([listItemFamilies(id), getRelatedValueCounts(id)]);

  /*
   * The record in the reader's language, if they asked for one.
   *
   * `present` lays the translations over the record and says plainly what it
   * did; the page draws from `shown` and the note below says where the words
   * came from. `item` is untouched throughout — the file, the dimensions, the
   * keywords and the tree fields are the archive's own and are never
   * translated, and `?original=1` returns the record exactly as it was written.
   */
  const { original } = await searchParams;
  const reading = await present(item, { original: original === '1' });
  const { t, language } = await getMessages();
  const shown = reading.item;
  const keywordLabels = original === '1' ? {} : await getKeywordLabels(item.keywords, reading.language.code);
  // The text written in the item (0059): the visitor's language leads when a translation exists — in English too,
  // which the record overlay skips because the record itself is written in English. Never the machine's reading.
  const itemText = (item as { item_text?: string | null }).item_text ?? null;
  const itemTextLang = (item as { item_text_lang?: string | null }).item_text_lang ?? null;
  const itemTextTranslated = itemText && original !== '1'
    ? (await readTranslation(item.id, reading.language.code).catch(() => null))?.values.item_text ?? null
    : null;
  function linked(key: Facet, value: string | null, children: React.ReactNode, accessibleValue = value ?? '') {
    return <RelatedValue filter={key} value={value} count={related[key].find(option => option.value === value)?.count ?? 0}
      label={t('record.related', { field: t(`filters.${key}`), value: accessibleValue })}>{children}</RelatedValue>;
  }
  // BY DESIGN: field values, family names, source and keyword names without
  // a translation row retain the original language; only UI labels translate.

  return (
    <article className="mx-auto max-w-6xl px-6 pt-6 pb-14 sm:pt-10 sm:pb-16">
      {/* Where this record sits, and the two ways back: to the search, and home. */}
      <nav aria-label={t('record.breadcrumb')} className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href="/portal"
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--rd-indigo)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] transition-colors duration-200 hover:bg-[var(--rd-tint)]">
          <ArrowLeft size={16} className="rtl:rotate-180" aria-hidden /> {t('record.backToPortal')}
        </Link>
        <ol className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-[var(--rd-muted)]">
          <li><Link href="/" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{t('nav.home')}</Link></li>
          <li className="flex items-center gap-2"><span aria-hidden>/</span><Link href="/portal" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{t('rd.portal.title')}</Link></li>
          <li className="flex min-w-0 items-center gap-2"><span aria-hidden>/</span><span aria-current="page" dir="auto" className="max-w-[18rem] truncate text-[var(--rd-text)]">{shown.title}</span></li>
        </ol>
      </nav>

      <div className="grid gap-10 lg:grid-cols-[1.1fr_1fr]">
        <div>
          {item.category === 'archive_recording' && item.source_url && youtubeVideoId(item.source_url) ? (
            <>
              <div className="animate-rise overflow-hidden rounded-2xl">
                <YouTubeEmbed url={item.source_url} title={item.title} />
              </div>

              {item.files.length > 0 && (
                <div className="mt-4">
                  <p className="eyebrow mb-2">{t('record.invitationImages')}</p>
                  <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {item.files.map((img, index) => (
                      <li key={img.id} className="overflow-hidden rounded-xl border border-[var(--rd-gold)]/50 bg-[var(--rd-tint)]">
                        <FilePreview file={img} alt={`${item.title}, ${index + 1}`} fit="cover" still />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="animate-rise overflow-hidden rounded-2xl border border-[var(--rd-gold)]/60 bg-[var(--rd-card)] p-3 shadow-[0_2px_10px_rgb(27_42_74/0.08)]">
                {/* Never larger than the file itself. Stretched to fill the column,
                    a 567px scan stood 1269px wide on a 2560px screen and went soft
                    (Eden, 16.10). Below its own size it still fills the column. */}
                <div className="flex min-h-80 items-center justify-center overflow-hidden rounded-xl bg-[var(--rd-tint)]">
                  <FilePreview
                    file={file}
                    alt={item.title}
                    fit="contain"
                    eager
                    className="h-auto max-h-[80vh] w-auto max-w-full"
                  />
                </div>
              </div>

              {/* A record can be a document scanned page by page. Every page is
                  part of the record, so every page is on the page. */}
              {item.files.length > 1 && (
                <ul className="mt-3 grid grid-cols-4 gap-2">
                  {item.files.map((page, index) => (
                    <li key={page.id} className="overflow-hidden rounded-xl border border-[var(--rd-gold)]/50 bg-[var(--rd-tint)]">
                      <div className="flex h-20 items-center justify-center overflow-hidden">
                        <FilePreview file={page} alt={`${item.title}, ${index + 1}`} fit="cover" still />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          <div className="mt-4 space-y-1 text-sm leading-relaxed text-muted" dir="auto">
            <p className="rounded-lg bg-paper px-3 py-2 text-ink">
              {creditSegments(item.collector_name, item.source, t).map((segment, index) => (
                <span key={segment.kind}>
                  {index > 0 && ' · '}
                  {segment.name ? (
                    <Link
                      href={personHref(segment.name)}
                      aria-label={t('record.personLink', { name: segment.name })}
                      className="underline decoration-rule-strong underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      <bdi>{segment.text}</bdi>
                    </Link>
                  ) : (
                    <bdi>{segment.text}</bdi>
                  )}
                </span>
              ))}
            </p>
            {/* What the Terms of Use say, in one sentence, where the credit is read. */}
            <p className="px-3">
              {t('credit.rights')}{' '}
              <Link href="/terms" className="underline underline-offset-2 hover:text-ink">{t('credit.terms')}</Link>
            </p>
          </div>
        </div>

        <div>
          {/* The category as an indigo badge that opens every record in it. */}
          {item.category ? (
            <Link href={portalHref('category', item.category)}
              aria-label={t('record.related', { field: t('filters.category'), value: t(categoryKey(item.category)) })}
              className="animate-rise inline-flex min-h-11 items-center rounded-full bg-[var(--rd-indigo)] px-4 text-sm font-medium text-white transition-colors hover:bg-[var(--rd-indigo-2)]">
              {t(categoryKey(item.category))}
            </Link>
          ) : <p className="eyebrow animate-rise">{t(categoryKey(item.category))}</p>}
          <h1
            className="animate-rise mt-3 font-display text-3xl leading-tight sm:text-4xl"
            dir="auto"
            style={{ '--reveal-delay': '70ms' } as React.CSSProperties}
          >
            {shown.title}
          </h1>
          <RecordEditLink itemId={id} />

          <div
            className="animate-rise mt-4"
            style={{ '--reveal-delay': '140ms' } as React.CSSProperties}
          >
            {linked('community', item.community, <CommunityMark community={item.community} />, item.community ? t(communityKey(item.community)) : '')}
          </div>

          {/*
            Where these words came from.
            A machine translation shown without saying so is the archive
            telling a reader that a family wrote something it did not write.
            The original is a link rather than a toggle, so it has an address:
            somebody citing this record can cite the words actually used.
          */}
          {reading.translated && (
            <p className="machine mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              {/* The language's own name, not the English one. "Translated
                  into Hebrew" set in Hebrew reads as half a sentence — the
                  reader is already in Hebrew, and the word for their language
                  is not an English word. */}
              <span>{t('translation.byMachine', { language: reading.language.label_native })}</span>
              <Link
                href={`/portal/${item.id}?original=1`}
                className="text-accent underline underline-offset-2 hover:text-accent-strong"
              >
                {t('translation.showOriginal')}
              </Link>
            </p>
          )}

          {reading.showingOriginal && (
            <p className="machine mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span>{t('translation.original')}</span>
              <Link
                href={`/portal/${item.id}`}
                className="text-accent underline underline-offset-2 hover:text-accent-strong"
              >
                {t('record.readItIn', { language: reading.language.label_native })}
              </Link>
            </p>
          )}

          {reading.wanted && (
            <TranslationRequest
              itemId={item.id}
              lang={reading.language.code}
              label={reading.language.label_native}
            />
          )}

          {families.length > 0 && (
            <p className="mt-3 flex flex-wrap gap-2">
              {families.map((family) => (
                <span
                  key={family.id}
                  className="rounded-full bg-turquoise-wash px-3.5 py-1.5 text-sm font-medium text-turquoise ring-1 ring-turquoise/20"
                >
                  {linked('family', family.id, family.name, family.name)}
                </span>
              ))}
            </p>
          )}

          {shown.description && (
            <p className="mt-7 leading-relaxed sm:text-lg" dir="auto">
              {shown.description}
            </p>
          )}

          <ItemTextSection original={itemText} originalLang={itemTextLang} translated={itemTextTranslated} readerLang={reading.language.code}
            labels={{ heading: t('itemText.publicHeading'), translatedNote: t('itemText.translatedNote'), showOriginal: t('itemText.showOriginal'), asWritten: t('itemText.asWritten') }} />

          {item.keywords.length > 0 && (
            <ul aria-label={t('rd.portal.tags')} className="mt-6 flex flex-wrap gap-2">
              {item.keywords.map((keyword) => (
                <li key={keyword}>
                  {/* Every tag opens the search filtered by it (this record is always among the results). */}
                  <Link href={portalHref('keyword', keyword)}
                    aria-label={t('record.related', { field: t('filters.keyword'), value: keywordLabels[keyword] ?? keyword })}
                    className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-4 text-sm text-[var(--rd-text)] transition-colors hover:bg-[var(--rd-tint)]">
                    <bdi dir="auto">{keywordLabels[keyword] ?? keyword}</bdi>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <Reveal className="mt-9">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-6 rounded-2xl border border-[var(--color-rule)] bg-[var(--rd-card)] p-6 shadow-sm sm:grid-cols-2">
            <Field label={t('record.provenance')}>
              {shown.provenance ?? <span className="text-muted italic">{t('record.notRecorded')}</span>}
            </Field>
            <Field label={t('record.contributor')}>
              {item.source?.trim() ? (
                <Link
                  href={personHref(item.source)}
                  aria-label={t('record.personLink', { name: item.source.trim() })}
                  className="inline-flex min-h-11 max-w-full items-center text-accent underline decoration-rule-strong underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  <bdi>{item.source}</bdi>
                </Link>
              ) : <span className="text-muted italic">{t('record.notRecorded')}</span>}
            </Field>
            {item.source_url && (
              <Field label={t('record.capturedFrom')} machine>
                {/* rel="noreferrer" and no target: an archive citation is a
                    citation, and it should not hand the source a referrer
                    header naming which record links to it. */}
                <a
                  href={item.source_url}
                  rel="noreferrer nofollow"
                  className="break-all text-accent underline underline-offset-2 hover:text-accent-strong"
                >
                  {item.source_url}
                </a>
              </Field>
            )}
            <Field label={t('record.period')}>
              {linked('period', item.period, shown.period ?? <span className="text-muted italic">{t('record.notRecorded')}</span>, shown.period ?? '')}
            </Field>
            <Field label={t('record.placeOfOrigin')}>
              {linked('origin', item.origin_place, shown.origin_place ?? <span className="text-muted italic">{t('record.notRecorded')}</span>, shown.origin_place ?? '')}
            </Field>
            <Field label={t('record.language')}>
              {item.language ?? <span className="text-muted italic">{t('record.notRecorded')}</span>}
            </Field>
            <Field label={t('record.added')} machine>
              {formatDate(item.created_at)}
            </Field>

            {file && (
              <>
                <Field label={t('record.file')} machine>
                  {file.mime_type} · {formatBytes(file.byte_size)}
                </Field>
                <Field label={t('record.dimensions')} machine>
                  {file.width && file.height ? (
                    `${file.width} × ${file.height} px`
                  ) : file.duration_ms ? (
                    formatDuration(file.duration_ms)
                  ) : (
                    <span className="text-muted">{t('record.notMeasured')}</span>
                  )}
                </Field>
              </>
            )}
          </dl>
          </Reveal>

          {/* The rest of the catalogue. Only what a knowledge expert approved: nothing
              reaches this page until the record does, and the record does not
              move until a person has been through the fields one at a time.

              Two shapes, because the tree has two kinds of node. A branch the
              record is filed under is a tag — printing "Literature and Poetry"
              under a heading reading LITERATURE AND POETRY says it twice. A
              branch that holds an answer keeps its label, because "Alibag"
              alone means nothing. */}
          {item.fields.length > 0 && (
            <Reveal className="mt-6">
              <div className="rounded-2xl border border-[var(--color-rule)] bg-[var(--rd-card)] p-6 shadow-sm">
                {GROUP_ORDER.map((group) => {
                  const rows = item.fields.filter((f) => fieldDef(f.field_key)?.group === group);
                  if (!rows.length) return null;

                  const filed = rows.filter((f) => fieldDef(f.field_key)?.type === 'facet');
                  const answered = rows.filter((f) => fieldDef(f.field_key)?.type !== 'facet');

                  return (
                    <section key={group} className="mb-6 last:mb-0">
                      <p className="eyebrow mb-2.5 border-b border-[var(--rd-gold)]/60 pb-1.5">
                        {t(groupLabelKey(group))}
                      </p>

                      {filed.length > 0 && (
                        <ul className="mb-4 flex flex-wrap gap-2 last:mb-0">
                          {filed.map((row) => (
                            <li
                              key={row.id}
                              className="rounded-full border border-rule bg-paper px-3.5 py-1.5 text-sm"
                            >
                              {discreteField(row.field_key) ? linked('field', fieldValue(row.field_key, row.value), row.value, row.value) : row.value}
                            </li>
                          ))}
                        </ul>
                      )}

                      {answered.length > 0 && (
                        <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
                          {answered.map((row) => (
                            <Field key={row.id} label={fieldLabel(t, fieldDef(row.field_key)!)}>
                              {discreteField(row.field_key) ? linked('field', fieldValue(row.field_key, row.value), row.value, row.value) : row.value}
                            </Field>
                          ))}
                        </dl>
                      )}
                    </section>
                  );
                })}
              </div>
            </Reveal>
          )}

          <p className="mt-8 text-xs leading-relaxed text-muted">
            {t('record.measuredNote')}
          </p>
        </div>
      </div>
      {approver && item.reviewed_at && <p className="mt-8 text-sm text-muted">{t('public.approved', { name: approver, date: new Date(item.reviewed_at).toLocaleDateString(language.code, { timeZone: 'UTC' }) })}</p>}
      {expert && <Link href="/review/corrections" className="mt-5 inline-flex min-h-11 items-center rounded-full border border-rule px-5">{t(corrections.length ? 'public.pending' : 'public.review')}</Link>}
      <RecordFeedback itemId={id} token={formToken} fields={correctionFields(item, t)} comments={comments} expert={Boolean(expert)} locale={language.code} />
    </article>
  );
}
