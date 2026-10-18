// ScimSettings — 594-scim-onboarding (#596/#597). Settings → Security panel for
// enabling/disabling/rotating SCIM provisioning and configuring durable
// group→role mappings.
//
// Two precedents, deliberately not one (senior design review R14/S5):
//   • Panel chrome (busy/error/notice, humanizeApiError, base-URL display) and
//     the view-time entitlement upsell mirror IdentityProviderSettings.tsx.
//   • The token-reveal UI mirrors ApiKeys.tsx's "shown once, at creation"
//     dismiss-once modal — NOT IdentityProviderSettings.tsx's client-secret
//     field, which is write-ONLY and has no reveal moment to model at all.
//
// The entitlement check runs on VIEW, not only on a failed submit (R13/S4):
// GET /o/:slug/billing/subscription is session-guarded and readable by any
// member, so the upsell copy shows immediately for a `starter`-plan org
// instead of only after clicking something that then 402s.
import React, { useEffect, useState } from 'react';
import { Button, Modal } from '@landfall/warroom-ui';
import { getOrganization } from '../../api/organizations';
import { getSubscription } from '../../api/billing';
import {
  disableScim,
  enableScim,
  listGroupMappings,
  removeGroupMapping,
  setGroupMapping,
  type ScimGroupRoleMappingView,
} from '../../api/scim';
import { humanizeApiError } from '../org/apiErrors';

/**
 * Shown when the organization's plan does not carry SCIM. 2026-10-06 (operator
 * decision, plan language D4): no paid plan can be bought, so the copy names
 * none; it says SCIM is not on yet and who turns it on. The server's 402 says
 * the same (`ENTITLEMENT_MESSAGES.scim` in core-api's entitlements guard).
 */
export const SCIM_NOT_TURNED_ON =
  'SCIM user provisioning is not turned on for your organization yet. Any existing provisioning keeps working. Write to jhonny@landfalls.ai to turn it on.';

interface Props {
  slug: string;
}

export function ScimSettings({ slug }: Props): React.ReactElement {
  const [loading, setLoading] = useState(true);
  const [entitled, setEntitled] = useState(false);
  const [scimEnabled, setScimEnabled] = useState(false);
  const [scimBaseUrl, setScimBaseUrl] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);

  const [mappings, setMappings] = useState<ScimGroupRoleMappingView[] | null>(null);
  const [newGroupName, setNewGroupName] = useState('');
  const [newRoleKey, setNewRoleKey] = useState('');
  const [savingMapping, setSavingMapping] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [org, subscription] = await Promise.all([
          getOrganization(slug),
          getSubscription(slug),
        ]);
        if (cancelled) return;
        setScimEnabled(Boolean(org.scimEnabled));
        setScimBaseUrl(org.scimBaseUrl ?? null);
        setEntitled(subscription.entitlements.featureFlags.includes('scim'));
      } catch (err) {
        if (!cancelled) setError(humanizeApiError(err, 'Something went wrong.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const loadMappings = React.useCallback(async () => {
    try {
      setMappings(await listGroupMappings(slug));
    } catch (err) {
      setError(humanizeApiError(err, 'Something went wrong.'));
    }
  }, [slug]);

  useEffect(() => {
    if (entitled && scimEnabled) {
      void loadMappings();
    }
  }, [entitled, scimEnabled, loadMappings]);

  async function run(label: string, action: () => Promise<void>): Promise<void> {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await action();
      setNotice(label);
    } catch (err) {
      setError(humanizeApiError(err, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleEnable(): Promise<void> {
    await run(scimEnabled ? 'Token rotated. Update your identity provider now.' : 'SCIM enabled.', async () => {
      const { token } = await enableScim(slug);
      setScimEnabled(true);
      setRevealedToken(token);
    });
  }

  async function handleDisable(): Promise<void> {
    await run('SCIM disabled.', async () => {
      await disableScim(slug);
      setScimEnabled(false);
      setMappings(null);
    });
  }

  async function handleSaveMapping(): Promise<void> {
    const groupName = newGroupName.trim();
    const roleKey = newRoleKey.trim();
    if (!groupName || !roleKey) return;
    setSavingMapping(true);
    setError(null);
    try {
      await setGroupMapping(slug, groupName, roleKey);
      setNewGroupName('');
      setNewRoleKey('');
      await loadMappings();
    } catch (err) {
      setError(humanizeApiError(err, 'Something went wrong.'));
    } finally {
      setSavingMapping(false);
    }
  }

  async function handleRemoveMapping(groupName: string): Promise<void> {
    setError(null);
    try {
      await removeGroupMapping(slug, groupName);
      await loadMappings();
    } catch (err) {
      setError(humanizeApiError(err, 'Something went wrong.'));
    }
  }

  if (loading) {
    return (
      <section className="card">
        <h2>SCIM provisioning</h2>
        <p>Loading…</p>
      </section>
    );
  }

  if (!entitled) {
    return (
      <section className="card" data-testid="scim-entitlement-unavailable">
        <h2>SCIM provisioning</h2>
        <p className="muted small">{SCIM_NOT_TURNED_ON}</p>
      </section>
    );
  }

  return (
    <section className="card">
      <h2>SCIM provisioning</h2>
      <p>
        Point your identity provider&apos;s SCIM connector at Landfall so it provisions and
        deprovisions your team automatically. Directory groups can map to a Landfall role below.
      </p>

      {scimEnabled && scimBaseUrl && (
        <dl>
          <dt>SCIM base URL</dt>
          <dd>
            <code>{scimBaseUrl}</code>
          </dd>
          <dt>Authentication</dt>
          <dd>
            <code>Authorization: Bearer &lt;token&gt;</code>
          </dd>
        </dl>
      )}

      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}

      <div className="button-row">
        <button type="button" className="button" disabled={busy} aria-busy={busy || undefined} onClick={() => void handleEnable()}>
          {scimEnabled ? 'Rotate token' : 'Enable SCIM'}
        </button>
        {scimEnabled && (
          <button
            type="button"
            className="button-secondary danger"
            disabled={busy}
            onClick={() => void handleDisable()}
          >
            Disable
          </button>
        )}
      </div>

      {revealedToken && (
        <Modal title="Your SCIM bearer token" onClose={() => setRevealedToken(null)} width={480}>
          <p>
            Copy this now — <strong>it will not be shown again</strong>. Paste it into your
            identity provider&apos;s SCIM connector as the bearer token. If you rotate later, the
            previous token stops working immediately — update your provider&apos;s stored
            credential before its next sync attempt.
          </p>
          <code style={{ display: 'block', overflowX: 'auto', padding: 8 }}>{revealedToken}</code>
          <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setRevealedToken(null)}>Done</Button>
          </div>
        </Modal>
      )}

      {scimEnabled && (
        <>
          <h3>Group→role mappings</h3>
          <p className="muted small">
            A directory group not listed here falls back to a group named after a Landfall role,
            then the default role — unaffected by anything below.
          </p>

          {mappings === null && <p className="muted small">Loading…</p>}
          {mappings !== null && mappings.length === 0 && (
            <p className="muted small">No mappings configured yet.</p>
          )}
          {mappings !== null && mappings.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Role</th>
                  <th>Last changed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {mappings.map((m) => (
                  <tr key={m.groupName}>
                    <td>{m.groupName}</td>
                    <td>{m.roleKey}</td>
                    <td className="muted small">
                      {new Date(m.updatedAt).toLocaleString()}
                      {m.updatedBy ? ` by ${m.updatedBy}` : ''}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="link danger"
                        onClick={() => void handleRemoveMapping(m.groupName)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
            <input
              type="text"
              placeholder="Group name, e.g. platform-admins"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              disabled={savingMapping}
            />
            <input
              type="text"
              placeholder="Role key, e.g. admin"
              value={newRoleKey}
              onChange={(e) => setNewRoleKey(e.target.value)}
              disabled={savingMapping}
            />
            <Button
              onClick={() => void handleSaveMapping()}
              disabled={!newGroupName.trim() || !newRoleKey.trim()} busy={savingMapping}
            >
              {savingMapping ? 'Saving…' : 'Add mapping'}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
