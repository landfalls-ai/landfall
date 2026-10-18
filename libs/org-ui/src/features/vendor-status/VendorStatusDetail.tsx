// VendorStatusDetail: specs/20261018-ui-overhaul (T058, FR-023). Vendor Status
// Watch used to be a third tab beside Integrations and Marketplace. It is a
// provider in the one catalog now (`vendor-status` is a registered integration
// with a card), and this is its detail pane, rendered by IntegrationsPanel
// instead of the generic form because there is no credential to type: status
// feeds are public. Top to bottom: the head, what needs attention (hidden at
// zero), then the watched vendors with the one not-turned-on banner.
import { warRoomHost, LinkButton } from '@landfall/warroom-ui';
import React from 'react';
import type { Provider } from '../../api';
import { ProviderLogo } from '../integrations/ProviderLogo';
import { NotifiedMatchesInbox } from './NotifiedMatchesInbox';
import { ProviderWatchPanel } from './ProviderWatchPanel';

export function VendorStatusDetail({ slug, provider }: { slug: string; provider: Provider }): React.ReactElement {
  return (
    <aside className="integ-detail" data-testid="vendor-status-detail">
      <div className="integ-detail-head">
        <ProviderLogo id={provider.id} name={provider.name} large />
        <div className="integ-detail-titles">
          <div className="integ-detail-name">{provider.name}</div>
          <div className="integ-detail-sub">Third-party outages</div>
        </div>
        {provider.docsPath && (
          <LinkButton
            href={`${docsBase()}/${provider.docsPath}`}
            target="_blank"
            rel="noopener"
            variant="ghost"
            small
          >
            Setup docs ↗
          </LinkButton>
        )}
      </div>
      <NotifiedMatchesInbox slug={slug} />
      <ProviderWatchPanel slug={slug} />
    </aside>
  );
}

/** The docs site's origin, from the host (P3a). */
function docsBase(): string {
  return (warRoomHost().docsBase ?? 'https://docs.landfalls.ai').replace(/\/+$/, '');
}
