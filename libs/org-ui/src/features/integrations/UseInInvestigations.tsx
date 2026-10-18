// UseInInvestigations: specs/20261018-ui-overhaul (T057, FR-023, research R6).
// The Marketplace tab's Install and Uninstall buttons become one switch in the
// provider's own detail. A marketplace listing id IS an integration provider
// id (`marketplace.service.ts` builds listings with `id: p.id`), so the switch
// sits wherever the provider's detail does and every source appears once.
//
// Turning it on installs. Turning it off asks first and says what it does
// ("Hides it from every investigation in this organization."); when the
// server refuses because a connection still exists (`UninstallRefused`, a 409
// the API module turns into `UninstallRefusedError`) the refusal shows inline
// as a Notice. Only administrators change it; everyone else sees the switch
// disabled with an "Admins only" tooltip, since the server enforces the admin
// routes regardless. `UseInInvestigationsView` is presentational so it renders
// under react-dom/server in the unit tests; `UseInInvestigations` holds the
// small amount of state the two writes need.
import React, { useState } from 'react';
import { Button, Notice, Toggle, Tooltip } from '@landfall/warroom-ui';
import type { MarketplaceListing } from '../../api';
import { isUninstallRefused } from '../../api';
import { humanizeApiError } from '../org/apiErrors';
import { kindLabel } from '../marketplace/marketplaceGroups';

export const SWITCH_LABEL = 'Use in investigations';
export const DISABLE_CONSEQUENCE = 'Hides it from every investigation in this organization.';

/** The sentence for a refused turn-off: names the connection count when it is more than one. */
export function refusalText(connectionCount: number): string {
  return connectionCount > 1
    ? `Remove its ${connectionCount} connections first.`
    : 'Remove its connection first.';
}

/** Said beside the locked switch. Visible: a tooltip is no explanation on touch. */
export const ADMINS_ONLY_NOTE = 'Only administrators can change this.';

/** When the switch last changed, from the listing: "Turned on 18/10/2026, 10:30". No actor: the listing carries an id, never a name. */
export function changedLine(listing: Pick<MarketplaceListing, 'installed' | 'changedAt'>): string {
  if (!listing.changedAt) return '';
  const when = new Date(listing.changedAt);
  if (Number.isNaN(when.getTime())) return '';
  return `${listing.installed ? 'Turned on' : 'Turned off'} ${when.toLocaleString()}`;
}

/** The small text under the switch: what the source answers for, and who runs it. */
export function sourceSummary(listing: Pick<MarketplaceListing, 'kinds' | 'transport'>): string {
  const parts = [...new Set(listing.kinds)].map((k) => kindLabel(k));
  if (listing.transport === 'hosted') parts.push('Hosted by you');
  return parts.join(' · ');
}

export interface UseInInvestigationsViewProps {
  listing: MarketplaceListing;
  isAdmin: boolean;
  /** A write is in flight. */
  busy: boolean;
  /** Showing the "turn off?" question. */
  confirming: boolean;
  /** The server's refusal, already worded. */
  refusal: string | null;
  /** Any other failure, already worded. */
  error: string | null;
  onToggle: (next: boolean) => void;
  onConfirmOff: () => void;
  onCancelOff: () => void;
}

export function UseInInvestigationsView({
  listing,
  isAdmin,
  busy,
  confirming,
  refusal,
  error,
  onToggle,
  onConfirmOff,
  onCancelOff,
}: UseInInvestigationsViewProps): React.ReactElement {
  const summary = sourceSummary(listing);
  const changed = changedLine(listing);
  const toggle = (
    <Toggle
      checked={listing.installed}
      disabled={!isAdmin || busy}
      label={SWITCH_LABEL}
      onChange={onToggle}
    />
  );
  return (
    <section className="integ-use" aria-label={SWITCH_LABEL} data-testid="use-in-investigations">
      <div className="integ-use-row">
        <div className="integ-use-text">
          <span className="integ-use-label">{SWITCH_LABEL}</span>
          {summary && <span className="integ-use-kinds">{summary}</span>}
          {changed && <span className="integ-use-kinds">{changed}</span>}
          {!isAdmin && <span className="integ-use-kinds">{ADMINS_ONLY_NOTE}</span>}
        </div>
        {isAdmin ? (
          toggle
        ) : (
          // A disabled button takes no pointer events, so the tooltip hangs off a wrapper.
          <Tooltip content="Admins only">
            <span className="integ-use-locked" tabIndex={0}>
              {toggle}
            </span>
          </Tooltip>
        )}
      </div>
      {confirming && (
        <div className="integ-use-confirm" role="group" aria-label={`Turn off ${listing.name}`}>
          <p className="integ-use-ask">
            <strong>Turn off {listing.name}?</strong> {DISABLE_CONSEQUENCE}
          </p>
          <div className="integ-use-buttons">
            <Button variant="ghost" small onClick={onCancelOff} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" small onClick={onConfirmOff} disabled={busy}>
              {busy ? 'Turning off' : 'Turn off'}
            </Button>
          </div>
        </div>
      )}
      {refusal && <Notice tone="warning">{refusal}</Notice>}
      {error && <Notice tone="danger">{error}</Notice>}
    </section>
  );
}

export interface UseInInvestigationsProps {
  listing: MarketplaceListing;
  isAdmin: boolean;
  busy: boolean;
  install: (sourceId: string) => Promise<void>;
  uninstall: (sourceId: string) => Promise<void>;
}

export function UseInInvestigations({
  listing,
  isAdmin,
  busy,
  install,
  uninstall,
}: UseInInvestigationsProps): React.ReactElement {
  const [confirming, setConfirming] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: (id: string) => Promise<void>, failed: string): Promise<void> => {
    setRefusal(null);
    setError(null);
    try {
      await action(listing.id);
    } catch (e) {
      if (isUninstallRefused(e)) setRefusal(refusalText(e.connectionCount));
      else setError(humanizeApiError(e, failed));
    }
  };

  return (
    <UseInInvestigationsView
      listing={listing}
      isAdmin={isAdmin}
      busy={busy}
      confirming={confirming}
      refusal={refusal}
      error={error}
      onToggle={(next) => {
        setRefusal(null);
        setError(null);
        if (next) void run(install, 'Could not turn this source on.');
        else setConfirming(true);
      }}
      onConfirmOff={() => {
        setConfirming(false);
        void run(uninstall, 'Could not turn this source off.');
      }}
      onCancelOff={() => setConfirming(false)}
    />
  );
}
