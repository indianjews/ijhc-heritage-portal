import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AwaitingApproval } from '@/components/awaiting-approval';
import { DuplicateCard } from '@/components/duplicate-card';
import { FilePreview } from '@/components/file-preview';
import { getMessages } from '@/lib/i18n';
import { countQueuedEnrichmentsForReview, listEnrichmentsForReview } from '@/lib/duplicates/queries';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('dup.title') };
}

export const dynamic = 'force-dynamic';

/**
 * /review/duplicates (0046): a file already in the archive arrived again
 * with a different text. The expert compares, merges (with the AI, or the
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
  const [list, queued] = await Promise.all([listEnrichmentsForReview(), countQueuedEnrichmentsForReview()]);

  return (
    <div className="mx-auto max-w-6xl px-6 pt-8 pb-14 sm:pt-12">
      <p className="eyebrow">{t('queue.volunteersOnly')}</p>
      <h1 className="mt-3 font-display text-3xl leading-tight sm:text-5xl">{t('dup.title')}</h1>
      <p className="mt-4 max-w-3xl leading-relaxed text-muted">{t('dup.intro')}</p>
      <p className="mt-4"><Link href="/review" className="underline underline-offset-2">{t('batches.backToQueue')}</Link></p>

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
    </div>
  );
}
