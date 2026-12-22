'use client';

import { useCallback, useState } from 'react';

/** Where the Center drops the hero photograph (docs/RUNBOOK.md). */
export const HERO_IMAGE = '/images/hero-synagogue.jpg';

/**
 * The hero photograph, decorative (alt=""), filling its frame with
 * `object-cover` and asked for first. It sits absolutely inside a frame whose
 * size never depends on it, so it cannot shift the layout. It stays invisible
 * until it has loaded: while it loads, or if the file is not there, the indigo
 * gradient behind it is the hero. Even a photograph that finished loading
 * before React started is caught (the callback ref below).
 */
export function HeroImage() {
  const [state, setState] = useState<'loading' | 'loaded' | 'missing'>('loading');
  // Attached once: a photograph that finished (or failed) before hydration fires no events.
  const img = useCallback((el: HTMLImageElement | null) => {
    if (el?.complete) setState(el.naturalWidth > 0 ? 'loaded' : 'missing');
  }, []);

  if (state === 'missing') return null;
  return (
    // A fixed public file, not a signed URL; next/image would add nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={img}
      src={HERO_IMAGE}
      alt=""
      aria-hidden
      fetchPriority="high"
      loading="eager"
      decoding="async"
      data-state={state}
      onLoad={() => setState('loaded')}
      onError={() => setState('missing')}
      className={`absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-700 ${state === 'loaded' ? 'opacity-100' : 'opacity-0'}`}
    />
  );
}
