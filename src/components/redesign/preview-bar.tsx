'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, Loader2, Undo2 } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';

/**
 * The administrator's switch between the classic site and the redesign
 * preview: a slim strip above the header, rendered by the root layout only for
 * an account the server has checked is `admin`, at the same place in both
 * designs so it keeps keyboard focus across the switch. Nobody else ever
 * receives it.
 */
export function PreviewBar({ active }: { active: boolean }) {
  const t = useMessages();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [switched, setSwitched] = useState<null | 'redesign' | 'classic'>(null);

  async function toggle() {
    setBusy(true);
    setProblem(false);
    try {
      const mode = active ? 'classic' : 'redesign';
      const response = await fetch('/api/ui-preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode }),
      });
      if (!response.ok) throw new Error(String(response.status));
      setSwitched(mode);
      router.refresh();
    } catch {
      setProblem(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ui-preview-bar border-b border-rule bg-paper-2">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-end gap-x-3 gap-y-1 px-4 py-1 text-sm sm:px-6">
        <p className="text-muted">{t(active ? 'preview.activeNote' : 'preview.adminsOnly')}</p>
        <button type="button" onClick={() => void toggle()} disabled={busy}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-control bg-paper px-4 font-medium text-ink hover:bg-surface disabled:opacity-60">
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : active ? <Undo2 size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          {t(active ? 'preview.backToClassic' : 'preview.tryNew')}
        </button>
        <p role="status" className="sr-only">{switched ? t(switched === 'redesign' ? 'preview.nowNew' : 'preview.nowClassic') : ''}</p>
        {problem && <p role="alert" className="text-critical">{t('preview.error')}</p>}
      </div>
    </div>
  );
}
