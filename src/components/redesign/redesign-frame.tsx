'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { isRedesignRoute } from '@/lib/ui-preview';
import './redesign.css';

/**
 * Mounted by the root layout only when the server has resolved the preview as
 * active (an administrator who asked for it). The layout is not re-rendered on
 * client navigation, so the choice between the two shells is made here, by the
 * current path: the redesigned routes get `data-ui-theme="redesign"` and the
 * redesigned footer; every other page keeps the classic look. The header is
 * the same component in both (one navigation, never two that drift apart),
 * restyled by the scoped tokens in `redesign.css`.
 */
export function RedesignFrame({ header, children, footer, classicFooter }: {
  header: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  classicFooter: ReactNode;
}) {
  const redesign = isRedesignRoute(usePathname());
  return (
    <div data-ui-theme={redesign ? 'redesign' : undefined} className="flex flex-1 flex-col">
      {header}
      {children}
      {redesign ? footer : classicFooter}
    </div>
  );
}
