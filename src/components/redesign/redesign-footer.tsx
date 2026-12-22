import Link from 'next/link';
import type { getMessages } from '@/lib/i18n';

/**
 * The redesign's footer: deep indigo with an antique-gold hairline on top. The
 * same links as the classic footer (browse, contribute, guides, handling, and
 * the three a public archive must publish), the same notices.
 */
const link = 'inline-flex min-h-11 items-center text-[var(--rd-on-dark)] underline-offset-4 hover:underline';

export function RedesignFooter({ t }: { t: Awaited<ReturnType<typeof getMessages>>['t'] }) {
  return (
    <footer className="rd-on-dark mt-20 border-t border-[var(--rd-gold)] bg-[var(--rd-indigo)] text-[var(--rd-on-dark)]">
      <div className="mx-auto max-w-7xl px-6 py-14">
        <div className="grid gap-10 sm:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <p className="text-lg font-medium text-white">{t('site.name')}</p>
            <p className="mt-2 max-w-sm text-sm leading-relaxed text-[var(--rd-on-dark-muted)]">{t('footer.partner')}</p>
          </div>
          <nav aria-label={t('footer.label')} className="flex flex-col text-sm">
            <Link href="/portal" className={link}>{t('footer.browse')}</Link>
            <Link href="/upload" className={link}>{t('footer.contribute')}</Link>
            <Link href="/guides" className={link}>{t('nav.guides')}</Link>
            <Link href="/handling" className={link}>{t('footer.handling')}</Link>
          </nav>
          <nav aria-label={t('footer.legal')} className="flex flex-col text-sm">
            <Link href="/privacy" className={link}>{t('nav.privacy')}</Link>
            <Link href="/terms" className={link}>{t('nav.terms')}</Link>
            <Link href="/accessibility" className={link}>{t('nav.accessibility')}</Link>
          </nav>
        </div>
        <p className="mt-12 border-t border-[var(--rd-gold)]/40 pt-6 text-sm leading-relaxed text-[var(--rd-on-dark-muted)]">{t('footer.promise')}</p>
        <p className="mt-4 text-sm text-[var(--rd-on-dark-muted)]">{t('footer.copyright')} {t('footer.itemRights')}</p>
      </div>
    </footer>
  );
}
