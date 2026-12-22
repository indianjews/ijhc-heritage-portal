'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';

export interface FacetLink { value: string; label: string; count: number; href: string; selected: boolean }

/**
 * One sidebar facet: an h3 holding a disclosure button (not <details>, so the
 * heading stays a heading), and the options as links that toggle the filter,
 * each with its count of matching published records. Long lists show the
 * first few and a "Show all" button.
 */
const SHOWN = 8;

export function FacetSection({ title, options, defaultOpen = true }: { title: string; options: FacetLink[]; defaultOpen?: boolean }) {
  const t = useMessages();
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [everything, setEverything] = useState(false);
  const visible = everything ? options : options.filter((o, i) => i < SHOWN || o.selected);
  return (
    <div className="border-b border-[var(--color-rule)] py-2 last:border-b-0">
      <h3>
        <button type="button" aria-expanded={open} aria-controls={`${id}-list`} onClick={() => setOpen(!open)}
          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-1 text-start font-medium text-[var(--rd-indigo)]">
          {title}
          <ChevronDown size={18} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
        </button>
      </h3>
      <div id={`${id}-list`} hidden={!open}>
        {options.length === 0 ? (
          <p className="px-1 pb-2 text-sm text-[var(--rd-muted)]">{t('rd.portal.noOptions')}</p>
        ) : (
          <ul className="pb-2">
            {visible.map((option) => (
              <li key={option.value}>
                <Link href={option.href} scroll={false}
                  aria-label={option.selected ? t('rd.portal.removeFilter', { name: `${title}: ${option.label}` }) : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm ${option.selected ? 'bg-[var(--rd-indigo)] font-medium text-white' : 'text-[var(--rd-text)] hover:bg-[var(--rd-tint)]'}`}>
                  <span aria-hidden className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${option.selected ? 'border-white' : 'border-[var(--color-control)]'}`}>
                    {option.selected && <Check size={12} />}
                  </span>
                  <span dir="auto" className="min-w-0 flex-1 break-words">{option.label}</span>{' '}
                  <span className={option.selected ? 'text-white' : 'text-[var(--rd-muted)]'}>({option.count})</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {options.length > SHOWN && (
          <button type="button" onClick={() => setEverything(!everything)} aria-controls={`${id}-list`}
            className="mb-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-[var(--rd-saffron-hover)] underline-offset-4 hover:underline">
            {everything ? t('rd.portal.showFewer') : t('rd.portal.showAll', { count: options.length })}
          </button>
        )}
      </div>
    </div>
  );
}
