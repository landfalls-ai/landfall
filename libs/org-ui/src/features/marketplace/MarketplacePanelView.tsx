// MarketplacePanelView — the presentational half of the marketplace tab
// (20260906-204144-data-source-sdk, US5). Takes the listings and the
// handlers as props and reads nothing from the API, so it renders under
// react-dom/server in the unit tests the same way `BuzzConnectionView` does.
//
// Cards are grouped by the kind of signal a source answers for. Admins get
// Install / Uninstall; everyone else sees the same cards read-only, since the
// server enforces the admin routes regardless and a button that always fails
// would only mislead.
import { warRoomHost } from '@landfall/warroom-ui';
import React from 'react';
import { Button, LinkButton, StatusDot } from '@landfall/warroom-ui';
import type { MarketplaceListing } from '../../api';
import { ProviderLogo } from '../integrations/ProviderLogo';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { groupListings, kindLabel } from './marketplaceGroups';
import '../integrations/integrations.css';
import './marketplace.css';

export interface MarketplacePanelViewProps {
  listings: MarketplaceListing[];
  isLoading: boolean;
  error: unknown;
  /** Owner or admin of the organization: may install and uninstall. */
  isAdmin: boolean;
  /** Source id of the write in flight, if any. */
  busyId: string | null;
  /** Per-source inline message (a refused uninstall, a failed write). */
  notices: Record<string, string>;
  onInstall: (sourceId: string) => void;
  onUninstall: (sourceId: string) => void;
}

function connectionsLabel(count: number): string {
  if (count === 0) return 'No connections';
  return count === 1 ? '1 connection' : `${count} connections`;
}

function ListingCard({
  listing,
  isAdmin,
  busy,
  notice,
  onInstall,
  onUninstall,
}: {
  listing: MarketplaceListing;
  isAdmin: boolean;
  busy: boolean;
  notice?: string;
  onInstall: () => void;
  onUninstall: () => void;
}): React.ReactElement {
  const hosted = listing.transport === 'hosted';
  return (
    <div className={`integ-card mkt-card${listing.installed ? '' : ' mkt-card--off'}`} data-source-id={listing.id}>
      <div className="integ-card-top">
        <ProviderLogo id={listing.id} name={listing.name} />
        <div style={{ minWidth: 0 }}>
          <div className="integ-name">{listing.name}</div>
          <div className="mkt-chips">
            {listing.kinds.map((kind) => (
              <span key={kind} className="mkt-chip">
                {kindLabel(kind)}
              </span>
            ))}
          </div>
        </div>
        <span
          className={`mkt-badge${hosted ? ' mkt-badge--hosted' : ''}`}
          title={hosted ? 'You run this source and Landfall connects to it' : 'Ships inside Landfall'}
        >
          {hosted ? 'Hosted by you' : 'Bundled'}
        </span>
      </div>
      <div className="integ-card-bottom">
        <span className={`integ-status${listing.installed ? ' integ-status--on' : ''}`}>
          <StatusDot tone={listing.installed ? 'success' : 'neutral'} />
          {listing.installed ? 'Installed' : 'Not installed'}
        </span>
        <span className="mkt-connections">{connectionsLabel(listing.connectionCount)}</span>
      </div>
      <div className="mkt-actions">
        {listing.docsPath && (
          <LinkButton href={`${docsBase()}/${listing.docsPath}`} target="_blank" rel="noopener" variant="ghost" small>
            Setup guide
          </LinkButton>
        )}
        {isAdmin &&
          (listing.installed ? (
            <Button variant="outline" small onClick={onUninstall} disabled={busy}>
              {busy ? 'Uninstalling' : 'Uninstall'}
            </Button>
          ) : (
            <Button small onClick={onInstall} disabled={busy}>
              {busy ? 'Installing' : 'Install'}
            </Button>
          ))}
      </div>
      {notice && (
        <p className="mkt-notice" role="status">
          {notice}
        </p>
      )}
      {listing.changedAt && (
        <p className="mkt-changed">
          {listing.installed ? 'Installed' : 'Uninstalled'} {new Date(listing.changedAt).toLocaleString()}
          {listing.changedBy ? ` by ${listing.changedBy}` : ''}
        </p>
      )}
    </div>
  );
}

export function MarketplacePanelView({
  listings,
  isLoading,
  error,
  isAdmin,
  busyId,
  notices,
  onInstall,
  onUninstall,
}: MarketplacePanelViewProps): React.ReactElement {
  if (error) {
    return <ApiErrorNotice error={error} fallback="Could not load the marketplace." what="the marketplace" />;
  }
  const installed = listings.filter((l) => l.installed).length;

  return (
    <div className="integ-root integ-root--embedded mkt-root">
      {!isLoading && (
        <p className="integ-counter" style={{ marginBottom: 12 }}>
          <b>{installed} installed</b> · {listings.length} available
        </p>
      )}
      <p className="integ-desc">
        Data sources your investigators can read from. Uninstalling a source hides it from every
        investigation in this organization; a source with connections must have them removed first.
        {isAdmin ? '' : ' Only organization admins can install or uninstall.'}
      </p>
      {isLoading ? (
        <SkeletonLines count={4} />
      ) : listings.length === 0 ? (
        <div className="integ-placeholder">No data sources are available yet.</div>
      ) : (
        groupListings(listings).map((group) => (
          <div key={group.kind} className="integ-group">
            <h2 className="integ-group-label">{group.label}</h2>
            <div className="integ-grid">
              {group.listings.map((listing) => (
                <ListingCard
                  key={`${group.kind}:${listing.id}`}
                  listing={listing}
                  isAdmin={isAdmin}
                  busy={busyId === listing.id}
                  notice={notices[listing.id]}
                  onInstall={() => onInstall(listing.id)}
                  onUninstall={() => onUninstall(listing.id)}
                />
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

/** The docs site's origin, from the host (P3a) — `VITE_DOCS_BASE` on the
 * web; the Edge panel supplies none and the link falls back to the public
 * docs site. */
function docsBase(): string {
  return (warRoomHost().docsBase ?? 'https://docs.landfalls.ai').replace(/\/+$/, '');
}
