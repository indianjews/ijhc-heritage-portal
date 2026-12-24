'use client';

import { useState, type ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * A search or filter box that reads the right way in Hebrew (24.12.2026).
 *
 * Every search box had `dir="auto"`, which is right for what a person types
 * but wrong while the box is empty: with nothing typed, "auto" resolves to
 * left-to-right, so in Hebrew the placeholder sat on the left and the caret
 * started there. Here the box inherits the page's direction while it is empty
 * (placeholder and caret at the writing start: the right in Hebrew, the left
 * in English) and becomes `dir="auto"` as soon as there is text, so a typed
 * Hebrew or English query keeps its own direction. In a right-to-left page,
 * typed text stays right-aligned (`rtl:text-right`) whatever its language.
 * Alignment is logical (`text-start`); never `text-left`, `pl-*` or `pr-*`.
 *
 * A drop-in `<input>`: every prop passes through (`ref` included), it works
 * controlled (`value`) or uncontrolled (`defaultValue`, e.g. a GET form), and
 * `type` defaults to "search".
 */
export function SearchInput({ className, onInput, type = 'search', ...props }: ComponentProps<'input'>) {
  const [typed, setTyped] = useState(() => String(props.defaultValue ?? '').length > 0);
  const filled = props.value !== undefined ? String(props.value).length > 0 : typed;
  return (
    <input
      {...props}
      type={type}
      dir={filled ? 'auto' : undefined}
      data-search-input=""
      onInput={(event) => { setTyped(event.currentTarget.value.length > 0); onInput?.(event); }}
      className={cn('text-start rtl:text-right', className)}
    />
  );
}
