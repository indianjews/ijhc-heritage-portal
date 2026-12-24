import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AwaitingApproval } from '@/components/awaiting-approval';
import { DuplicateCard } from '@/components/duplicate-card';
import { FilePreview } from '@/components/file-preview';
import { getMessages } from '@/lib/i18n';
import { countQueuedEnrichmentsForReview, listEnrichmentsForReview, listFilePairs, type FilePairRecord } from '@/lib/duplicates/queries';
import { FileDuplicatePair } from '@/components/file-duplicate-pair';
import { canEditRecord } from '@/lib/items/edit-permission';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('nav.duplicates') };
}

export const dynamic = 'force-dynamic';

/**
 * /review/duplicates, in two parts (24.12.2026):
 *
 * 1. Identical files: every open `item_duplicates` pair (0034, reason
 *    `same_content`) whose two records are both live — with or without any
 *    text, from any upload path, including "Upload it anyway". Pictures first;
 *    a badge says whether the copy brings words to compare.
 * 2. (0046) A file already in the archive arrived again
 *    with a different text. The expert compares, merges (with the AI, or the
 * AI and the web), and approves the merged text onto the record — or rejects.
 *
 * Content experts and administrators only: the proxy sends a signed-out
 * visitor to sign in, this page refuses a pending account, and RLS returns
 * nothing to anyone else.
 */
export default async function DuplicatesPage() {
  const volunteer = await getCurrentVolunteer();
  if (!volunteer) {
    const profile = await getCurrentProfile();
    if (profile) return <AwaitingApproval email={profile.email} />;
    redirect('/login');
  }
  const { t } = await getMessages();
  const [list, queued, pairs] = await Promise.all([listEnrichmentsForReview(), countQueuedEnrichmentsForReview(), listFilePairs()]);
  const media = (record: FilePairRecord) => {
    const file = [...record.item_files].sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.position - b.position)[0];
    return file ? <FilePreview file={file} alt={record.title} still /> : null;
  };

  return (
    <div className="mx-auto max-w-6xl px-6 pt-8 pb-14 sm:pt-12">
      <p className="eyebrow">{t('queue.volunteersOnly')}</p>
      <h1 className="mt-3 font-display text-3xl leading-tight sm:text-5xl">{t('nav.duplicates')}</h1>
      <p className="mt-4"><Link href="/review" className="inline-flex min-h-11 items-center underline underline-offset-2">{t('batches.backToQueue')}</Link></p>

      <section aria-labelledby="dup-files" className="mt-8">
        <h2 id="dup-files" className="font-display text-2xl sm:text-3xl">{t('dup.files.heading')}</h2>
        <p className="mt-2 max-w-3xl leading-relaxed text-muted">{t('dup.files.intro')}</p>
        {pairs.length === 0 ? <p className="mt-4 text-muted">{t('dup.files.none')}</p> : (
          <ul className="mt-5 space-y-5">
            {pairs.map((pair) => (
              <li key={pair.pairId}>
                <FileDuplicatePair pairId={pair.pairId} text={pair.text} duplicateText={pair.duplicateText}
                  canDecide={canEditRecord(volunteer, pair.duplicate)}
                  original={{ id: pair.original.id, title: pair.original.title, status: pair.original.status, createdAt: pair.original.created_at, media: media(pair.original) }}
                  duplicate={{ id: pair.duplicate.id, title: pair.duplicate.title, status: pair.duplicate.status, createdAt: pair.duplicate.created_at, media: media(pair.duplicate) }} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="dup-texts" className="mt-12 border-t border-rule pt-8">
      <h2 id="dup-texts" className="font-display text-2xl sm:text-3xl">{t('dup.title')}</h2>
      <p className="mt-2 max-w-3xl leading-relaxed text-muted">{t('dup.intro')}</p>

      {list === null ? (
        <p role="status" className="mt-8 rounded-lg border-s-4 border-caution bg-accent-wash px-4 py-3">{t('dup.migration')}</p>
      ) : (
        <>
          {queued > 0 && <p className="mt-6 text-sm text-muted">{t('dup.queued', { count: queued })}</p>}
          {list.length === 0 ? (
            <p className="mt-8 text-muted">{t('dup.none')}</p>
          ) : (
            <ul className="mt-8 space-y-8">
              {list.map((row) => {
                const files = [...row.existing.item_files].sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.position - b.position);
                return (
                  <li key={row.id}>
                    <DuplicateCard
                      nested
                      id={row.id}
                      item={{ id: row.existing.id, title: row.existing.title, published: row.existing.status === 'accepted' }}
                      existingText={row.existing.description ?? row.existing.contributor_description ?? ''}
                      existingIsDescription={Boolean(row.existing.description)}
                      newText={row.new_text}
                      hasNewInfo={row.ai_has_new_info}
                      whatsNew={row.ai_whats_new ?? []}
                      draft={row.ai_web_enriched_draft ?? row.ai_merged_draft}
                      sources={row.ai_web_sources ?? []}
                      media={
                        <ul className="flex flex-wrap gap-3" aria-label={t('dup.media', { title: row.existing.title })}>
                          {files.map((file, index) => (
                            <li key={file.id} className="h-40 w-40 shrink-0 overflow-hidden rounded-lg bg-paper-2">
                              <FilePreview file={file} alt={files.length > 1 ? t('dup.page', { title: row.existing.title, page: index + 1 }) : row.existing.title} still />
                            </li>
                          ))}
                        </ul>
                      }
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      </section>
    </div>
  );
}
