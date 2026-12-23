import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShareViewer } from '@/components/sharing/share-viewer';
import { getMessages } from '@/lib/i18n';
import { loadShare } from '@/lib/sharing/server';

export const dynamic = 'force-dynamic';

/** Never in a search index, whatever the page holds. The proxy sends X-Robots-Tag and no-store too. */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('share.metaTitle'), robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } }, referrer: 'no-referrer' };
}

/**
 * A family share link (0053), for anyone who holds it: resolved on the
 * server, with the service role, from the exact token. Unknown, revoked, or
 * its owner can no longer share: the same calm 404 (not-found.tsx beside
 * this), which says nothing about why. Only the resolved entries reach the
 * browser; the server's file index stays here.
 */
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const share = await loadShare(token);
  if (!share) notFound();
  const { t } = await getMessages();
  return <ShareViewer token={token} title={share.title} ownerName={share.ownerName} entries={share.entries} t={t} />;
}
