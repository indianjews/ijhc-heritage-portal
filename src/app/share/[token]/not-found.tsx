import Link from 'next/link';
import { getMessages } from '@/lib/i18n';

/** Unknown, revoked or switched off: the same calm words, and nothing about why. */
export default async function ShareNotFound() {
  const { t } = await getMessages();
  return (
    <div className="mx-auto max-w-md px-6 py-24 text-center">
      <h1 className="font-display text-3xl text-[var(--rd-indigo)]">{t('share.gone')}</h1>
      <p className="mt-3 leading-relaxed text-[var(--rd-muted)]">{t('share.goneBody')}</p>
      <Link href="/portal" className="rd-cta mt-8 inline-flex min-h-11 items-center rounded-full px-6 font-medium">{t('share.toArchive')}</Link>
    </div>
  );
}
