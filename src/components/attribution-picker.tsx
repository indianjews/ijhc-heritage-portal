'use client';

import { SearchInput } from '@/components/search-input';
import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, Search, UserRound, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';

export interface AttributedUser { id: string; name: string | null; email: string }

/**
 * "Attribute to user": an expert chooses the registered account a Collection
 * Upload is made for (0052). A search field (name or e-mail, at least two
 * characters) and the matching accounts as buttons; the chosen one is a chip
 * with a remove button. Not an ARIA combobox: a list of buttons needs no
 * arrow-key pattern, and claims none. Results come from /api/users/search,
 * which only experts and administrators may call.
 */
export function AttributionPicker({ value, onChange, disabled = false, label, hint, compact = false }: {
  value: AttributedUser | null;
  onChange: (user: AttributedUser | null) => void;
  disabled?: boolean;
  label?: string;
  hint?: string;
  /** A small box (Collection Upload, beside the consent): the shorter hint, and no "nobody chosen" line. */
  compact?: boolean;
}) {
  const t = useMessages();
  const id = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AttributedUser[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < 2) return;
    let live = true;
    const timer = window.setTimeout(() => {
      setBusy(true);
      fetch(`/api/users/search?q=${encodeURIComponent(trimmed)}`)
        .then(async (response) => {
          const body = await response.json().catch(() => null);
          if (!live) return;
          if (!response.ok || !body?.ok) { setProblem(true); setResults([]); return; }
          setProblem(false);
          setResults(body.data.users as AttributedUser[]);
        })
        .catch(() => { if (live) { setProblem(true); setResults([]); } })
        .finally(() => { if (live) setBusy(false); });
    }, 250);
    return () => { live = false; window.clearTimeout(timer); };
  }, [trimmed]);

  function choose(user: AttributedUser) {
    onChange(user);
    setQuery('');
    setResults(null);
  }

  const shown = trimmed.length >= 2 ? results : null;
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="font-medium">{label ?? t('attr.label')}</legend>
      <p id={`${id}-hint`} className="text-sm text-muted">{hint ?? t(compact ? 'attr.hintShort' : 'attr.hint')}</p>
      {value ? (
        <p className="flex flex-wrap items-center gap-2" role="status">
          <span className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-control bg-paper ps-4 pe-1">
            <UserRound size={16} aria-hidden />
            <span className="min-w-0 break-words"><bdi dir="auto">{value.name ?? value.email}</bdi>{value.name && <span className="text-muted"> · <bdi dir="ltr">{value.email}</bdi></span>}</span>
            <button type="button" onClick={() => { onChange(null); input.current?.focus(); }}
              aria-label={t('attr.remove', { name: value.name ?? value.email })}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-surface">
              <X size={16} aria-hidden />
            </button>
          </span>
        </p>
      ) : compact ? null : (
        <p className="text-sm text-ink">{t('attr.none')}</p>
      )}
      <label htmlFor={`${id}-q`} className="block text-sm font-medium">{t('attr.search')}</label>
      <span className="relative block">
        <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
        <SearchInput ref={input} id={`${id}-q`} autoComplete="off" value={query}
          aria-describedby={`${id}-hint`} onChange={(e) => setQuery(e.target.value)}
          className="min-h-11 w-full rounded-lg border border-control bg-paper ps-9 pe-3" />
      </span>
      <div aria-live="polite">
        {busy && <p className="inline-flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" aria-hidden />{t('attr.searching')}</p>}
        {problem && !busy && <p role="alert" className="text-sm text-critical">{t('attr.err.search')}</p>}
        {shown && !busy && !problem && (shown.length ? (
          <ul aria-label={t('attr.results')} className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-rule bg-paper p-1">
            {shown.map((user) => (
              <li key={user.id}>
                <button type="button" onClick={() => choose(user)}
                  className="flex min-h-11 w-full flex-wrap items-center gap-x-2 rounded-lg px-3 text-start hover:bg-surface">
                  <bdi dir="auto" className="font-medium">{user.name ?? user.email}</bdi>
                  {user.name && <bdi dir="ltr" className="text-sm text-muted">{user.email}</bdi>}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">{t('attr.noMatch')}</p>)}
      </div>
    </fieldset>
  );
}
