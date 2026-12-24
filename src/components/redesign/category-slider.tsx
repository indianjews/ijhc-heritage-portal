'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Landmark } from 'lucide-react';
import { FilePreview } from '@/components/file-preview';
import { useMessages } from '@/lib/i18n/provider';
import type { ItemFile } from '@/lib/types';

export interface CategoryCard {
  category: string;
  label: string;
  countLabel: string;
  href: string;
  cover: { file: ItemFile; alt: string } | null;
}

/**
 * One horizontal row of arch-topped category cards. The row scrolls by touch,
 * trackpad and keyboard (each card is a link, and focusing one scrolls it into
 * view); the Previous/Next buttons, below the row (24.12.2026), move one
 * screenful toward the start or the end, which in Hebrew is to the right or
 * the left. Each is disabled at its own edge.
 */
export function CategorySlider({ cards }: { cards: CategoryCard[] }) {
  const t = useMessages();
  const id = useId();
  const row = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ atStart: true, atEnd: true });

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    // scrollLeft runs negative in right-to-left layouts; the distance from the start is its size.
    const from = Math.abs(el.scrollLeft);
    setEdges({ atStart: from <= 1, atEnd: from + el.clientWidth >= el.scrollWidth - 1 });
  }, []);

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const frame = requestAnimationFrame(measure);
    el.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => { cancelAnimationFrame(frame); el.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); };
  }, [measure]);

  function go(toward: 'start' | 'end') {
    const el = row.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === 'rtl';
    const step = el.clientWidth * 0.85 * (toward === 'end' ? 1 : -1) * (rtl ? -1 : 1);
    el.scrollBy({ left: step });
  }

  const arrow = 'inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--rd-indigo)] bg-[var(--rd-card)] text-[var(--rd-indigo)] transition-colors hover:bg-[var(--rd-tint)] disabled:opacity-40';
  return (
    <div>
      {/* Proportions (24.12.2026), matched to the compact recent cards: w-60/sm:w-64 → w-36/sm:w-44
          (240/256px → 144/176px wide, 3:4 tall), gap-5 → gap-3, label text-xl → text-base, padding p-5 → p-3. */}
      <ul id={`${id}-row`} ref={row} data-category-row className="rd-slider -mx-2 flex snap-x snap-mandatory gap-3 overflow-x-auto px-2 pb-3">
        {cards.map((card) => (
          <li key={card.category} data-category-gate className="w-36 shrink-0 snap-start sm:w-44">
            <Link href={card.href} className="group block rounded-t-full rounded-b-2xl focus-visible:outline-offset-4">
              <span className="relative block aspect-[3/4] overflow-hidden rounded-t-full rounded-b-2xl border border-[var(--rd-gold)] bg-[var(--rd-tint)] shadow-sm transition-shadow duration-300 group-hover:shadow-md">
                {card.cover ? (
                  <span className="absolute inset-0 transition-transform duration-700 group-hover:scale-[1.04]">
                    <FilePreview file={card.cover.file} alt="" still />
                  </span>
                ) : (
                  <span aria-hidden className="absolute inset-0 flex items-center justify-center">
                    <span className="flex h-2/3 w-2/3 items-center justify-center rounded-t-full border border-[var(--rd-gold)] bg-[var(--rd-bg)]">
                      <Landmark size={28} className="text-[var(--rd-indigo-2)]" />
                    </span>
                  </span>
                )}
                {/* Indigo under the label, solid where the words sit: white type at 14:1. */}
                <span aria-hidden className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-[var(--rd-indigo)] from-35% via-[var(--rd-indigo)]/70 to-transparent" />
                <span className="absolute inset-x-0 bottom-0 p-3 text-center">
                  <span className="block text-base leading-snug font-medium break-words text-white">{card.label}</span>
                  <span className="mt-0.5 block text-xs text-[var(--rd-on-dark)]">{card.countLabel}</span>
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {/* Below the row, at the writing-end side; a quiet gold rule leads to them. */}
      <div data-slider-arrows className="mt-1 flex items-center justify-end gap-2">
        <span aria-hidden className="me-1 h-px w-12 bg-[var(--rd-gold)]" />
        <button type="button" className={arrow} aria-label={t('rd.categories.previous')} aria-controls={`${id}-row`} disabled={edges.atStart} onClick={() => go('start')}>
          <ChevronLeft size={20} className="rtl:rotate-180" aria-hidden />
        </button>
        <button type="button" className={arrow} aria-label={t('rd.categories.next')} aria-controls={`${id}-row`} disabled={edges.atEnd} onClick={() => go('end')}>
          <ChevronRight size={20} className="rtl:rotate-180" aria-hidden />
        </button>
      </div>
    </div>
  );
}
