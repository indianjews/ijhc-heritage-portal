'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Copy, Loader2 } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { hashFile } from '@/lib/files/hash';
import { batchDuplicates } from '@/lib/files/duplicate-hint';
import type { OwnDuplicate } from '@/lib/files/own-duplicates';

/**
 * "You already uploaded this file" — before anything is uploaded (24.12.2026).
 *
 * The hook hashes each picked file once (in the browser, the same SHA-256 the
 * server keeps) and asks POST /api/uploads/own-duplicates which of them the
 * signed-in person already has among their OWN live records. Signed out, the
 * route answers 401 and nothing is shown: an anonymous visitor can never ask
 * whether the archive holds a file.
 *
 * The panel lists each match with where to see it (a published record's page;
 * for experts the review screen; otherwise My Space) and an "Upload it anyway"
 * box, unticked: an unticked file is skipped — never signed, never sent to
 * storage. The same file twice in this selection is mentioned too.
 */
export interface CheckedFile { id: string; fileName: string; checksum?: string | null }

export function useOwnDuplicateCheck(files: { id: string; file: File }[]) {
  const hashes = useRef(new Map<string, string>());
  const [checksums, setChecksums] = useState<Map<string, string>>(new Map());
  const [matches, setMatches] = useState<Map<string, OwnDuplicate>>(new Map());
  const [checking, setChecking] = useState(false);
  const key = files.map((file) => file.id).join('|');

  useEffect(() => {
    if (!files.length) return;
    let cancelled = false;
    (async () => {
      setChecking(true);
      try {
        for (const { id, file } of files) {
          if (!hashes.current.has(id)) hashes.current.set(id, await hashFile(file));
          if (cancelled) return;
        }
        const current = new Map(files.map(({ id }) => [id, hashes.current.get(id)!]));
        setChecksums(current);
        const wanted = [...new Set(current.values())];
        const response = await fetch('/api/uploads/own-duplicates', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checksums: wanted.slice(0, 200) }),
        });
        const body = await response.json().catch(() => null);
        if (cancelled) return;
        // Signed out (401), or the check failed: no warnings — never a reason to stop an upload.
        const found: OwnDuplicate[] = response.ok && body?.ok ? body.data.matches : [];
        setMatches(new Map(found.map((match) => [match.checksum, match])));
      } catch {
        if (!cancelled) setMatches(new Map());
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => { cancelled = true; };
    // The list of ids is the identity of the selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // With nothing picked there is nothing to check (and nothing still checking).
  if (!files.length) return { checksums: new Map<string, string>(), matches: new Map<string, OwnDuplicate>(), checking: false };
  return { checksums, matches, checking };
}

export function OwnDuplicatePanel({ files, matches, checking, uploadAnyway, onToggle }: {
  files: CheckedFile[];
  matches: Map<string, OwnDuplicate>;
  checking: boolean;
  uploadAnyway: Set<string>;
  onToggle: (fileId: string, upload: boolean) => void;
}) {
  const t = useMessages();
  const id = useId();
  const own = files.filter((file) => file.checksum && matches.has(file.checksum));
  const twice = batchDuplicates(files);
  const repeated = files.filter((file) => twice.has(file.id));

  if (checking) {
    return (
      <p role="status" aria-live="polite" className="mt-4 flex items-center gap-2 text-sm text-muted" data-own-duplicates-checking>
        <Loader2 size={15} className="animate-spin" aria-hidden />{t('owndup.checking')}
      </p>
    );
  }
  if (!own.length && !repeated.length) return null;

  return (
    <section aria-labelledby={`${id}-heading`} data-own-duplicates className="mt-5 rounded-lg border-s-[3px] border-accent bg-accent-wash px-4 py-3.5">
      <h3 id={`${id}-heading`} className="flex items-center gap-2 font-medium text-ink">
        <Copy size={16} aria-hidden />{t('owndup.heading')}
      </h3>
      {own.length > 0 && (
        <>
          <p className="mt-1 text-sm text-ink">{t('owndup.intro')}</p>
          <ul className="mt-2 space-y-2">
            {own.map((file) => {
              const match = matches.get(file.checksum!)!;
              const anyway = uploadAnyway.has(file.id);
              return (
                <li key={file.id} data-own-duplicate={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 flex-1 leading-relaxed">
                    {t('owndup.file', { name: '⁨' + file.fileName + '⁩' })}{' '}
                    <span className="text-muted">{t(match.state === 'approved' ? 'owndup.state.approved' : 'owndup.state.pending')}</span>
                    {' · '}
                    <Link href={match.href} target="_blank" className="inline-flex min-h-11 items-center underline underline-offset-2">
                      {t('owndup.view')}<span className="sr-only">: {file.fileName}{t('owndup.newTab')}</span>
                    </Link>
                  </span>
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-medium text-ink">
                    <input type="checkbox" checked={anyway} onChange={(event) => onToggle(file.id, event.target.checked)}
                      className="h-5 w-5 accent-[var(--color-accent-strong)]" />
                    {t('owndup.anyway')}<span className="sr-only">: {file.fileName}</span>
                  </label>
                  <span className="basis-full text-sm text-muted" aria-live="polite">
                    {t(anyway ? 'owndup.willUpload' : 'owndup.willSkip')}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {repeated.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {repeated.map((file) => (
            <li key={file.id} className="leading-relaxed">{t('upload.duplicate.batch', { name: '⁨' + file.fileName + '⁩' })}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
