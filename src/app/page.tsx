import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowRight, FolderPlus } from 'lucide-react';
import { buttonClass } from '@/components/primitives';
import { Logo } from '@/components/logo';
import { TimePassage } from '@/components/time-passage';
import { COMMUNITY_ORDER } from '@/lib/communities';
import { ItemCard } from '@/components/item-card';
import { countPublishedItems, getCommunityCounts, listPublishedItems, listRecentlyPublished } from '@/lib/items/queries';
import { presentMany } from '@/lib/translate/render';
import { frontDoor, WALL } from '@/lib/items/front-door';
import { getMessages } from '@/lib/i18n';
import { communityKey } from '@/lib/i18n/labels';
import { RedesignHome } from '@/components/redesign/redesign-home';
import { resolveUiPreview } from '@/lib/ui-preview-server';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('home.title'), description: t('home.description') };
}

/**
 * The front door.
 *
 * It follows the Center's own campaign artwork — the saffron 2,000, the blue
 * "Save it Now", the faded crowd behind them — with two changes that the poster
 * did not have to make and a website does.
 *
 * **The type is smaller.** A poster is read across a room and a home page is
 * read at arm's length; at poster proportions the headline would fill a laptop
 * screen and push the two things a visitor came to do below the fold. It is
 * still the largest thing on the page by a wide margin, and it still lands
 * before anything else does.
 *
 * **The crowd is the archive.** The poster's backdrop is a photograph of a
 * congregation. Rather than reproduce a picture of real people whose consent
 * the archive cannot vouch for, the wall behind the headline is the archive's
 * own published records — actual holdings, faded back, and every one of them
 * cleared by a volunteer before it could appear anywhere. It grows as the
 * archive does, which is the argument the page is making. Before there is
 * anything to show it is simply paper, and the headline carries the page alone.
 *
 * Two buttons and no more. Browsing and contributing are the whole of what a
 * visitor can do here; everything else — signing in, reviewing, the vocabulary,
 * approving an account — lives in the bar at the top, one hover away.
 */
/** Two rows of four at the widest; one glance, not a second archive page. */
const RECENT = 8;

export default async function Home() {
  // The admin-only redesign preview (server-resolved: role AND cookie). Everyone
  // else gets the classic front door below, unchanged.
  if ((await resolveUiPreview()).active) return <RedesignHome />;

  const [items, counts, total, { t }, newest] = await Promise.all([
    /*
     * Enough to fill the wall with a hundred images, asked for once.
     *
     * Over-fetched deliberately: not every published record is a photograph —
     * there are recordings, captured pages and PDFs in here — so a hundred
     * records is not a hundred pictures. This asks for a hundred and forty and
     * takes the first hundred that are images.
     *
     * Nothing caches it. The page is server-rendered on every request, so a
     * record published a minute ago is on the wall, and one taken out of public
     * view is off it, without anything having to be told.
     */
    listPublishedItems({ limit: Math.round(WALL * 1.4) }).catch(() => []),
    getCommunityCounts().catch(() => null),
    countPublishedItems().catch(() => 0),
    getMessages(),
    listRecentlyPublished(RECENT).catch(() => []),
  ]);

  // The cards speak the reader's language, as they do on the Explore page.
  const { items: recent } = await presentMany(newest);

  // The wall and the corridor, from one query. See `front-door.ts` for why the
  // corridor is fourteen of the hundred rather than all of them, and why the
  // padding is empty mounts rather than pictures.
  const { wall, corridor, real } = frontDoor(items);

  return (
    <div className="relative isolate overflow-hidden">
      <TimePassage frames={corridor} mark={<Logo variant="mark" size={44} />} />

      {/* The wall. Decorative, so it is hidden from screen readers entirely —
          it is the same records that are listed properly one click away. A
          hundred plates, dense enough that they read as a fabric rather than as
          a grid of thumbnails; the empty ones are paper. */}
      {real > 0 && (
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 select-none">
          <div className="grid h-full w-full grid-cols-6 opacity-[0.13] sm:grid-cols-10 lg:grid-cols-[repeat(14,minmax(0,1fr))]">
            {wall.map((plate) =>
              plate.src ? (
                <div key={plate.key} className="aspect-square overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={plate.src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full bg-paper-2 object-cover grayscale sepia-[0.35]"
                  />
                </div>
              ) : (
                <div key={plate.key} className="wall-empty aspect-square" />
              ),
            )}
          </div>
          {/* Paper washing up over the wall, so the type never sits on an edge. */}
          <div className="absolute inset-0 bg-gradient-to-b from-paper via-paper/75 to-paper" />
        </div>
      )}

      {/*
        No lockup above the headline.

        There was one, and it cost the page its two doors: at fifty-four pixels
        plus its margin it pushed "Explore the archive" and "Add something you
        kept" off the bottom of a laptop screen, so the front page opened on a
        headline and nothing to do. The mark is in the strip at the top of every
        page and it is the link home; repeating it here said the Center's name
        twice above a headline that is already the Center's own campaign.
      */}
      <div className="mx-auto flex max-w-6xl flex-col items-center px-6 pt-14 pb-16 text-center sm:pt-20 sm:pb-20">
        {/*
          The headline, set as the poster sets it: the numeral carrying the
          line and the words stacked tight against its right shoulder. One
          heading element — "2,000 Years of our Heritage. Save it Now." is one
          sentence, and splitting it across two h1s would read as two to
          anything that cannot see the layout.
        */}
        <h1>
          <span
            className="animate-rise flex flex-wrap items-end justify-center gap-x-4 gap-y-1"
            style={{ '--reveal-delay': '90ms' } as React.CSSProperties}
          >
            <span
              className="font-display font-bold leading-[0.82] tracking-[-0.03em] text-[var(--color-brand-saffron)]"
              style={{ fontSize: 'clamp(3.75rem, 13vw, 7.5rem)' }}
            >
              2,000
            </span>
            <span
              className="text-start font-display font-semibold leading-[1.02] tracking-tight text-[var(--color-brand-saffron)]"
              style={{ fontSize: 'clamp(1.35rem, 3.6vw, 2.15rem)' }}
            >
              {t('home.years')}
              <br />
              {t('home.ofOur')}
              <br />
              {t('home.heritage')}
            </span>
          </span>

          <span
            className="animate-rise mt-1 block font-display font-bold leading-[0.9] tracking-[-0.025em] text-[var(--color-brand-blue)] sm:mt-2"
            style={
              {
                fontSize: 'clamp(3rem, 10.5vw, 6rem)',
                '--reveal-delay': '180ms',
              } as React.CSSProperties
            }
          >
            {t('home.saveItNow')}
          </span>
        </h1>

        {/* The two doors. Filled is the one the Center wants taken. */}
        <div
          className="animate-rise mt-9 flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-center"
          style={{ '--reveal-delay': '340ms' } as React.CSSProperties}
        >
          <Link
            href="/portal"
            className="group inline-flex h-14 items-center justify-center gap-2.5 rounded-full bg-[var(--color-brand-blue)] px-8 text-lg font-medium text-paper transition-colors duration-200 hover:bg-[var(--color-brand-blue-deep)]"
          >
            {t('home.explore')}
            <ArrowRight
              size={19}
              aria-hidden
              className="transition-transform duration-200 group-hover:translate-x-1"
            />
          </Link>

          <Link
            href="/upload"
            className={buttonClass('primary', 'h-14 px-8 text-lg')}
          >
            <FolderPlus size={19} aria-hidden />
            {t('nav.contribute')}
          </Link>
        </div>

        <p
          className="animate-rise mx-auto mt-7 max-w-2xl leading-relaxed text-ink-2 sm:text-lg"
          style={{ '--reveal-delay': '260ms' } as React.CSSProperties}
        >
          {t('home.standfirst')}
        </p>



        {total > 0 && counts && (
          <p
            className="animate-rise mt-10 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-muted"
            style={{ '--reveal-delay': '420ms' } as React.CSSProperties}
          >
            <span className="machine">
              {t(total === 1 ? 'home.recordPublished' : 'home.recordsPublished', { count: total })}
            </span>
            {COMMUNITY_ORDER.filter((community) => counts[community] > 0).map((community) => (
              <span key={community} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: `var(--color-${communityToken(community)})` }}
                />
                {t(communityKey(community))} · {counts[community]}
              </span>
            ))}
          </p>
        )}
      </div>

      {/*
        What arrived lately (Michal, 24.09).

        Below the headline and its two doors, never between them: the page
        still opens on what a visitor can do. This is for the visitor who came
        back — the reason to come back is that something is here that was not
        here last time. Hidden while the shelf is empty.
      */}
      {recent.length > 0 && (
        <section aria-labelledby="recent-heading" className="mx-auto max-w-7xl px-6 pb-16">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="recent-heading" className="font-display text-2xl sm:text-[1.75rem]">
              {t('home.recent')}
            </h2>
            <Link href="/portal" className="text-sm text-accent-strong underline-offset-4 hover:underline">
              {t('home.recentAll')}
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 2xl:grid-cols-5 3xl:grid-cols-6 4xl:grid-cols-7">
            {recent.map((item) => (
              <ItemCard key={item.id} item={item} />
            ))}
          </div>
        </section>
      )}

      {/*
        The poster's blue foot used to sit here, at the end of the home page,
        with the footer's own 96px top margin between them — so the band that
        was meant to close the page had a strip of cream under it and then a
        second bar under that. It now lives on the footer itself, flush against
        it, and closes every page rather than one.
      */}
    </div>
  );
}

/** The stream colours are named for the community, not by it. */
function communityToken(community: string): string {
  return (
    {
      bene_israel: 'bene',
      cochin: 'cochin',
      baghdadi: 'baghdadi',
      bnei_menashe: 'menashe',
      general_india: 'general',
    }[community] ?? 'general'
  );
}
