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
//
// ⚠️ TWO PRESENTATIONS, ONE COMPONENT (revised 2026-09-13). `onClose` absent
// means MANDATORY: `App.tsx` renders this full-screen, with no way to
// dismiss it, for the one state where org selection genuinely blocks
// everything else — signed in, more than one org, none chosen yet, and no
// incident already open by direct link (that edge case bypasses this
// entirely; see `App.tsx`'s own view-selection comment). `onClose` present
// means the familiar voluntary switcher, opened from `NavRail`/`Settings`.
// Same list, same `orgSwitch` call, same mismatch handling either way —
// nothing about HOW an org gets activated changes with WHY this is on
// screen.
//
// Page mode is a real page (specs/20260914-090029-edge-desktop-parity,
// T019; panel-navigation §5/§7): a title, one list, no dismiss control, and
// the only sentence of explanation lives in a `data-explains` popover behind
// a "why" trigger rather than as prose on the page.
import { useEffect, useState, type JSX } from 'react';

import { Card, Chip, StatusDot } from '@landfall/warroom-ui';
import { readOrgList, orgSwitch, type OrgListItem, type OrgSessionSummary } from './daemon';

export interface OrgSwitcherProps {
  session: OrgSessionSummary;
  /** Omit to render the mandatory, full-screen picker (no dismiss). */
  onClose?: () => void;
  onSwitched(): Promise<void>;
}

export function OrgSwitcher({ session, onClose, onSwitched }: OrgSwitcherProps): JSX.Element {
  const [orgs, setOrgs] = useState<OrgListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [why, setWhy] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLoading(true);
    void readOrgList()
      .then(({ orgs: list, stale }) => {
        setOrgs(list);
        setUnreachable(stale && list.length === 0);
      })
      .finally(() => setLoading(false));
  }, [attempt]);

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
      onClose?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That organization could not be activated.');
    } finally {
      setSwitching(undefined);
    }
  };

  return (
    <div className={onClose ? 'edge-org-switcher' : 'edge-org-switcher edge-org-switcher--page'}>
      <div className="edge-org-switcher__header">
        <span>{onClose ? 'Switch organization' : 'Choose an organization'}</span>
        {onClose ? (
          <button type="button" onClick={onClose}>
            Close
          </button>
        ) : (
          <>
            <button
              type="button"
              className="edge-org-switcher__why"
              aria-label="Why am I choosing an organization?"
              aria-expanded={why}
              onClick={() => setWhy((v) => !v)}
            >
              ?
            </button>
            {why ? (
              <div className="edge-org-switcher__popover" role="dialog" data-explains="org-picker">
                Your account belongs to more than one organization. Landfall Edge never picks one for
                you, because incidents, members and postmortems are all scoped to the organization you
                choose here. You can switch later from the sidebar or Settings.
              </div>
            ) : null}
          </>
        )}
      </div>
      {loading ? (
        <p className="edge-empty">Loading your organizations…</p>
      ) : unreachable ? (
        <div className="edge-org-switcher__retry">
          <Chip tone="warning">Landfall could not be reached</Chip>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : orgs.length === 0 ? (
        <p className="edge-empty" data-content="">
          {onClose ? 'No other organizations found.' : 'No organizations yet — ask an admin to invite you.'}
        </p>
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
