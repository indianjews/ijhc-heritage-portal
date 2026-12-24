'use client';

import { useId, useRef, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { ImagePlus, Loader2 } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { fileUrl } from '@/lib/files/urls';
import { wantsThumbnail } from '@/lib/files/thumbnails';
import type { ItemFile } from '@/lib/types';

/**
 * "Generate preview" on /review/[id] (0056): for a video or PDF that has no
 * poster yet — uploaded before posters existed, or by a browser that could
 * not draw one. The expert's own browser fetches the file through the usual
 * authorised route (/api/files/[id]), draws the opening frame (or, for a
 * video, the frame the player is paused on) or the PDF's first page, sends it
 * to /api/uploads/thumbnail and attaches it with POST /api/items/[id]/thumbnail,
 * which checks the role and the record again. The result is shown here at
 * once and announced; the page then refreshes its data.
 *
 * Nothing changes when drawing fails: the message says so, and the file stays
 * exactly as it was.
 */
export function GeneratePreview({ itemId, file, player }: {
  itemId: string;
  file: ItemFile;
  /** The box holding the workbench's player, to read the frame a reviewer paused on. */
  player?: RefObject<HTMLElement | null>;
}) {
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const kind = wantsThumbnail(file.mime_type);
  if (!kind || (file.thumbnail_path && !made)) return null;

  const pausedAt = () => {
    const video = player?.current?.querySelector('video');
    return video && video.currentTime > 0 ? video.currentTime : undefined;
  };

  async function generate(atCurrentFrame: boolean) {
    setBusy(true); setStatus(null);
    try {
      const { makeThumbnail, uploadThumbnail } = await import('@/lib/files/make-thumbnail');
      const thumb = await makeThumbnail(fileUrl(file.id), file.mime_type, atCurrentFrame ? pausedAt() : undefined);
      if (!thumb) { setStatus({ ok: false, text: t('thumb.couldNotDraw') }); return; }
      const claim = await uploadThumbnail(thumb);
      if (!claim) { setStatus({ ok: false, text: t('thumb.notSaved') }); return; }
      const response = await fetch(`/api/items/${itemId}/thumbnail`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileId: file.id, thumbnail: claim }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) { setStatus({ ok: false, text: body?.error?.message ?? t('thumb.notSaved') }); return; }
      setMade(body.data.poster);
      setStatus({ ok: true, text: t('thumb.saved') });
      router.refresh();
    } catch {
      setStatus({ ok: false, text: t('thumb.couldNotDraw') });
    } finally {
      setBusy(false);
      requestAnimationFrame(() => statusRef.current?.focus());
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} data-generate-preview className="mt-3 rounded-xl border border-rule-strong bg-paper p-4">
      <h3 id={`${id}-title`} className="font-medium">{t('thumb.heading')}</h3>
      <p className="mt-1 text-sm text-muted">{t(kind === 'video' ? 'thumb.introVideo' : 'thumb.introPdf')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void generate(false)} disabled={busy}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary-strong px-5 font-medium text-white disabled:opacity-50">
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <ImagePlus size={16} aria-hidden />}
          {t(made ? 'thumb.again' : 'thumb.generate')}
        </button>
        {kind === 'video' && (
          <button type="button" onClick={() => void generate(true)} disabled={busy}
            className="inline-flex min-h-11 items-center rounded-full border border-rule-strong bg-paper px-5 font-medium hover:bg-paper-2 disabled:opacity-50">
            {t('thumb.currentFrame')}
          </button>
        )}
      </div>
      <p ref={statusRef} tabIndex={-1} role="status" aria-live="polite"
        className={status ? `mt-3 text-sm font-medium ${status.ok ? 'text-positive' : 'text-critical'}` : 'sr-only'}>
        {busy ? t('thumb.working') : status?.text}
      </p>
      {made && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={made} alt={t('thumb.madeAlt', { name: file.file_name })} className="mt-3 max-h-48 rounded-lg border border-rule-strong object-contain" />
      )}
    </section>
  );
}
