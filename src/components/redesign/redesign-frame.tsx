'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { isMuseumRoute } from './routes';
import './redesign.css';

/**
 * The site's frame, for every visitor. The root layout is not re-rendered on
 * client navigation, so the choice of look is made here, by the current path:
 * the public museum pages (`routes.ts`) get `data-ui-theme="redesign"` and the
 * indigo footer; the work areas and the other pages keep the working look and
 * footer. The header is one component everywhere (one navigation, never two
 * that drift apart), restyled on the museum pages by the scoped tokens in
 * `redesign.css`.
 */
export function RedesignFrame({ header, children, footer, workFooter }: {
  header: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  workFooter: ReactNode;
}) {
  const redesign = isMuseumRoute(usePathname());
  return (
    <div data-ui-theme={redesign ? 'redesign' : undefined} className="flex flex-1 flex-col">
      {header}
      {children}
      {redesign ? footer : workFooter}
    </div>
  );
}
