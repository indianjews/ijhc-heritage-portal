'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BookMarked,
  BookOpen,
  ClipboardCheck,
  Globe,
  LogIn,
  LogOut,
  ShieldCheck,
  Trash2,
  FolderPlus,
  Upload,
  MessageSquareWarning,
  FolderUp,
  UserPlus,
  Users,
  Video, Activity, CopyCheck, House as HomeIcon, UserRound, PencilRuler } from 'lucide-react';
import type { Profile } from '@/lib/types';
import { useMessages } from '@/lib/i18n/provider';

/**
 * Everything the site can do, laid out in the bar at the top of every page.
 *
 * Until 21.09.2026 this lived behind a folded strip that opened on hover. The
 * Center asked twice for a menu that is bigger and clearer, and a menu you
 * have to discover is neither. On elevenlabs.io the navigation is simply
 * there: the mark, a handful of words, the account at the far end. So is this.
 *
 * Three groups, each rendered in two layouts - `bar` across the top from `lg:`
 * up, `panel` stacked in the phone menu - so the two can never drift apart:
 *
 * - **Primary**: what anybody can do. Portal, Contribute, and the guides, with
 *   the book the Center asked for.
 * - **Account**: sign in and ask for an account, or sign out.
 * - **Archive**: what an approved content expert maintains. Only rendered for
 *   an approved account; RLS and the routes enforce the same line regardless.
 */

export interface NavProps {
  /**
   * Null when nobody is signed in. Present but role 'pending' when the account
   * exists and has not been approved - which is why this is the whole profile
   * and not just an address.
   */
  profile: Profile | null;
  queueCount: number;
  /** Duplicate texts waiting for an expert (0046). */
  duplicatesCount?: number;
}

type Layout = 'bar' | 'panel';

const PRIMARY = [
  { href: '/portal', key: 'nav.portal', icon: Globe },
  { href: '/upload', key: 'nav.contribute', icon: FolderPlus },
  { href: '/guides', key: 'nav.guides', icon: BookOpen },
] as const;

/**
 * The main bar. `archiveUpload` adds "Archive upload" right after Contribute —
 * only for a pending account whose window is open today (0043). Experts reach
 * the same screen from the Archive menu instead.
 */
export function PrimaryNav({ layout, archiveUpload = false }: { layout: Layout; archiveUpload?: boolean }) {
  const t = useMessages();
  const pathname = usePathname();
  const base = archiveUpload
    ? [PRIMARY[0], PRIMARY[1], { href: '/archive-upload', key: 'nav.archiveUpload', icon: FolderUp } as const, PRIMARY[2]]
    : PRIMARY;
  // An explicit Home link on every page, beside the logo (which also goes home).
  const links = [{ href: '/', key: 'nav.home', icon: HomeIcon } as const, ...base];
  return (
    <nav
      aria-label={t('nav.main')}
      className={layout === 'bar' ? 'flex items-center gap-1' : 'flex flex-col gap-1'}
    >
      {links.map(({ href, key, icon: Icon }) => {
        // /upload has archive sub-paths (e.g. /upload/recording) that belong to
      // ArchiveNav; use exact match so they don't keep the contribute link lit.
      const current = href === '/upload' || href === '/' ? pathname === href : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? 'page' : undefined}
            className={[
              'flex items-center gap-2 whitespace-nowrap rounded-full font-medium transition-colors duration-200',
              layout === 'bar' ? 'h-10 px-4 text-[0.9375rem]' : 'h-12 px-4 text-base',
              current ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface hover:text-ink',
            ].join(' ')}
          >
            <Icon size={18} strokeWidth={1.8} aria-hidden />
            {t(key)}
          </Link>
        );
      })}
    </nav>
  );
}

export function AccountNav({ profile, layout }: { profile: Profile | null; layout: Layout }) {
  const t = useMessages();
  const pathname = usePathname();

  if (profile) {
    return (
      <div className={layout === 'bar' ? 'flex items-center gap-1.5' : 'flex flex-col gap-2'}>
      {/* Everything this person uploaded, or that was uploaded for them (0052). */}
      <Link
        href="/my-space"
        aria-current={pathname === '/my-space' ? 'page' : undefined}
        className={[
          'flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium transition-colors duration-200 hover:bg-surface hover:text-ink',
          pathname === '/my-space' ? 'bg-surface-2 text-ink' : 'text-muted',
          layout === 'bar' ? 'h-11 px-3.5 text-sm' : 'h-12 px-4',
        ].join(' ')}
      >
        <UserRound size={16} strokeWidth={1.8} aria-hidden />
        {t('nav.mySpace')}
      </Link>
      <form action="/api/auth/signout" method="post">
        <button
          type="submit"
          title={t('nav.signedInAs', { email: profile.email })}
          className={[
            'flex items-center justify-center gap-2 whitespace-nowrap rounded-full border border-rule-strong font-medium text-muted transition-colors duration-200 hover:border-critical/40 hover:text-critical',
            layout === 'bar' ? 'h-9 px-4 text-sm' : 'h-12 w-full px-4',
          ].join(' ')}
        >
          <LogOut size={16} strokeWidth={1.8} aria-hidden />
          {t('nav.signOut')}
        </button>
      </form>
      </div>
    );
  }

  // Signing in and asking for an account are two different intentions, and
  // one link labelled "Volunteer sign in" hid the second behind a tab nobody
  // knew was there.
  return (
    <div className={layout === 'bar' ? 'flex items-center gap-1.5' : 'flex flex-col gap-2'}>
      <Link
        href="/login?mode=request"
        className={[
          'flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium text-muted transition-colors duration-200 hover:bg-surface hover:text-ink',
          layout === 'bar' ? 'h-9 px-3.5 text-sm' : 'h-12 px-4',
        ].join(' ')}
      >
        <UserPlus size={16} strokeWidth={1.8} aria-hidden />
        {t('nav.createAccount')}
      </Link>
      <Link
        href="/login"
        className={[
          'flex items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary font-medium text-white transition-colors duration-200 hover:bg-primary-strong',
          layout === 'bar' ? 'h-9 px-4 text-sm' : 'h-12 px-4',
        ].join(' ')}
      >
        <LogIn size={16} strokeWidth={1.8} aria-hidden />
        {t('nav.signIn')}
      </Link>
    </div>
  );
}

/**
 * Whether an archive link is the page being shown.
 *
 * By prefix, so /review/<id> keeps "Review" lit — except where a sub-path has
 * a link of its own: on /review/bulk-upload or /review/corrections only that link is lit.
 */
const OWN_LINK_SUBPATHS = ['/review/bulk-upload', '/review/corrections', '/review/upload-status', '/review/duplicates', '/archive-upload/drafts'];
export function archiveLinkCurrent(href: string, pathname: string): boolean {
  if (!(pathname === href || pathname.startsWith(href + '/'))) return false;
  return !OWN_LINK_SUBPATHS.some((sub) => sub !== href && sub.startsWith(href + '/') && (pathname === sub || pathname.startsWith(sub + '/')));
}

export function ArchiveNav({ profile, queueCount, duplicatesCount = 0, layout }: NavProps & { layout: Layout }) {
  const t = useMessages();
  const pathname = usePathname();
  const approved = profile?.role === 'volunteer' || profile?.role === 'admin';
  if (!approved) return null;
  const isAdmin = profile?.role === 'admin';

  const links = [
    { href: '/review', label: t('nav.review'), icon: ClipboardCheck, count: queueCount },
    { href: '/review/bulk-upload', label: t('nav.bulkUpload'), icon: Upload },
    { href: '/review/corrections', label: t('nav.corrections'), icon: MessageSquareWarning },
    { href: '/archive-upload', label: t('nav.archiveUpload'), icon: FolderUp },
    { href: '/archive-upload/drafts', label: t('nav.draftUploads'), icon: PencilRuler },
    { href: '/review/upload-status', label: t('nav.uploadStatus'), icon: Activity },
    { href: '/review/duplicates', label: t('nav.duplicates'), icon: CopyCheck, count: duplicatesCount },
    { href: '/upload/recording', label: t('nav.addRecording'), icon: Video },
    { href: '/manage/vocabulary', label: t('nav.keywords'), icon: BookMarked },
    { href: '/manage/families', label: t('nav.families'), icon: Users },
    ...(isAdmin
      ? [
          { href: '/manage/accounts', label: t('nav.accounts'), icon: ShieldCheck },
          { href: '/manage/bin', label: t('nav.bin'), icon: Trash2 },
        ]
      : []),
  ];

  return (
    <nav
      aria-label={t('nav.archiveAdmin')}
      className={layout === 'bar' ? 'flex flex-wrap items-center justify-center gap-1' : 'flex flex-col gap-1'}
    >
      <span className={layout === 'bar' ? 'eyebrow me-2' : 'eyebrow px-4 pb-1 pt-2'}>{t('nav.archive')}</span>
      {links.map(({ href, label, icon: Icon, count }) => {
        const current = archiveLinkCurrent(href, pathname);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? 'page' : undefined}
            className={[
              'flex items-center gap-2 whitespace-nowrap rounded-full transition-colors duration-200',
              layout === 'bar' ? 'h-9 px-3.5 text-sm' : 'h-12 px-4',
              current ? 'bg-surface-2 font-medium text-ink' : 'text-muted hover:bg-surface hover:text-ink',
            ].join(' ')}
          >
            <Icon size={16} strokeWidth={1.8} aria-hidden />
            {label}
            {count ? (
              <span
                className="ms-0.5 rounded-full bg-accent-strong px-2 py-0.5 font-mono text-xs leading-none text-paper"
                aria-label={t('nav.waiting', { count })}
              >
                {count}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * An account waiting on an administrator has a session and no rights. Saying
 * so is the difference between "the site is broken" and "somebody has to press
 * a button".
 */
export function PendingNotice({ profile }: { profile: Profile | null }) {
  const t = useMessages();
  if (profile?.role !== 'pending') return null;
  return <p className="rounded-full bg-accent-wash px-4 py-2 text-sm text-caution">{t('nav.pendingAccount')}</p>;
}
