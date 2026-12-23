import type { Metadata } from 'next';
import { RedesignPortal } from '@/components/redesign/portal/redesign-portal';
import { getMessages } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('portal.title'), description: t('portal.description') };
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * The archive's search and browse page, in the museum design for every
 * visitor: faceted sidebar, search with tag suggestions, filter pills and the
 * results grid (src/components/redesign/portal/). The URL is the state.
 */
export default async function PortalPage({ searchParams }: { searchParams: SearchParams }) {
  return <RedesignPortal params={await searchParams} />;
}
