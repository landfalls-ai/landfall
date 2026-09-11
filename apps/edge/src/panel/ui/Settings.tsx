// Settings.tsx — the combined account/org + OS settings screen
// (specs/20260911-153730-org-signin-dashboard, T045, User Story 3).
//
// Two clusters, visually separate (FR-009's own requirement, not a layout
// preference): account/org info (from the org session) ABOVE machine-level
// preferences (this installation's own behavior) — matching the Slack/
// Discord/VS Code precedent this session's research looked at. A user who
// is not signed in sees a sign-in invitation in place of the account
// cluster; machine-level settings stay available regardless (FR-009's own
// acceptance scenario 3).
import { useEffect, useState, type JSX } from 'react';

import { Card, SectionLabel } from '@landfall/warroom-ui';
import { readSettings, writeSettings, type AppSettings, type OrgSessionSummary } from './daemon';

export interface SettingsProps {
  session: OrgSessionSummary;
  onSignIn(): Promise<void>;
  onSignOut(): Promise<void>;
  onOpenOrgSwitcher(): void;
}

export function Settings({ session, onSignIn, onSignOut, onOpenOrgSwitcher }: SettingsProps): JSX.Element {
  return (
    <div className="edge-settings">
      <AccountSection session={session} onSignIn={onSignIn} onSignOut={onSignOut} onOpenOrgSwitcher={onOpenOrgSwitcher} />
      <MachineSection />
    </div>
  );
}

function AccountSection({
  session,
  onSignIn,
  onSignOut,
  onOpenOrgSwitcher,
}: SettingsProps): JSX.Element {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const handle = async (action: () => Promise<void>): Promise<void> => {
    setPending(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be completed.');
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="edge-settings__section">
      <SectionLabel>Account</SectionLabel>
      <Card>
        {!session.signedIn ? (
          <>
            <p>You're not signed in to an organization.</p>
            <button type="button" disabled={pending} onClick={() => void handle(onSignIn)}>
              {pending ? 'Opening your browser…' : 'Sign in'}
            </button>
          </>
        ) : (
          <>
            <p>
              Signed in as <strong>{session.email ?? 'you'}</strong>
              {session.orgName ? (
                <>
                  {' '}
                  · <strong>{session.orgName}</strong>
                </>
              ) : (
                ' · no organization chosen yet'
              )}
            </p>
            <div className="edge-settings__actions">
              <button type="button" onClick={onOpenOrgSwitcher}>
                Switch organization
              </button>
              <button type="button" disabled={pending} onClick={() => void handle(onSignOut)}>
                Sign out
              </button>
            </div>
          </>
        )}
        {error ? (
          <p className="edge-org-session__error" role="status">
            {error}
          </p>
        ) : null}
      </Card>
    </section>
  );
}

/** Machine-level preferences — available regardless of sign-in state
 * (FR-009's own acceptance scenario 3). Reads/writes via the separate
 * `landfallEdgeSettings` bridge (`daemon.ts`), never the daemon socket. */
function MachineSection(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings>({ launchAtLogin: false });
  const [pending, setPending] = useState(false);

  useEffect(() => {
    void readSettings().then(setSettings);
  }, []);

  const toggleLaunchAtLogin = async (): Promise<void> => {
    setPending(true);
    try {
      const next = await writeSettings({ launchAtLogin: !settings.launchAtLogin });
      setSettings(next);
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="edge-settings__section">
      <SectionLabel>This machine</SectionLabel>
      <Card>
        <label className="edge-settings__toggle-row">
          <input
            type="checkbox"
            checked={settings.launchAtLogin}
            disabled={pending}
            onChange={() => void toggleLaunchAtLogin()}
          />
          <span>Launch Landfall Edge at login</span>
        </label>
      </Card>
    </section>
  );
}
