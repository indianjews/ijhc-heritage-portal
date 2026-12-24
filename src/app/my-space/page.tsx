import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MySpace } from '@/components/my-space/my-space';
import { MySpaceBanner } from '@/components/my-space/my-space-banner';
import { loadMyBanner, type MyBanner } from '@/lib/my-space/banner-server';
import { getMessages } from '@/lib/i18n';
import { listMyItems } from '@/lib/items/queries';
import { myCounts } from '@/lib/items/my-space';
import { UNAVAILABLE_SHARING } from '@/lib/sharing/client';
import { loadMySharing } from '@/lib/sharing/server';
import { getCurrentProfile } from '@/lib/supabase/server';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';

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
 * links are read here once, then kept current in the browser. Its banner
 * (0054) is a landscape from public/images/ chosen by the person.
 */
export default async function MySpacePage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect('/login?next=/my-space');
  const [{ language }, items, sharing, banner, uploader] = await Promise.all([getMessages(), listMyItems(profile.id),
    // Sharing never takes My Space down: unreadable → the calm "not available" note.
    loadMySharing(profile).catch((error) => { console.error('[my-space] sharing', error); return UNAVAILABLE_SHARING; }),
    // Nor does the banner: unreadable → the gradient, with no picker.
    loadMyBanner(profile).catch((error): MyBanner => {
      console.error('[my-space] banner', error);
      return { choice: null, display: { kind: 'gradient' }, pool: [], editable: false };
    }),
    // The very check /archive-upload makes (experts and admins; a pending account inside its window).
    getArchiveUploader().catch(() => null)]);
  const counts = myCounts(items);
  const name = profile.full_name?.trim() || profile.email;
  return (
    <div className="mx-auto max-w-7xl px-4 pt-6 pb-14 sm:px-6">
      <MySpaceBanner name={name} approved={counts.approved} pending={counts.pending} userId={profile.id} lang={language.code}
        initialChoice={banner.choice} initialDisplay={banner.display} pool={banner.pool} editable={banner.editable} />
      <MySpace items={items} sharing={sharing} collectionUpload={Boolean(uploader)} />
    </div>
  );
}
