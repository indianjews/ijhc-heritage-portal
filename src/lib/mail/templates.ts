import type { Mail } from './index';
import { en, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { reader, resolve } from '@/lib/i18n';
import type { CorrectionChanges } from '@/lib/items/public-input';
import { fieldDef } from '@/lib/fields/registry';
import { fieldLabel } from '@/lib/fields/labels';

export function recordFeedbackMail(input: {
  to: string; language: string | null; title: string; kind: 'comment' | 'correction' | 'report';
  body: string; changes?: CorrectionChanges; publicUrl: string; objectionUrl?: string;
  /** For a private report: why, and where experts decide it. */
  reason?: string; reviewUrl?: string;
}): Mail {
  const languages = input.language ? [input.language] : ['he', 'en'];
  const parts = languages.map(language => {
    const t = reader(resolve(language));
    const title = t(input.kind === 'comment' ? 'public.mailComment' : input.kind === 'report' ? 'report.mailTitle' : 'public.mailCorrection', { title: input.title });
    const changes = Object.entries(input.changes ?? {}).map(([key, value]) => {
      const def = key.startsWith('field:') ? fieldDef(key.slice(6)) : null;
      const label = def ? fieldLabel(t, def) : key === 'title' ? t('public.title') : key === 'description' ? t('public.description') :
        key === 'period' ? t('record.period') : t('record.placeOfOrigin');
      return `${label}: ${value.from || t('public.none')} → ${value.to || t('public.none')}`;
    });
    const reason = input.kind === 'report' && input.reason ? `${t('report.reason')}: ${t(`report.reason.${input.reason}` as MessageKey)}` : '';
    const summary = [reason, ...changes, input.body].filter(Boolean).join('\n');
    return { title, text: `${title}\n\n${summary}\n\n${t('public.view')}: ${input.publicUrl}${input.objectionUrl ? `\n${t('public.object')}: ${input.objectionUrl}` : ''}${input.reviewUrl ? `\n${t('report.open')}: ${input.reviewUrl}` : ''}`,
      html: `<section lang="${language === 'he' ? 'he' : 'en'}" dir="${language === 'he' ? 'rtl' : 'ltr'}"><h2>${escape(title)}</h2><p style="white-space:pre-wrap">${escape(summary)}</p>${button(input.publicUrl, t('public.view'))}${input.objectionUrl ? button(input.objectionUrl, t('public.object')) : ''}${input.reviewUrl ? button(input.reviewUrl, t('report.open')) : ''}</section>` };
  });
  return { to: input.to, subject: parts.map(p => p.title).join(' · '), text: parts.map(p => p.text).join('\n\n'),
    html: `<!doctype html><html><body style="background:#fff;color:#1f1d1a;font:18px/1.6 Arial,sans-serif"><main style="max-width:560px;margin:auto;padding:24px">${parts.map(p => p.html).join('<hr>')}</main></body></html>` };
}

/**
 * The two messages the archive sends a contributor.
 *
 * Both are in Hebrew and English together. The archive does not keep the
 * language a contributor used — the published notice goes out days later, from
 * a Moderator's session — and a Hebrew-only note to a contributor in Kochi is
 * as useless as an English-only one to a grandmother in Be'er Sheva.
 *
 * The title is the contributor's own words, so it is escaped before it goes
 * into HTML: a title is a string a stranger typed.
 */

function escape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shell(he: string, en: string): string {
  return [
    '<!doctype html><html><body style="margin:0;background:#ffffff;color:#1f1d1a;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6">',
    '<div style="max-width:560px;margin:0 auto;padding:24px 16px">',
    `<div dir="rtl" lang="he" style="text-align:right">${he}</div>`,
    '<hr style="border:none;border-top:1px solid #ddd6cc;margin:24px 0">',
    `<div dir="ltr" lang="en" style="text-align:left">${en}</div>`,
    '<p style="margin-top:32px;font-size:13px;color:#6b645a">IJHC · Indian Jewish Heritage Center</p>',
    '</div></body></html>',
  ].join('');
}

function button(href: string, label: string): string {
  return `<p><a href="${escape(href)}" style="display:inline-block;background:#8a3b12;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px">${label}</a></p>`;
}

/** Sent the moment a submission is saved. The receipt link is the way back to it. */
export function receiptMail(to: string, title: string, receiptUrl: string): Mail {
  const t = escape(title);
  return {
    to,
    subject: 'קיבלנו את הפריט ששלחת · We received your item',
    text: [
      `תודה. קיבלנו את "${title}" והוא ממתין לבדיקה של מומחה תוכן.`,
      `בקישור הזה אפשר לראות מה קרה איתו: ${receiptUrl}`,
      '',
      `Thank you. We received "${title}" and it is waiting for a Content Expert to review it.`,
      `This link shows what happened to it: ${receiptUrl}`,
    ].join('\n'),
    html: shell(
      `<p>תודה. קיבלנו את <strong>${t}</strong> והוא ממתין לבדיקה של מומחה תוכן.</p><p>בקישור הזה אפשר לראות מה קרה איתו, בכל זמן:</p>${button(receiptUrl, 'מה קרה עם הפריט')}`,
      `<p>Thank you. We received <strong>${t}</strong> and it is waiting for a Content Expert to review it.</p><p>This link shows what happened to it, at any time:</p>${button(receiptUrl, 'Where my item is')}`,
    ),
  };
}

/** Sent when a Moderator publishes the record. The public link is the one to share. */
export function publishedMail(to: string, title: string, publicUrl: string): Mail {
  const t = escape(title);
  return {
    to,
    subject: 'הפריט ששלחת פורסם בארכיון · Your item is now in the archive',
    text: [
      `"${title}" פורסם בארכיון המורשת של יהדות הודו.`,
      `זה הקישור לשתף עם המשפחה והחברים: ${publicUrl}`,
      '',
      `"${title}" is now published in the Indian Jewish Heritage archive.`,
      `This is the link to share with family and friends: ${publicUrl}`,
    ].join('\n'),
    html: shell(
      `<p><strong>${t}</strong> פורסם בארכיון המורשת של יהדות הודו.</p><p>זה הקישור לשתף עם המשפחה והחברים:</p>${button(publicUrl, 'לפריט בארכיון')}`,
      `<p><strong>${t}</strong> is now published in the Indian Jewish Heritage archive.</p><p>This is the link to share with family and friends:</p>${button(publicUrl, 'See it in the archive')}`,
    ),
  };
}

/*
 * The two messages the archive sends its own people (22.09.2026). Who gets them
 * is decided in `recipients.ts`; an administrator sets it per account on
 * /manage/accounts.
 */

/** A new submission is waiting. Sent to moderators marked to hear about uploads. */
export function newSubmissionMail(to: string, title: string, reviewUrl: string, duplicate = false): Mail {
  const t = escape(title);
  return {
    to,
    subject: `פריט חדש ממתין לבדיקה · New item to review: ${title}`,
    text: [
      `פריט חדש הגיע לארכיון וממתין לבדיקה: "${title}".`,
      `לבדיקה: ${reviewUrl}`,
      ...(duplicate ? [he['duplicates.mail'], en['duplicates.mail']] : []),
      '',
      `A new item has arrived and is waiting for review: "${title}".`,
      `Review it: ${reviewUrl}`,
      '',
      'את ההתראות האלה מנהל מערכת מדליק ומכבה בעמוד החשבונות. · An administrator turns these on and off on the accounts page.',
    ].join('\n'),
    html: shell(
      `<p>פריט חדש הגיע לארכיון וממתין לבדיקה: <strong>${t}</strong>.</p>${duplicate ? `<p>${escape(he['duplicates.mail'])}</p>` : ''}${button(reviewUrl, 'לבדיקת הפריט')}<p style="font-size:13px;color:#6b645a">את ההתראות האלה מנהל מערכת מדליק ומכבה בעמוד החשבונות.</p>`,
      `<p>A new item has arrived and is waiting for review: <strong>${t}</strong>.</p>${duplicate ? `<p>${escape(en['duplicates.mail'])}</p>` : ''}${button(reviewUrl, 'Review it')}<p style="font-size:13px;color:#6b645a">An administrator turns these on and off on the accounts page.</p>`,
    ),
  };
}

/** A record went into the portal. Sent to the moderator who published it and to administrators who asked. */
export function publicationNoticeMail(to: string, title: string, publicUrl: string, publishedBy: string): Mail {
  const t = escape(title);
  const by = escape(publishedBy);
  return {
    to,
    subject: `פורסם בפורטל · Published: ${title}`,
    text: [
      `"${title}" פורסם בפורטל על ידי ${publishedBy}.`,
      `בפורטל: ${publicUrl}`,
      '',
      `"${title}" was published to the portal by ${publishedBy}.`,
      `In the portal: ${publicUrl}`,
    ].join('\n'),
    html: shell(
      `<p><strong>${t}</strong> פורסם בפורטל על ידי ${by}.</p>${button(publicUrl, 'לפריט בפורטל')}`,
      `<p><strong>${t}</strong> was published to the portal by ${by}.</p>${button(publicUrl, 'See it in the portal')}`,
    ),
  };
}

/**
 * A fault, sent to whoever is on `PROBLEM_ALERT_EMAIL` (30.09.2026).
 *
 * In English only, and deliberately: this one is read by whoever maintains the
 * archive, not by a contributor, and it carries a stack trace. Escaped like
 * every other message here, because a fault's text can contain anything a
 * stranger typed.
 */
export function problemMail(
  to: string,
  problem: { code: string; source: string; place: string | null; path: string | null; message: string; detail: string | null },
): Mail {
  const lines = [
    `Code: ${problem.code}`,
    `Where: ${problem.place ?? 'unknown'} (${problem.source})`,
    problem.path ? `Page: ${problem.path}` : null,
    '',
    problem.message,
    problem.detail ? '' : null,
    problem.detail ? problem.detail.slice(0, 1200) : null,
  ].filter((line) => line !== null) as string[];

  return {
    to,
    subject: `Archive problem ${problem.code}: ${problem.message.slice(0, 80)}`,
    text: lines.join('\n'),
    html: shell(
      `<p>תקלה בארכיון. הקוד שאפשר לחפש לפיו ביומן: <strong>${escape(problem.code)}</strong></p>`,
      `<p><strong>${escape(problem.message.slice(0, 300))}</strong></p><pre style="white-space:pre-wrap;font-size:13px;background:#f6f4ef;padding:12px;border-radius:6px">${escape(lines.join('\n'))}</pre>`,
    ),
  };
}

/**
 * Today's Gemini spend reached the cap (0045): the archive has stopped calling
 * the model until tomorrow (Israel date). Sent once a day, to administrators,
 * Hebrew first and English below, like the fault mail.
 */
export function spendCapMail(to: string, spend: { date: string; usd: number; capUsd: number }): Mail {
  const usd = spend.usd.toFixed(2);
  const cap = spend.capUsd.toFixed(2);
  const text = [
    `The archive's estimated Gemini spend for ${spend.date} (Israel date) reached $${usd}, at or over the daily cap of $${cap}.`,
    'Every AI reading and translation has stopped until tomorrow. Uploads still work; their readings wait in the queue.',
    'To change the cap, set AI_DAILY_USD_CAP in the Vercel project and redeploy. See docs/RUNBOOK.md.',
  ].join('\n\n');
  return {
    to,
    subject: `AI spend cap reached: $${usd} of $${cap} (${spend.date})`,
    text,
    html: shell(
      `<p>ההוצאה המשוערת על Gemini ב-${escape(spend.date)} הגיעה ל-<strong dir="ltr">$${escape(usd)}</strong>, והתקרה היומית היא <span dir="ltr">$${escape(cap)}</span>. כל קריאות ה-AI והתרגומים נעצרו עד מחר; ההעלאות ממשיכות לעבוד, והקריאות ממתינות בתור.</p>`,
      `<p>${escape(text).replace(/\n\n/g, '</p><p>')}</p>`,
    ),
  };
}
