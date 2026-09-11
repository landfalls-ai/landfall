// OrgSwitcher.tsx — switch the active organization (specs/20260911-153730-
// org-signin-dashboard, T046, FR-006a).
//
// Includes the mismatch-error UX research.md R6 specifically designed for:
// switching to an org that needs a different auth branch runs a FRESH
// browser handoff, and if the user's browser is still signed in to a
// different org there, the daemon surfaces a clear, actionable message
// rather than silently activating the wrong org — this component just
// displays whatever reason the daemon returns, verbatim, since the daemon
// is the one that knows which case occurred.
import { useEffect, useState, type JSX } from 'react';

import { Card, StatusDot } from '@landfall/warroom-ui';
import { readOrgList, orgSwitch, type OrgListItem, type OrgSessionSummary } from './daemon';

export interface OrgSwitcherProps {
  session: OrgSessionSummary;
  onClose(): void;
  onSwitched(): Promise<void>;
}

export function OrgSwitcher({ session, onClose, onSwitched }: OrgSwitcherProps): JSX.Element {
  const [orgs, setOrgs] = useState<OrgListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    void readOrgList()
      .then(setOrgs)
      .finally(() => setLoading(false));
  }, []);

  const handleSwitch = async (slug: string): Promise<void> => {
    setSwitching(slug);
    setError(undefined);
    try {
      const ack = await orgSwitch(slug, `panel-org-switch-${slug}-${Date.now()}`);
      if (!ack || ack.outcome === 'rejected-locally') {
        // FR-006a / research.md R6: the daemon's own reason, verbatim — it
        // is the one that knows whether this was a mismatch, an
        // unreachable control plane, or "no sign-in path available".
        throw new Error(ack?.reason ?? 'That organization could not be activated.');
      }
      await onSwitched();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That organization could not be activated.');
    } finally {
      setSwitching(undefined);
    }
  };

  return (
    <div className="edge-org-switcher">
      <div className="edge-org-switcher__header">
        <span>Switch organization</span>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {loading ? (
        <p className="edge-empty">Loading your organizations…</p>
      ) : orgs.length === 0 ? (
        <p className="edge-empty">No other organizations found.</p>
      ) : (
        orgs.map((org) => (
          <Card key={org.slug}>
            <div className="edge-dashboard__row">
              <StatusDot tone={org.slug === session.orgSlug ? 'success' : 'neutral'} />
              <span className="edge-dashboard__title">{org.name}</span>
              {org.slug === session.orgSlug ? (
                <span className="edge-org-switcher__active">Active</span>
              ) : (
                <button type="button" disabled={switching === org.slug} onClick={() => void handleSwitch(org.slug)}>
                  {switching === org.slug ? 'Switching…' : 'Switch'}
                </button>
              )}
            </div>
          </Card>
        ))
      )}
      {error ? (
        <p className="edge-org-session__error" role="status">
          {error}
        </p>
      ) : null}
    </div>
  );
}
