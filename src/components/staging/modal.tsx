'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * A modal dialog for the staging screens, the same way the archive's other
 * dialogs work (cancel-batch-dialog.tsx): it takes focus (on `initialFocus`,
 * else its first control), Tab and Shift+Tab stay inside, Escape closes it,
 * and focus goes back to whatever opened it.
 */
export function Modal({ title, onClose, children, describedBy, alert = false, initialFocus, closeDisabled = false }: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  describedBy?: string;
  /** role="alertdialog" for a destructive confirmation. */
  alert?: boolean;
  initialFocus?: React.RefObject<HTMLElement | null>;
  /** While busy, Escape does nothing. */
  closeDisabled?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;
    const target = initialFocus?.current ?? box.current?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]');
    target?.focus();
    return () => {
      const back = opener.current as HTMLElement | null;
      // After the dialog is gone from the page.
      requestAnimationFrame(() => back?.focus?.());
    };
    // Only on open: focus is not moved again while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!closeDisabled) onClose();
      return;
    }
    if (event.key !== 'Tab' || !box.current) return;
    const focusable = Array.from(box.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4">
      <div ref={box} role={alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={describedBy}
        onKeyDown={onKeyDown} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-rule bg-paper p-5 shadow-xl sm:p-6">
        <h2 id={`${id}-title`} className="font-display text-xl">{title}</h2>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}
