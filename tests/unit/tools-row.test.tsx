import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/review', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/i18n/provider', () => ({ useMessages: () => (key: string) => key }));
vi.mock('@/components/site-nav', () => ({
  PrimaryNav: () => null,
  AccountNav: () => null,
  PendingNotice: ({ profile }: { profile: { role: string } | null }) => (profile?.role === 'pending' ? <p>pending notice</p> : null),
  ArchiveNav: () => <a href="#queue">queue</a>,
}));

import { HOVER_CLOSE_MS, MastheadShell } from '@/components/masthead-shell';

/**
 * The experts' Archive bar (24.12.2026): experts and administrators only;
 * closed until asked; hovering its tab reveals it and leaving folds it again;
 * clicking the tab opens and keeps it; the pin keeps it; × and Escape close
 * it. Nothing opens it by itself — not arriving, not scrolling, not pulling up.
 */
const as = (role: string) => ({ id: 'a', role, email: 'a@x.org' }) as never;

function renderShell(role = 'admin') {
  render(<MastheadShell home={null} rule={null} language={null} profile={as(role)} queueCount={0} />);
  const row = () => document.querySelector('[data-archive-row]') as HTMLElement | null;
  const tab = () => document.querySelector('[data-archive-tab]') as HTMLButtonElement | null;
  const isOpen = () => row()?.getAttribute('data-archive-row') === 'open';
  return { row, tab, isOpen };
}

describe('the Archive bar', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('is there for content experts and administrators only — never for contributors or visitors', () => {
    for (const role of ['admin', 'volunteer']) {
      const { tab, row, isOpen } = renderShell(role);
      expect(tab()).not.toBeNull();
      expect(row()).not.toBeNull();
      expect(isOpen()).toBe(false);
      document.body.innerHTML = '';
    }
    const pending = renderShell('pending');
    expect(pending.tab()).toBeNull();
    expect(pending.row()).toBeNull();
    // A pending account keeps its "awaiting approval" notice, in a plain strip instead.
    expect(document.querySelector('[data-pending-strip]')!.textContent).toBe('pending notice');
    document.body.innerHTML = '';
    render(<MastheadShell home={null} rule={null} language={null} profile={null} queueCount={0} />);
    expect(document.querySelector('[data-archive-tab]')).toBeNull();
  });

  it('closed on arrival and inert, and nothing opens it by itself: no timer, no scroll, no wheel, no pull at the top', () => {
    const { row, isOpen } = renderShell();
    expect(isOpen()).toBe(false);
    expect(row()!.hasAttribute('inert')).toBe(true);
    act(() => vi.advanceTimersByTime(10_000));
    act(() => {
      window.scrollY = 400; window.dispatchEvent(new Event('scroll'));
      window.scrollY = 0; window.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }));
    });
    fireEvent.pointerEnter(document.querySelector('header')!, { pointerType: 'mouse' });
    expect(isOpen()).toBe(false);
  });

  it('hovering the tab reveals it; leaving folds it again a moment later; coming back in time keeps it', () => {
    const { tab, isOpen } = renderShell();
    const area = tab()!.parentElement!;
    fireEvent.pointerEnter(area, { pointerType: 'mouse' });
    expect(isOpen()).toBe(true);
    fireEvent.pointerLeave(area, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS - 50));
    expect(isOpen()).toBe(true);
    fireEvent.pointerEnter(area, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS * 3));
    expect(isOpen()).toBe(true);
    fireEvent.pointerLeave(area, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS + 10));
    expect(isOpen()).toBe(false);
    // A touch is not a hover.
    fireEvent.pointerEnter(area, { pointerType: 'touch' });
    expect(isOpen()).toBe(false);
  });

  it('clicking the tab opens it and keeps it open, even after the pointer leaves', () => {
    const { tab, isOpen } = renderShell();
    expect(tab()!.getAttribute('aria-expanded')).toBe('false');
    expect(tab()!.getAttribute('aria-controls')).toBe('archive-tools-row');
    expect(tab()!.className).toMatch(/h-11/);
    fireEvent.click(tab()!, { detail: 1 });
    expect(isOpen()).toBe(true);
    expect(tab()!.getAttribute('aria-expanded')).toBe('true');
    fireEvent.pointerLeave(tab()!.parentElement!, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(60_000));
    expect(isOpen()).toBe(true);
    expect(screen.getByRole('button', { name: 'nav.unpinRow' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('from the keyboard, the tab opens it with focus on the first tool; Escape closes it and focus returns to the tab', () => {
    const { tab, row, isOpen } = renderShell();
    fireEvent.click(tab()!, { detail: 0 });
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(screen.getByText('queue'));
    fireEvent.keyDown(row()!, { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(tab());
  });

  it('× closes it whenever it is open; the pin toggles keeping it open', () => {
    const { tab, isOpen } = renderShell();
    fireEvent.pointerEnter(tab()!.parentElement!, { pointerType: 'mouse' });
    fireEvent.click(screen.getByRole('button', { name: 'nav.pinRow' }));
    fireEvent.pointerLeave(tab()!.parentElement!, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(5_000));
    expect(isOpen()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'nav.closeArchiveBar' }));
    expect(isOpen()).toBe(false);
    expect(screen.getByRole('button', { name: 'nav.openArchiveBar', hidden: true })).toBe(tab());
  });

  it('is not pinned by following one of its links; its motion stops under reduced motion', () => {
    const { tab, row, isOpen } = renderShell();
    fireEvent.pointerEnter(tab()!.parentElement!, { pointerType: 'mouse' });
    fireEvent.click(screen.getByText('queue'));
    fireEvent.pointerLeave(tab()!.parentElement!, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS + 10));
    expect(isOpen()).toBe(false);
    expect(row()!.className).toMatch(/motion-reduce:transition-none/);
    expect(tab()!.className).toMatch(/motion-reduce:transition-none/);
  });
});
