'use client';

import { useState } from 'react';
import type { MyItem } from '@/lib/items/queries';
import type { MyShareLink, MySharing } from '@/lib/sharing/client';
import { MySharedLinks } from './my-shared-links';
import { MySpaceList } from './my-space-list';
import { DraftsList } from '@/components/staging/drafts-list';

/**
 * My Space's interactive part: the item list (with sharing) and "My shared
 * links", holding the links between them so a link made in any of the three
 * ways appears at the top at once, and a revoked one changes in place.
 */
/**
 * `collectionUpload`: the person may use Collection Upload now (staff, or a
 * pending account inside its window) — they get the link to it and their own
 * Advanced Upload drafts (0058), right below their items.
 */
export function MySpace({ items, sharing, collectionUpload = false }: { items: MyItem[]; sharing: MySharing; collectionUpload?: boolean }) {
  const [links, setLinks] = useState<MyShareLink[]>(sharing.links);
  return (
    <>
      <MySpaceList items={items} sharing={sharing} collectionUpload={collectionUpload} onShared={(link) => setLinks((current) => [link, ...current.filter((l) => l.id !== link.id)])} />
      {collectionUpload && <DraftsList scope="mine" />}
      <MySharedLinks links={links} available={sharing.available}
        sharingBlocked={sharing.sharingBlocked}
        // Deactivated: kept, without pictures. Renewed: the server's fresh copy, previews included. Deleted: gone.
        onRevoked={(id, revokedAt) => setLinks((current) => current.map((link) => (link.id === id ? { ...link, revokedAt, previews: [] } : link)))}
        onRenewed={(renewed) => setLinks((current) => current.map((link) => (link.id === renewed.id ? renewed : link)))}
        onDeleted={(id) => setLinks((current) => current.filter((link) => link.id !== id))} />
    </>
  );
}
