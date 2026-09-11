// OrgSessionBar.tsx — the panel's minimal sign-in surface for US1
// (specs/20260911-153730-org-signin-dashboard, T024/T025).
//
// ⚠️ ADDITIVE, NEVER A GATE. Unlike `FirstRun.tsx`'s whole-screen takeover,
// this renders as a thin bar alongside everything else — the existing
// join-by-link and harness-attach flows work identically whether or not the
// user is signed in (FR-008). Signing in adds a home surface; it does not
// become a prerequisite for anything that already worked.
//
// ⚠️ MINIMAL BY DESIGN. This is only enough to satisfy User Story 1's own
// acceptance scenarios (know who you're signed in as, stay signed in, sign
// out) — the full account/org cluster with switching lives in the Settings
// screen (User Story 3, not yet built). A second "sign in" affordance
// belongs nowhere else in this file for that reason.
import { useState, type JSX } from 'react';

import { Chip, StatusDot } from '@landfall/warroom-ui';
import type { OrgSessionSummary } from './daemon';

export interface OrgSessionBarProps {
  session: OrgSessionSummary;
  onSignIn(): Promise<void>;
  onSignOut(): Promise<void>;
}

export function OrgSessionBar({ session, onSignIn, onSignOut }: OrgSessionBarProps): JSX.Element {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const handle = async (action: () => Promise<void>): Promise<void> => {
    setPending(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      // The daemon's own message when it has one; a generic one otherwise —
      // matching `AttachModePicker`/`HarnessCard`'s existing error-surfacing
      // convention rather than inventing a new one for this feature.
      setError(e instanceof Error ? e.message : 'That could not be completed.');
    } finally {
      setPending(false);
    }
  };

  if (!session.signedIn) {
    return (
      <div className="edge-org-session">
        <button type="button" disabled={pending} onClick={() => void handle(onSignIn)}>
          {pending ? 'Opening your browser…' : 'Sign in to your organization'}
        </button>
        {error ? (
          <p className="edge-org-session__error" role="status">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="edge-org-session edge-org-session--signed-in">
      <span className="edge-org-session__row">
        <StatusDot tone={session.expiresSoon ? 'warning' : 'success'} />
        <span>
          {session.email ?? 'Signed in'}
          {session.orgName ? ` · ${session.orgName}` : ''}
        </span>
        {/* A user with more than one org has no active org yet
            (`orgSignIn`'s documented policy, research.md's org-resolution
            decision) — the full switcher is Settings' job (US3); this just
            tells the truth about the state rather than hiding it. */}
        {!session.orgSlug ? <Chip tone="warning">Choose your organization in Settings</Chip> : null}
        {session.expiresSoon ? <Chip tone="warning">Reconnecting…</Chip> : null}
      </span>
      <button type="button" disabled={pending} onClick={() => void handle(onSignOut)}>
        Sign out
      </button>
      {error ? (
        <p className="edge-org-session__error" role="status">
          {error}
        </p>
      ) : null}
    </div>
  );
}
