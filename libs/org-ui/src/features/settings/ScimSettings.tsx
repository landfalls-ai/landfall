// ScimSettings: 594-scim-onboarding (#596/#597). Settings, Sign-in and SSO, SCIM
// provisioning: enable, disable and rotate the token, and configure durable
// group to role mappings. Reworked by specs/20261018-ui-overhaul (T062): a block
// that is closed until SCIM is on, with the intro as an InfoTip, rotate and
// disable in one menu (disable last), and the mappings as a table.
//
// Two precedents, deliberately not one (senior design review R14/S5):
//   - Panel chrome (busy/error/notice, humanizeApiError, base-URL display) and
//     the view-time entitlement upsell mirror IdentityProviderSettings.tsx.
//   - The token-reveal UI mirrors ApiKeys.tsx's "shown once, at creation"
//     dismiss-once modal, NOT IdentityProviderSettings.tsx's client-secret
//     field, which is write-ONLY and has no reveal moment to model at all.
//
// The entitlement check runs on VIEW, not only on a failed submit (R13/S4):
// GET /o/:slug/billing/subscription is session-guarded and readable by any
// member, so the "not turned on" line shows immediately for an organization that
// does not carry SCIM instead of only after clicking something that then 402s.
//
// A failed read says so (review of phase 4, finding 25): when the organization or its plan cannot
// be read, the row's word is "Could not load", the block opens, and the reason shows beside a Retry,
// instead of "Not turned on" over an error hidden in a closed row. The group mappings do the same.
import React, { useEffect, useState } from 'react';
import { Button, DataTable, EmptyState, Field, InfoTip, Menu, Modal, Notice, type DataTableColumn, type MenuItemSpec } from '@landfall/warroom-ui';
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
import { CopyCode } from './CopyCode';
import { Disclosure, useDisclosureState } from './Disclosure';
import { enterRuns } from './formKeys';
import './settings.css';
import { LANDFALL_CONTACT_EMAIL } from '@landfall/contracts';

/**
 * Shown when the organization's plan does not carry SCIM. 2026-10-06 (operator
 * decision, plan language D4): no paid plan can be bought, so the copy names
 * none; it says SCIM is not on yet and who turns it on. The server's 402 says
 * the same (`ENTITLEMENT_MESSAGES.scim` in core-api's entitlements guard).
 */
export const SCIM_NOT_TURNED_ON = `SCIM user provisioning is not turned on for your organization yet. Any existing provisioning keeps working. Write to ${LANDFALL_CONTACT_EMAIL} to turn it on.`;

export interface ScimInitialState {
  entitled: boolean;
  enabled: boolean;
  baseUrl: string | null;
  mappings: ScimGroupRoleMappingView[] | null;
  /** The reason the first read failed, for a string-render test of that state. */
  loadError?: string;
}

interface Props {
  slug: string;
  /** Render with this state and skip the first reads. For string-render tests. */
  initialState?: ScimInitialState;
}

/** The row's right-hand word. A failed read is not "Not turned on": we do not know. */
export function scimMeta(loading: boolean, entitled: boolean, enabled: boolean, loadFailed = false): string {
  if (loading) return '';
  if (loadFailed) return 'Could not load';
  if (!entitled) return 'Not turned on';
  return enabled ? 'On' : 'Off';
}

/**
 * The Actions menu. While a request runs both items are `disabled` (the Menu lists enabled items
 * only, so a second Rotate cannot be started and the "shown once" dialog cannot show a token a later
 * rotation has already replaced), and each handler checks the same flag for a press that lands
 * before the next render.
 */
export function scimMenuItems(busy: boolean, onRotate: () => void, onDisable: () => void): MenuItemSpec[] {
  return [
    { id: 'rotate', label: 'Rotate token', disabled: busy, onSelect: () => (busy ? undefined : onRotate()) },
    { id: 'disable', label: 'Disable SCIM', separatorBefore: true, disabled: busy, onSelect: () => (busy ? undefined : onDisable()) },
  ];
}

export function ScimSettings({ slug, initialState }: Props): React.ReactElement {
  const seeded = initialState !== undefined;
  const [loading, setLoading] = useState(!seeded);
  const [entitled, setEntitled] = useState(initialState?.entitled ?? false);
  const [scimEnabled, setScimEnabled] = useState(initialState?.enabled ?? false);
  const [scimBaseUrl, setScimBaseUrl] = useState<string | null>(initialState?.baseUrl ?? null);

  // Why the organization or its plan could not be read. Null once a read has worked.
  const [loadError, setLoadError] = useState<string | null>(initialState?.loadError ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<{ token: string; rotated: boolean } | null>(null);

  const [mappings, setMappings] = useState<ScimGroupRoleMappingView[] | null>(initialState?.mappings ?? null);
  const [mappingsError, setMappingsError] = useState<string | null>(null);
  const [newGroupName, setNewGroupName] = useState('');
  const [newRoleKey, setNewRoleKey] = useState('');
  const [savingMapping, setSavingMapping] = useState(false);
  // A failed read opens the row: the person must see that it failed, not find it behind a closed row.
  const [open, setOpen] = useDisclosureState(scimEnabled || loadError !== null);

  const loadOrganization = React.useCallback(async (isCancelled: () => boolean = () => false): Promise<void> => {
    setLoading(true);
    try {
      const [org, subscription] = await Promise.all([getOrganization(slug), getSubscription(slug)]);
      if (isCancelled()) return;
      setScimEnabled(Boolean(org.scimEnabled));
      setScimBaseUrl(org.scimBaseUrl ?? null);
      setEntitled(subscription.entitlements.featureFlags.includes('scim'));
      setLoadError(null);
    } catch (err) {
      if (!isCancelled()) setLoadError(humanizeApiError(err, 'Could not load the SCIM settings.'));
    } finally {
      if (!isCancelled()) setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    if (seeded) return undefined;
    let cancelled = false;
    void loadOrganization(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [seeded, loadOrganization]);

  const loadMappings = React.useCallback(async () => {
    try {
      setMappings(await listGroupMappings(slug));
      setMappingsError(null);
    } catch (err) {
      setMappingsError(humanizeApiError(err, 'Could not load the group mappings.'));
    }
  }, [slug]);

  useEffect(() => {
    if (entitled && scimEnabled && !seeded) {
      void loadMappings();
    }
  }, [entitled, scimEnabled, loadMappings, seeded]);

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
    if (busy) return;
    await run(scimEnabled ? 'Token rotated. Update your identity provider now.' : 'SCIM enabled.', async () => {
      const wasEnabled = scimEnabled;
      const { token } = await enableScim(slug);
      setScimEnabled(true);
      setRevealed({ token, rotated: wasEnabled });
    });
  }

  async function handleDisable(): Promise<void> {
    if (busy) return;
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

  const mappingColumns: Array<DataTableColumn<ScimGroupRoleMappingView>> = [
    { id: 'group', header: 'Group', cell: (m) => m.groupName },
    { id: 'role', header: 'Role', cell: (m) => m.roleKey },
    {
      id: 'changed',
      header: 'Last changed',
      priority: 3,
      cell: (m) => `${new Date(m.updatedAt).toLocaleString()}${m.updatedBy ? ` by ${m.updatedBy}` : ''}`,
    },
  ];

  return (
    <Disclosure
      title="SCIM provisioning"
      info={<InfoTip label="About SCIM provisioning">Your identity provider adds and removes people automatically. Directory groups can map to a Landfall role.</InfoTip>}
      meta={scimMeta(loading, entitled, scimEnabled, loadError !== null)}
      open={open}
      onToggle={setOpen}
      testId="scim-panel"
    >
      {loading && <p className="st-note">Loading…</p>}

      {!loading && loadError && (
        <div data-testid="scim-load-failed">
          <Notice tone="danger">
            {loadError}{' '}
            <Button variant="outline" small onClick={() => void loadOrganization()}>
              Retry
            </Button>
          </Notice>
        </div>
      )}

      {!loading && !loadError && !entitled && (
        <div data-testid="scim-entitlement-unavailable">
          <Notice tone="info">{SCIM_NOT_TURNED_ON}</Notice>
        </div>
      )}

      {!loading && !loadError && entitled && (
        <>
          {!scimEnabled && (
            <div className="st-form-actions">
              {/* Outline, not primary: Sign-in and SSO has one primary at a time, the identity provider's next step. */}
              <Button variant="outline" busy={busy} onClick={() => void handleEnable()}>
                Enable SCIM
              </Button>
            </div>
          )}

          {scimEnabled && scimBaseUrl && (
            <>
              <dl className="st-facts">
                <dt>SCIM base URL</dt>
                <dd>
                  <CopyCode value={scimBaseUrl} what="SCIM base URL" />
                </dd>
                <dt>Authentication</dt>
                <dd>
                  <code className="st-inline-code">Authorization: Bearer &lt;token&gt;</code>
                </dd>
              </dl>
              <div className="st-form-actions">
                <Menu
                  label="SCIM actions"
                  triggerLabel="SCIM actions"
                  triggerClassName="ds-btn ds-btn--outline ds-btn--sm"
                  items={scimMenuItems(busy, () => void handleEnable(), () => void handleDisable())}
                >
                  <span>Actions</span>
                  <span aria-hidden="true"> ▾</span>
                </Menu>
              </div>
            </>
          )}

          {error && <Notice tone="danger">{error}</Notice>}
          {notice && !error && (
            <p className="st-note" role="status">
              {notice}
            </p>
          )}

          {scimEnabled && (
            <>
              <div className="st-subhead">
                <h3 className="st-subhead-title">Group to role mappings</h3>
                <InfoTip label="About group mappings">
                  A group not listed here falls back to a group named after a Landfall role, then the default role.
                </InfoTip>
              </div>
              {mappings === null && !mappingsError && <p className="st-note">Loading…</p>}
              {mappingsError && (
                <div data-testid="scim-mappings-failed">
                  <Notice tone="danger">
                    {mappingsError}{' '}
                    <Button variant="outline" small onClick={() => void loadMappings()}>
                      Retry
                    </Button>
                  </Notice>
                </div>
              )}
              {mappings !== null && (
                <DataTable
                  label="Group to role mappings"
                  columns={mappingColumns}
                  rows={mappings}
                  rowKey={(m) => m.groupName}
                  rowActions={(m) => [{ id: 'remove', label: 'Remove mapping', onSelect: () => void handleRemoveMapping(m.groupName) }]}
                  empty={<EmptyState compact title="No mappings yet" />}
                />
              )}
              <form className="st-inline-add" onSubmit={(e) => e.preventDefault()} onKeyDown={enterRuns(() => void handleSaveMapping())}>
                <Field label="Group name">
                  <input type="text" placeholder="platform-admins" value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} disabled={savingMapping} />
                </Field>
                <Field label="Role key">
                  <input type="text" placeholder="admin" value={newRoleKey} onChange={(e) => setNewRoleKey(e.target.value)} disabled={savingMapping} />
                </Field>
                <Button variant="outline" disabled={!newGroupName.trim() || !newRoleKey.trim()} busy={savingMapping} onClick={() => void handleSaveMapping()}>
                  {savingMapping ? 'Saving…' : 'Add mapping'}
                </Button>
              </form>
            </>
          )}
        </>
      )}

      {revealed && (
        <Modal title="Your SCIM bearer token" onClose={() => setRevealed(null)} width={480}>
          <p className="st-confirm-text">
            Copy this now. <strong>It will not be shown again.</strong> Paste it into your provider&apos;s SCIM connector as the bearer token.
          </p>
          <CopyCode value={revealed.token} what="SCIM token" />
          {revealed.rotated && (
            <Notice tone="warning">The old token stopped working. Update your provider before its next sync.</Notice>
          )}
          <div className="st-confirm-actions">
            <Button variant="primary" onClick={() => setRevealed(null)}>
              Done
            </Button>
          </div>
        </Modal>
      )}
    </Disclosure>
  );
}
