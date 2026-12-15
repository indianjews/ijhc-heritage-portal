'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A status message that takes focus when it appears: used after an action
 * whose button is gone from the page (a cancelled batch), so keyboard and
 * screen-reader users land on the outcome rather than at the top of nowhere.
 */
export function FocusedNotice({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return <p ref={ref} role="status" tabIndex={-1} className={className}>{children}</p>;
}
