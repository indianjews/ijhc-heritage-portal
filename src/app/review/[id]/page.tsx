import { ReviewDraftScope } from '@/components/review-draft-scope';
import { ReviewReadOnly } from '@/components/review-read-only';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { canEditRecord } from '@/lib/items/edit-permission';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft } from 'lucide-react';
import { ReviewWorkbench } from '@/components/review-workbench';
import { getItemDetail, listItemEvents } from '@/lib/items/queries';
import { listFamilies, listItemFamilyIds } from '@/lib/vocabulary/queries';
import { readVocabulary } from '@/lib/vocabulary/load';
import { formatDate } from '@/lib/utils';
import { getMessages } from '@/lib/i18n';
import { DeletionRequestBanner } from '@/components/deletion-request';
import { AttributionEditor } from '@/components/attribution-editor';
import { getUserSummaries } from '@/lib/users/queries';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('nav.review') };
}
export const dynamic = 'force-dynamic';

type Params = Promise<{ id: string }>;

export default async function ReviewItemPage({ params }: { params: Params }) {
  const { id } = await params;
  const { t, language } = await getMessages();
  const item = await getItemDetail(id);
  if (!item) notFound();
  const actor = await getCurrentVolunteer();
  if (!actor) notFound();
  if (!canEditRecord(actor, item)) return <div className="mx-auto max-w-5xl px-4 py-8"><ReviewReadOnly item={item} /></div>;

  const [events, vocabulary, families, selectedFamilyIds, people] = await Promise.all([
    listItemEvents(id),
    readVocabulary(),
    listFamilies(),
    listItemFamilyIds(id),
    getUserSummaries([item.attributed_user_id]),
  ]);
  const attributed = item.attributed_user_id ? people[item.attributed_user_id] ?? null : null;

  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <Link href="/review" className="mb-6 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft size={14} aria-hidden className="rtl:rotate-180" /> {t('review.backToQueue')}
      </Link>
      {/* The title is an editable field below; the page still needs its one h1. */}
      <h1 className="sr-only" dir="auto">{item.title}</h1>

      {/* The contributor asked for this item to be deleted (0052): first thing on the page. */}
      {item.status === 'pending' && item.contributor_delete_requested && item.contributor_delete_note && (
        <DeletionRequestBanner note={item.contributor_delete_note} requestedAt={item.contributor_delete_requested_at ?? null}
          when={(iso) => formatDate(iso)} t={t} decisionHref="#review-decision" />
      )}

      {/* Whose My Space this item is in (0052): the donor it was uploaded for, else the uploader. */}
      <div className="mb-6 rounded-lg border border-rule bg-paper-2 px-4 py-3">
        <AttributionEditor endpoint={`/api/items/${item.id}/attribution`} current={attributed} scope="item" />
      </div>

      <ReviewDraftScope><ReviewWorkbench
        item={item}
        vocabulary={vocabulary}
        families={families}
        selectedFamilyIds={selectedFamilyIds}
        siteLanguage={language.code}
      /></ReviewDraftScope>

      {events.length > 0 && (
        <section className="mt-12 border-t border-rule pt-6">
          <h2 className="eyebrow mb-3">{t('review.history')}</h2>
          <ol className="space-y-1.5">
            {events.map((event) => (
              <li key={event.id} className="machine text-muted">
                {formatDate(event.created_at)} · {event.action === 'edited' && event.changes?.edited_by === 'contributor'
                  ? t('receipt.editedByContributor') : event.action}
                {event.from_status && event.to_status
                  ? ` · ${event.from_status} to ${event.to_status}`
                  : event.to_status
                    ? ` · ${event.to_status}`
                    : ''}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
