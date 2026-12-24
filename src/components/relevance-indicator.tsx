'use client';

import { useId } from 'react';
import { AlertTriangle, CheckCircle2, Sparkles, XCircle } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import type { Relevance, RelevanceDecision } from '@/lib/ai/relevance';
import { cn } from '@/lib/utils';

/**
 * The AI relevance score (0057) for reviewers — advisory only. Never colour
 * alone: every band has its icon and its words. Measured on their own
 * grounds: green 8.3:1, amber 8.2:1, crimson 8.0:1; the community badge
 * 12.5:1. Shown only on /review and /review/[id] (experts and administrators);
 * the data itself is reviewer-only by RLS.
 */

const BAND: Record<RelevanceDecision, { label: MessageKey; icon: typeof CheckCircle2; className: string }> = {
  ACCEPT: { label: 'review6.band.ACCEPT', icon: CheckCircle2, className: 'border-[#15803d] bg-[#dcfce7] text-[#14532d]' },
  REVIEW: { label: 'review6.band.REVIEW', icon: AlertTriangle, className: 'border-[#b45309] bg-[#fef3c7] text-[#78350f]' },
  REJECT: { label: 'review6.band.REJECT', icon: XCircle, className: 'border-[#be123c] bg-[#ffe4e6] text-[#881337]' },
};
const COMMUNITY: Record<string, MessageKey> = {
  'Bene Israel': 'review6.community.beneIsrael', Cochin: 'review6.community.cochin', Baghdadi: 'review6.community.baghdadi',
  'Bene Menashe': 'review6.community.beneMenashe', General: 'review6.community.general',
};

/** The reason in the reader's language: Hebrew when the interface is Hebrew, English otherwise. */
function useReason() {
  const t = useMessages();
  const hebrew = t('review6.reasonLang') === 'he';
  return (relevance: Relevance) => (hebrew ? relevance.reasonHe ?? relevance.reason : relevance.reason ?? relevance.reasonHe);
}

function Pill({ relevance }: { relevance: Relevance }) {
  const t = useMessages();
  const band = BAND[relevance.decision];
  const Icon = band.icon;
  return (
    <span data-relevance-band={relevance.decision} className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-semibold', band.className)}>
      <Icon size={14} aria-hidden />
      <span className="sr-only">{t('review6.label')}: </span>
      <bdi>{relevance.score}%</bdi> · {t(band.label)}
    </span>
  );
}

function CommunityBadge({ relevance }: { relevance: Relevance }) {
  const t = useMessages();
  const key = COMMUNITY[relevance.community];
  if (!key) return null;
  return (
    <span data-relevance-community className="inline-flex items-center rounded-full border border-[#2f5c93]/50 bg-[#eaf1fa] px-2.5 py-0.5 text-sm font-medium text-[#1b2a4a]">
      {t(key)}
    </span>
  );
}

/** On a /review card: one compact line (pill + community) and the short reason. Nothing at all without a score. */
export function RelevanceStrip({ relevance }: { relevance: Relevance | null }) {
  const reason = useReason();
  if (!relevance) return null;
  const text = reason(relevance);
  return (
    <div data-relevance className="space-y-1">
      <p className="flex flex-wrap items-center gap-1.5"><Pill relevance={relevance} /><CommunityBadge relevance={relevance} /></p>
      {text && <p dir="auto" className="text-sm leading-snug text-muted">{text}</p>}
    </div>
  );
}

/** On /review/[id]: a labelled, advisory card; a quiet note when there is no score yet. */
export function RelevanceAssessment({ relevance }: { relevance: Relevance | null }) {
  const t = useMessages();
  const id = useId();
  const reason = useReason();
  const text = relevance ? reason(relevance) : null;
  return (
    <section aria-labelledby={`${id}-title`} data-relevance-assessment className="rounded-xl border border-rule-strong bg-paper p-4">
      <h3 id={`${id}-title`} className="flex items-center gap-2 font-medium">
        <Sparkles size={16} aria-hidden className="text-accent" />{t('review6.heading')}
      </h3>
      <p className="mt-1 text-sm text-muted">{t('review6.advisory')}</p>
      {relevance ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-sm">
          <dt className="text-muted">{t('review6.score')}</dt>
          <dd><Pill relevance={relevance} /></dd>
          <dt className="text-muted">{t('review6.communityLabel')}</dt>
          <dd>{COMMUNITY[relevance.community] ? <CommunityBadge relevance={relevance} /> : <span className="text-muted">{t('review6.community.none')}</span>}</dd>
          {text && <>
            <dt className="text-muted">{t('review6.reason')}</dt>
            <dd dir="auto" className="text-ink">{text}</dd>
          </>}
        </dl>
      ) : (
        <p className="mt-3 text-sm text-muted">{t('review6.none')}</p>
      )}
    </section>
  );
}
