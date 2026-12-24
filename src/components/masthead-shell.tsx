'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, Pin, PinOff, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { Profile } from '@/lib/types';
import { AccountNav, ArchiveNav, PendingNotice, PrimaryNav } from '@/components/site-nav';

/**
 * The bar across the top of every page.
 *
 * Rebuilt 21.09.2026 to elevenlabs.io's proportions: a 64px bar on the page's
 * own paper, the mark and the name at the start, the navigation in plain words
 * beside it, the account at the far end. Nothing folds and nothing opens on
 * hover - the Center asked for a menu that is bigger and clearer, and the
 * clearest menu is one that is already open.
 *
 * Below `lg:` there is no room for all of it, so the words go behind one
 * button that opens a panel under the bar. The panel renders the same three
 * groups as the bar (see `site-nav.tsx`), so the phone and the desktop cannot
 * offer different things.
 *
 * An approved content expert or an administrator — nobody else — gets a
 * second, quieter row for the archive's own tools, so they never compete with
 * the three things everyone else came for. It floats over the page rather than
 * sitting in the flow, so opening it never moves a line of the page beneath.
 *
 * It opens only when asked (24.12.2026, replacing the 21.09 and 25.09 rules):
 * hovering the "Archive" tab under the bar reveals it, and it folds again a
 * moment after the pointer leaves; clicking the tab (or Enter/Space on it)
 * opens it and keeps it open; the pin keeps it open too, and × or Escape
 * closes it. Nothing opens it by itself — not arriving on a page, not
 * scrolling, not pulling up at the top — because experts found themselves
 * fighting it. Keyboard focus inside the row holds it open, and a folded row
 * is `inert`, so focus never lands on a link nobody can see.
 *
 * A pending account has no tools; on wide screens its "awaiting approval"
 * notice sits in a plain strip under the bar instead.
 *
 * Logical properties throughout - `start`/`end`, `ms`/`me` - because in Hebrew
 * the whole bar mirrors.
 */
/** How long after the pointer leaves the tab and the row before a hover-opened row folds. */
export const HOVER_CLOSE_MS = 300;

export function MastheadShell({
  home,
  rule,
  language,
  profile,
  queueCount,
  duplicatesCount = 0,
  archiveUpload = false,
}: {
  /** The mark and the Center's name, as a link home. */
  home: React.ReactNode;
  /** The proportional stream rule: four pixels, the archive's signature. */
  rule: React.ReactNode;
  /** The theme and language controls, visible at every width. */
  language: React.ReactNode;
  profile: Profile | null;
  queueCount: number;
  duplicatesCount?: number;
  /** A pending account with an archive-upload window open today (0043). */
  archiveUpload?: boolean;
}) {
  const t = useMessages();
  const pathname = usePathname();
  // The page the menu was opened on. Navigating anywhere else closes it, with
  // no effect needed: the menu is open only while that is still the page.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const header = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const approved = profile?.role === 'volunteer' || profile?.role === 'admin';
  const hasRow = approved;
  const tab = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);

  // The tools row: closed until asked. Pinned outlives navigation (a choice
  // about the row, not one page); hover and focus are momentary.
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [holding, setHolding] = useState(false);
  const rowOpen = pinned || hovered || holding;
  const leaveTimer = useRef<number | null>(null);

  const cancelLeave = useCallback(() => {
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
  }, []);
  const onEnter = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    cancelLeave();
    setHovered(true);
  }, [cancelLeave]);
  const onLeave = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    cancelLeave();
    leaveTimer.current = window.setTimeout(() => setHovered(false), HOVER_CLOSE_MS);
  }, [cancelLeave]);
  useEffect(() => cancelLeave, [cancelLeave]);

  const openRow = useCallback((byKeyboard: boolean) => {
    setPinned(true);
    // From the keyboard, focus goes to the first tool so the row is usable at once.
    if (byKeyboard) requestAnimationFrame(() => rowRef.current?.querySelector<HTMLElement>('a[href]')?.focus());
  }, []);
  const togglePin = useCallback(() => setPinned((was) => !was), []);
  const closeRow = useCallback(() => {
    cancelLeave();
    setPinned(false);
    setHovered(false);
    setHolding(false);
    requestAnimationFrame(() => tab.current?.focus());
  }, [cancelLeave]);

  // Escape or a tap outside closes the phone menu too.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!header.current?.contains(e.target as Node)) setOpenOn(null);
    };
    // Escape returns focus to the menu button: the panel is about to unmount,
    // and focus left inside it would otherwise fall to <body> (WCAG 2.4.3).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpenOn(null);
      toggle.current?.focus();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <header
      ref={header}
      className="sticky top-0 z-40 bg-paper/92 backdrop-blur-md"
    >
      {/*
        Three columns from `lg:` up: the mark at the start, the navigation in
        the true centre of the screen, the language and account at the end.
        The two outer columns share the leftover width equally, which is what
        keeps the middle centred however wide the ends are (Inon, 21.09.2026).
      */}
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 sm:px-6 lg:grid lg:grid-cols-[1fr_auto_1fr]">
        <div className="shrink-0">{home}</div>

        <div className="hidden lg:block">
          <PrimaryNav layout="bar" archiveUpload={archiveUpload} />
        </div>

        <div className="ms-auto flex items-center gap-2 lg:justify-self-end">
          {language}
          <div className="hidden items-center gap-2 lg:flex">
            <AccountNav profile={profile} layout="bar" />
          </div>
          <button
            ref={toggle}
            type="button"
            aria-expanded={open}
            aria-controls="masthead-panel"
            aria-label={open ? t('nav.closeMenu') : t('nav.openMenu')}
            onClick={() => setOpenOn(open ? null : pathname)}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-rule-strong text-ink transition-colors hover:bg-surface lg:hidden"
          >
            {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
          </button>
        </div>
      </div>

      {rule}

      {hasRow && (
        <div className="relative hidden lg:block" onPointerEnter={onEnter} onPointerLeave={onLeave}>
          {/* The tab: hover to look, click to open and keep open. */}
          <button
            ref={tab}
            type="button"
            data-archive-tab
            onClick={(e) => openRow(e.detail === 0)}
            aria-expanded={rowOpen}
            aria-controls="archive-tools-row"
            aria-label={t('nav.openArchiveBar')}
            tabIndex={rowOpen ? -1 : 0}
            className={[
              'absolute start-1/2 top-0 flex h-11 min-w-11 -translate-x-1/2 items-center gap-1 rounded-b-xl border border-t-0 border-rule bg-paper/95 px-4 text-sm font-medium text-muted shadow-lift backdrop-blur-md transition-opacity duration-300 hover:text-ink motion-reduce:transition-none rtl:translate-x-1/2',
              rowOpen ? 'pointer-events-none opacity-0' : 'opacity-100',
            ].join(' ')}
          >
            {t('nav.archive')}
            <ChevronDown size={14} aria-hidden />
          </button>
          <div
            id="archive-tools-row"
            ref={rowRef}
            data-archive-row={rowOpen ? 'open' : 'closed'}
            inert={!rowOpen}
            onClick={(e) => {
              // A link or a button inside does its own job; the row itself is the pin.
              if ((e.target as HTMLElement).closest('a,button,input,select,textarea')) return;
              togglePin();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); closeRow(); }
            }}
            onFocus={() => setHolding(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setHolding(false);
            }}
            className={[
              'absolute inset-x-0 top-0 grid cursor-pointer transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
              rowOpen
                ? 'grid-rows-[1fr] border-b border-rule bg-paper/95 opacity-100 shadow-lift backdrop-blur-md'
                : 'pointer-events-none grid-rows-[0fr] opacity-0',
            ].join(' ')}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="mx-auto flex min-h-12 max-w-6xl items-center justify-center gap-4 px-6 py-1.5">
                <ArchiveNav profile={profile} queueCount={queueCount} duplicatesCount={duplicatesCount} layout="bar" />
                <button
                  type="button"
                  onClick={togglePin}
                  aria-pressed={pinned}
                  aria-label={pinned ? t('nav.unpinRow') : t('nav.pinRow')}
                  title={pinned ? t('nav.unpinRow') : t('nav.pinRow')}
                  className={[
                    'flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-surface',
                    pinned ? 'text-accent-strong' : 'text-muted',
                  ].join(' ')}
                >
                  {pinned ? <Pin size={15} aria-hidden /> : <PinOff size={15} aria-hidden />}
                </button>
                <button
                  type="button"
                  onClick={closeRow}
                  aria-label={t('nav.closeArchiveBar')}
                  title={t('nav.closeArchiveBar')}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink"
                >
                  <X size={16} aria-hidden />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {profile?.role === 'pending' && (
        <div className="hidden border-b border-rule lg:block" data-pending-strip>
          <div className="mx-auto flex max-w-6xl justify-center px-6 py-2">
            <PendingNotice profile={profile} />
          </div>
        </div>
      )}

      {open && (
        <div
          id="masthead-panel"
          className="absolute inset-x-0 top-full max-h-[calc(100dvh-4.25rem)] overflow-y-auto border-b border-rule bg-paper shadow-lift lg:hidden"
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-4">
            <PrimaryNav layout="panel" archiveUpload={archiveUpload} />
            <ArchiveNav profile={profile} queueCount={queueCount} duplicatesCount={duplicatesCount} layout="panel" />
            <PendingNotice profile={profile} />
            <div className="border-t border-rule pt-3">
              <AccountNav profile={profile} layout="panel" />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
