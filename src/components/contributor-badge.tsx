import { BadgeCheck } from 'lucide-react';

/**
 * "From item contributor" (0052): a comment or correction written, while
 * signed in, by the account the item belongs to (the donor it was uploaded
 * for, else its uploader). Deep indigo with white type (14:1), on any ground.
 * Never shown for an anonymous comment on the public page (readContributorFeedback).
 */
export function ContributorBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#1b2a4a] px-2.5 py-0.5 text-sm font-medium text-white" data-contributor-badge>
      <BadgeCheck size={14} aria-hidden />{label}
    </span>
  );
}
