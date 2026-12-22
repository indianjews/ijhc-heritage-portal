'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';

/**
 * Below `lg`, the filters fold behind one button so the results come first;
 * from `lg` up the sidebar is always there (sticky). Escape inside the open
 * panel closes it and puts focus back on the button.
 */
export function FilterDrawer({ active, children }: { active: number; children: ReactNode }) {
  const t = useMessages();
  const id = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div className="lg:sticky lg:top-6 lg:self-start">
      <button ref={button} type="button" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(!open)}
        className="mb-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-[var(--rd-indigo)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] lg:hidden">
        <SlidersHorizontal size={16} aria-hidden />
        {t('rd.portal.filterToggle', { count: active })}
      </button>
      <div id={`${id}-panel`} className={open ? 'block' : 'hidden lg:block'}
        onKeyDown={(event) => { if (event.key === 'Escape' && open) { setOpen(false); button.current?.focus(); } }}>
        {children}
      </div>
    </div>
  );
}
