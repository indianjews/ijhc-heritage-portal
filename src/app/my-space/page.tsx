import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MySpace } from '@/components/my-space/my-space';
import { getMessages } from '@/lib/i18n';
import { listMyItems } from '@/lib/items/queries';
import { myCounts } from '@/lib/items/my-space';
import { UNAVAILABLE_SHARING } from '@/lib/sharing/client';
import { loadMySharing } from '@/lib/sharing/server';
import { getCurrentProfile } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('my.title') };
}

/**
 * My Personal Space (0052): everything that belongs to the signed-in person —
 * what they uploaded, and what an expert uploaded for them (Collection
 * Upload attributed to them) — with its status, and, while pending, their own
 * edits and deletion requests. Any signed-in account; signed out → sign in.
 * RLS (items_owner_select) admits only their own rows. Since PR 4 of 4 it
 * also makes and manages family share links (0053): the capability and the
 * links are read here once, then kept current in the browser.
 */
export default async function MySpacePage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect('/login?next=/my-space');
  const [{ t }, items, sharing] = await Promise.all([getMessages(), listMyItems(profile.id),
    // Sharing never takes My Space down: unreadable → the calm "not available" note.
    loadMySharing(profile).catch((error) => { console.error('[my-space] sharing', error); return UNAVAILABLE_SHARING; })]);
  const counts = myCounts(items);
  const name = profile.full_name?.trim() || profile.email;
  return (
    <div className="mx-auto max-w-7xl px-4 pt-8 pb-14 sm:px-6">
      <p className="text-sm font-medium tracking-[0.14em] text-[var(--rd-muted)] uppercase">{t('my.title')}</p>
      <h1 className="mt-2 font-display text-3xl text-[var(--rd-indigo)] sm:text-4xl"><bdi dir="auto">{name}</bdi></h1>
      <span aria-hidden className="mt-3 block h-px w-24 bg-[var(--rd-gold)]" />
      <dl className="mt-6 grid max-w-2xl grid-cols-3 gap-3">
        {([['my.count.total', counts.total], ['my.count.approved', counts.approved], ['my.count.pending', counts.pending]] as const).map(([key, value]) => (
          <div key={key} className="rounded-xl border border-[var(--color-rule)] bg-[var(--rd-card)] p-4">
            <dt className="text-sm text-[var(--rd-muted)]">{t(key)}</dt>
            <dd className="mt-1 font-display text-3xl text-[var(--rd-indigo)]">{value}</dd>
          </div>
        ))}
      </dl>
      <MySpace items={items} sharing={sharing} />
    </div>
  );
}
