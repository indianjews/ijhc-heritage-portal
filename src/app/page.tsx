import type { Metadata } from 'next';
import { RedesignHome } from '@/components/redesign/redesign-home';
import { getMessages } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('home.title'), description: t('home.description') };
}

/**
 * The front door, in the museum design for every visitor: the hero with the
 * archive search, the categories, the newest records and three featured
 * categories (src/components/redesign/redesign-home.tsx).
 */
export default async function Home() {
  return <RedesignHome />;
}
