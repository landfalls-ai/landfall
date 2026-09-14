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

import { Card, Chip, Modal, SectionLabel } from '@landfall/warroom-ui';
import type { StatusResult } from '../../daemon/ipc/protocol';
import { readSettings, removeEdge, writeSettings, type AppSettings, type OrgSessionSummary, type UninstallReport } from './daemon';

export interface SettingsProps {
  session: OrgSessionSummary;
  /** `status.config` — which control plane this install talks to and where
   * that came from (specs/20260914-090029-edge-desktop-parity, T018).
   * `undefined` while the daemon is unreachable. */
  config?: StatusResult['config'];
  onSignIn(): Promise<void>;
  onSignOut(): Promise<void>;
  onOpenOrgSwitcher(): void;
  /** Test seam: open the removal sheet at mount. */
  initialRemoveOpen?: boolean;
}

export function Settings({ session, config, onSignIn, onSignOut, onOpenOrgSwitcher, initialRemoveOpen }: SettingsProps): JSX.Element {
  return (
    <div className="edge-settings">
      <AccountSection session={session} onSignIn={onSignIn} onSignOut={onSignOut} onOpenOrgSwitcher={onOpenOrgSwitcher} />
      <MachineSection config={config} initialRemoveOpen={initialRemoveOpen} />
    </div>
  );
}

/** "Connected to app.landfalls.ai" as a host name, never a URL with its
 * scheme — the value is for recognising which Landfall this is, not for
 * pasting anywhere. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The control-plane row of "This machine" (T018). The bundled default is the
 * unremarkable case and gets no chip; anything else was put there by
 * somebody — an MDM, an operator's environment — and says so, because "which
 * Landfall am I signed into" is the first question support asks. */
export function ControlPlaneRow({ config }: { config: StatusResult['config'] | undefined }): JSX.Element {
  if (!config || config.source === 'unset' || !config.webBase) {
    return (
      <div className="edge-settings__row" data-testid="control-plane">
        <span>Control plane</span>
        <Chip tone="warning">Not configured</Chip>
      </div>
    );
  }
  return (
    <div className="edge-settings__row" data-testid="control-plane">
      <span>
        Connected to <strong>{hostOf(config.webBase)}</strong>
      </span>
      {config.source !== 'bundled' ? <Chip tone="neutral">Set by your organization</Chip> : null}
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
function MachineSection({ config, initialRemoveOpen }: { config: StatusResult['config'] | undefined; initialRemoveOpen?: boolean }): JSX.Element {
  const [settings, setSettings] = useState<AppSettings>({ launchAtLogin: false });
  const [pending, setPending] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(initialRemoveOpen ?? false);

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
        <ControlPlaneRow config={config} />
        <label className="edge-settings__toggle-row">
          <input
            type="checkbox"
            checked={settings.launchAtLogin}
            disabled={pending}
            onChange={() => void toggleLaunchAtLogin()}
          />
          <span>Launch Landfall Edge at login</span>
        </label>
        {/* T092 (self-install §4): removal is a sheet with what goes, then
            the report, then the one step Edge cannot do for you. */}
        <div className="edge-settings__remove-row">
          <button type="button" className="edge-settings__danger" onClick={() => setRemoveOpen(true)}>
            Remove Landfall Edge…
          </button>
        </div>
      </Card>
      {removeOpen ? <RemoveSheet onClose={() => setRemoveOpen(false)} /> : null}
    </section>
  );
}

/**
 * The confirmation sheet: a dry run of the bundled uninstaller lists what
 * would go (the same lines `landfall-edge-uninstall` prints), the person
 * confirms, the real run's report replaces the list. Prose is allowed here
 * (`data-explains`): somebody asked what removal does.
 */
export function RemoveSheet({ onClose, initialReport }: { onClose(): void; initialReport?: UninstallReport }): JSX.Element {
  const [plan, setPlan] = useState<UninstallReport | undefined>(initialReport);
  const [report, setReport] = useState<UninstallReport | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (plan) return;
    removeEdge({ dryRun: true })
      .then(setPlan)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'The uninstaller did not answer.'));
  }, [plan]);

  const confirm = async (): Promise<void> => {
    setPending(true);
    setError(undefined);
    try {
      setReport(await removeEdge({ dryRun: false }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The uninstaller did not answer.');
    } finally {
      setPending(false);
    }
  };

  const shown = report ?? plan;
  return (
    <Modal title="Remove Landfall Edge" onClose={onClose} width={560}>
      <div className="edge-remove" data-explains="remove-edge" data-done={report ? 'true' : undefined}>
        <p>
          {report
            ? 'Landfall Edge has reversed its harness changes and removed its own files. Quit the app and move it to the Trash to finish.'
            : 'This reverses every change Landfall Edge made to your harnesses, stops its daemon, and removes its files from your account. Your harnesses and the landfall CLI you installed yourself stay.'}
        </p>
        {shown ? (
          <ul className="edge-remove__lines">
            {shown.outcomes.map((o) => (
              <li key={`${o.displayName}:${o.path ?? ''}`} data-status={o.status}>
                <span className="edge-remove__name">{o.displayName}</span> <Chip tone={o.status === 'failed' ? 'danger' : o.status === 'left-in-place' ? 'warning' : 'neutral'}>{o.status}</Chip>
                {o.detail ? <span className="edge-remove__detail"> {o.detail}</span> : null}
              </li>
            ))}
          </ul>
        ) : error ? null : (
          <p className="edge-remove__loading" role="status">Checking what would be removed…</p>
        )}
        {error ? (
          <p className="edge-attach__error" role="status">
            {error}
          </p>
        ) : null}
        <div className="edge-remove__actions">
          {report ? (
            <button type="button" onClick={onClose}>
              Done
            </button>
          ) : (
            <>
              <button type="button" onClick={onClose} disabled={pending}>
                Keep it
              </button>
              <button type="button" className="edge-settings__danger" disabled={pending || !plan} onClick={() => void confirm()}>
                {pending ? 'Removing…' : 'Remove'}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
