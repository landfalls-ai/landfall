// MarketplacePanel — the wiring half of the marketplace tab
// (20260906-204144-data-source-sdk, US5): the query and the two admin writes
// from `useMarketplace`, the viewer's role from `useMyRole`, and a per-source
// notice for a refused uninstall (409 `has-connections`) or a failed write.
import React, { useState } from 'react';
import { useMyRole } from '../../hooks/useMyRole';
import { isUninstallRefused } from '../../api';
import { humanizeApiError } from '../org/apiErrors';
import { useMarketplace } from './useMarketplace';
import { MarketplacePanelView } from './MarketplacePanelView';

export function MarketplacePanel({ slug }: { slug: string }): React.ReactElement {
  const { listings, isLoading, error, install, uninstall, busyId } = useMarketplace(slug);
  const role = useMyRole(slug);
  const [notices, setNotices] = useState<Record<string, string>>({});

  const setNotice = (id: string, text: string | null): void =>
    setNotices((prev) => {
      const next = { ...prev };
      if (text === null) delete next[id];
      else next[id] = text;
      return next;
    });

  const run = async (id: string, action: (id: string) => Promise<void>, failed: string): Promise<void> => {
    setNotice(id, null);
    try {
      await action(id);
    } catch (e) {
      // The refusal carries its own sentence with the connection count; any
      // other failure gets the shared humanized message.
      setNotice(id, isUninstallRefused(e) ? e.message : humanizeApiError(e, failed));
    }
  };

  return (
    <MarketplacePanelView
      listings={listings}
      isLoading={isLoading || !role.ready}
      error={error}
      isAdmin={role.isAdmin}
      busyId={busyId}
      notices={notices}
      onInstall={(id) => void run(id, install, 'Could not install this source.')}
      onUninstall={(id) => void run(id, uninstall, 'Could not uninstall this source.')}
    />
  );
}
