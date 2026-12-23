'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertOctagon, Loader2, X } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { useMessages } from '@/lib/i18n/provider';
import { communityKey } from '@/lib/i18n/labels';
import { COMMUNITY_ORDER } from '@/lib/communities';
import type { MyItemPatchBody } from '@/lib/items/my-items';
import type { MyItem } from '@/lib/items/queries';
import type { Community } from '@/lib/types';

const field = 'min-h-11 w-full rounded-lg border border-[var(--color-control)] bg-[var(--rd-card,#fff)] px-3 py-2 text-start';

/**
 * A contributor's own pending item (0052), in a dialog with two separate
 * parts: (A) their words — title, notes, period, place, community and tag
 * suggestions; never the files — and (B) a critical note asking the expert to
 * delete it, which they can change or withdraw while it is pending. Once an
 * expert has decided, the server answers 409 and this says so.
 */
export function MyItemEditor({ item, onClose }: { item: MyItem; onClose: () => void }) {
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const [title, setTitle] = useState(item.title);
  const [notes, setNotes] = useState(item.contributor_description ?? '');
  const [period, setPeriod] = useState(item.period ?? '');
  const [place, setPlace] = useState(item.origin_place ?? '');
  const [community, setCommunity] = useState(item.community ?? '');
  const [tags, setTags] = useState<string[]>(item.contributor_keywords);
  const [tagText, setTagText] = useState('');
  const [note, setNote] = useState(item.contributor_delete_note ?? '');
  const [busy, setBusy] = useState<null | 'edit' | 'deleteRequest' | 'cancelDeleteRequest'>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [titleError, setTitleError] = useState(false);
  const [noteError, setNoteError] = useState(false);

  async function send(body: MyItemPatchBody, done: string) {
    setBusy(body.mode);
    setMessage(null);
    try {
      const response = await fetch(`/api/my-items/${item.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const answer = await response.json().catch(() => null);
      if (!response.ok || !answer?.ok) { setMessage({ text: answer?.error?.message ?? t('error.didNotGoThrough'), error: true }); return; }
      setMessage({ text: done });
      router.refresh();
    } catch {
      setMessage({ text: t('error.didNotGoThrough'), error: true });
    } finally {
      setBusy(null);
    }
  }

  function saveEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) { setTitleError(true); return; }
    setTitleError(false);
    void send({ mode: 'edit', title: title.trim(), notes: notes.trim() || null, period: period.trim() || null, place: place.trim() || null,
      community: (community || null) as Community | null, tags }, t('my.saved'));
  }

  function requestDeletion(event: React.FormEvent) {
    event.preventDefault();
    if (!note.trim()) { setNoteError(true); return; }
    setNoteError(false);
    void send({ mode: 'deleteRequest', note: note.trim() }, t('my.deleteSent'));
  }

  function addTag() {
    const value = tagText.trim();
    if (value && !tags.includes(value) && tags.length < 30) setTags([...tags, value.slice(0, 80)]);
    setTagText('');
  }

  return (
    <Modal title={<span dir="auto">{t('my.editTitle', { title: item.title })}</span>} onClose={onClose} closeDisabled={busy !== null}>
      <div className="space-y-8">
        <p className="text-sm text-[var(--rd-muted,#4b5563)]">{t('my.editIntro')}</p>

        {/* A — the words only. */}
        <form onSubmit={saveEdit} className="space-y-4" aria-labelledby={`${id}-edit`}>
          <h3 id={`${id}-edit`} className="text-lg font-medium">{t('my.editHeading')}</h3>
          <div className="space-y-1">
            <label htmlFor={`${id}-title`} className="block font-medium">{t('my.field.title')}</label>
            <input id={`${id}-title`} dir="auto" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={field}
              aria-invalid={titleError || undefined} aria-describedby={titleError ? `${id}-title-error` : undefined} />
            {titleError && <p id={`${id}-title-error`} role="alert" className="text-sm text-critical">{t('my.err.title')}</p>}
          </div>
          <div className="space-y-1">
            <label htmlFor={`${id}-notes`} className="block font-medium">{t('my.field.notes')}</label>
            <textarea id={`${id}-notes`} dir="auto" rows={4} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} className={field} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor={`${id}-period`} className="block font-medium">{t('my.field.period')}</label>
              <input id={`${id}-period`} dir="auto" maxLength={80} value={period} onChange={(e) => setPeriod(e.target.value)} className={field} />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${id}-place`} className="block font-medium">{t('my.field.place')}</label>
              <input id={`${id}-place`} dir="auto" maxLength={200} value={place} onChange={(e) => setPlace(e.target.value)} className={field} />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${id}-community`} className="block font-medium">{t('my.field.community')}</label>
            <select id={`${id}-community`} value={community} onChange={(e) => setCommunity(e.target.value)} className={field}>
              <option value="">{t('my.field.communityNone')}</option>
              {COMMUNITY_ORDER.map((value) => <option key={value} value={value}>{t(communityKey(value))}</option>)}
            </select>
          </div>
          <fieldset className="space-y-2">
            <legend className="font-medium">{t('my.field.tags')}</legend>
            <p id={`${id}-tags-hint`} className="text-sm text-[var(--rd-muted,#4b5563)]">{t('my.field.tagsHint')}</p>
            <ul className="flex flex-wrap gap-2">
              {tags.map((tag) => (
                <li key={tag} className="flex items-center gap-1 rounded-full border border-[var(--color-control)] ps-3">
                  <bdi dir="auto">{tag}</bdi>
                  <button type="button" className="inline-flex h-11 w-11 items-center justify-center rounded-full" aria-label={t('my.field.removeTag', { tag })}
                    onClick={() => setTags(tags.filter((x) => x !== tag))}><X size={14} aria-hidden /></button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <label htmlFor={`${id}-tag`} className="sr-only">{t('my.field.newTag')}</label>
              <input id={`${id}-tag`} dir="auto" maxLength={80} value={tagText} aria-describedby={`${id}-tags-hint`}
                onChange={(e) => setTagText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }} className={field} />
              <button type="button" onClick={addTag} className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-[var(--color-control)] px-4 font-medium">{t('my.field.addTag')}</button>
            </div>
          </fieldset>
          <p className="text-sm text-[var(--rd-muted,#4b5563)]">{t('my.noFiles')}</p>
          <button type="submit" disabled={busy !== null} className="rd-cta inline-flex min-h-11 items-center gap-2 rounded-full bg-[#b8500e] px-6 font-medium text-white disabled:opacity-60">
            {busy === 'edit' && <Loader2 size={16} className="animate-spin" aria-hidden />}{t('my.saveEdit')}
          </button>
        </form>

        {/* B — a critical note to the expert. Kept apart, and red. */}
        <form onSubmit={requestDeletion} aria-labelledby={`${id}-delete`} className="space-y-3 rounded-xl border-2 border-critical p-4">
          <h3 id={`${id}-delete`} className="flex items-center gap-2 text-lg font-medium text-critical"><AlertOctagon size={18} aria-hidden />{t('my.deleteHeading')}</h3>
          <p id={`${id}-delete-hint`} className="text-sm">{t('my.deleteIntro')}</p>
          {item.contributor_delete_requested && <p role="status" className="font-medium text-critical">{t('my.deleteActive')}</p>}
          <label htmlFor={`${id}-note`} className="block font-medium">{t('my.deleteNote')}</label>
          <textarea id={`${id}-note`} dir="auto" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} className={field}
            aria-invalid={noteError || undefined} aria-describedby={`${id}-delete-hint${noteError ? ` ${id}-note-error` : ''}`} />
          {noteError && <p id={`${id}-note-error`} role="alert" className="text-sm text-critical">{t('my.err.note')}</p>}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={busy !== null} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-6 font-medium text-white disabled:opacity-60">
              {busy === 'deleteRequest' && <Loader2 size={16} className="animate-spin" aria-hidden />}
              {t(item.contributor_delete_requested ? 'my.deleteUpdate' : 'my.deleteSend')}
            </button>
            {item.contributor_delete_requested && (
              <button type="button" disabled={busy !== null} onClick={() => void send({ mode: 'cancelDeleteRequest' }, t('my.deleteCancelled'))}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-critical px-6 font-medium text-critical disabled:opacity-60">
                {busy === 'cancelDeleteRequest' && <Loader2 size={16} className="animate-spin" aria-hidden />}{t('my.deleteCancel')}
              </button>
            )}
          </div>
        </form>

        {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-critical' : 'font-medium'}>{message.text}</p>}
        <button type="button" onClick={onClose} disabled={busy !== null} className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-control)] px-5 font-medium">{t('staging.dialog.close')}</button>
      </div>
    </Modal>
  );
}
