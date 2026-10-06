// AwsRoleWizard.tsx — 604-aws-iam-onboarding (T026, Story 4 🎯 MVP): the
// guided, step-by-step flow for connecting AWS via an IAM role — generate the
// external id, copy the trust policy, copy the permission policy (naming log
// groups + the two add-on tiers), create the role in AWS, paste back the ARN.
//
// Follows this directory's existing "ad hoc fixed-step wizard, no generic
// stepper" pattern (DemoWizard.tsx / BuzzConnectionView.tsx's numbered
// sections) rather than a reusable stepper abstraction — research confirmed
// no generic multi-step component exists anywhere in apps/web/src or
// libs/warroom-ui to build on instead (research.md R8).
//
// Two render modes, decided by the caller (AwsProviderDetail.tsx), never by
// this component reading `provider.configured` itself:
//   - "setup": no role-mode connection exists yet — the full flow below.
//   - "connected": a role-mode connection already exists — status plus the
//     Story 5 resource-access diagnostic, NOT the setup steps again.
//
// Mount behavior (research.md R6/S6 — load-bearing, not a style choice): GETs
// the current draft FIRST and starts a fresh one only when that GET resolves
// to "no draft has ever been started" (404) — NEVER unconditionally on mount.
// Two browser tabs (or a stray re-mount) unconditionally POSTing on mount is
// exactly the race that produces a silent, unexplained AssumeRole failure
// later (see the header comment on aws.ts's `AwsRoleSetupStaleError`).
import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionLabel, StatusDot, Toggle } from '@landfall/warroom-ui';
import type { Provider } from '../../api';
import {
  abandonAwsRoleDraft,
  completeAwsRoleSetup,
  getAwsPermissionPolicy,
  getAwsRoleDraft,
  getAwsTrustPolicy,
  isAwsRoleSetupStale,
  startAwsRoleDraft,
  type AwsAddonId,
} from '../../api/aws';
import { CopyField } from './CopyField';
import { AwsResourceAccessStatus } from './AwsResourceAccessStatus';

const ADDON_COPY: Record<AwsAddonId, { label: string; help: string }> = {
  'architecture-map': {
    label: 'Architecture map (recommended)',
    help:
      "Powers the architecture map Landfall already builds daily from your ECS/ELB inventory. Declining this " +
      'does not stop the connection from working, but it silently produces an empty or broken architecture map for ' +
      'this account, with no warning elsewhere that this add-on is why.',
  },
  'optional-capabilities': {
    label: 'Optional capabilities',
    help:
      'Extended detail (ECS service deployment status, CloudTrail change correlation) the investigator agent can ' +
      'use opportunistically during a live incident. Nothing calls these unconditionally today.',
  },
};

function splitLogGroupArns(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function cliSnippet(roleName: string): string {
  return [
    `aws iam create-role --role-name ${roleName} --assume-role-policy-document file://trust-policy.json`,
    `aws iam create-policy --policy-name ${roleName}-policy --policy-document file://permission-policy.json`,
    `aws iam attach-role-policy --role-name ${roleName} --policy-arn <arn from the create-policy output above>`,
  ].join('\n');
}

interface AwsRoleWizardProps {
  slug: string;
  provider: Provider;
  mode: 'setup' | 'connected';
  /** Setup mode only: lets the parent fall back to the keys/role picker when
   * this deployment has no cloud identity to onboard a role against at all
   * (spec Edge Cases). Absent in "connected" mode, where there is no picker
   * to return to. */
  onCancelSetup?: () => void;
}

export function AwsRoleWizard({ slug, provider, mode, onCancelSetup }: AwsRoleWizardProps): React.ReactElement {
  if (mode === 'connected') {
    return <ConnectedStatus slug={slug} provider={provider} />;
  }
  return <SetupWizard slug={slug} provider={provider} onCancelSetup={onCancelSetup} />;
}

function ConnectedStatus({ slug, provider }: { slug: string; provider: Provider }): React.ReactElement {
  const conn = provider.connections?.[0];
  const connectionId = conn?.connectionId ?? 'default';
  const nonSecrets = conn?.nonSecrets ?? provider.nonSecrets ?? {};
  const healthy = (conn?.lastHealthStatus ?? provider.lastHealthStatus) === 'connected';

  return (
    <aside className="integ-detail" data-testid="aws-role-connected">
      <div className="integ-detail-head">
        <div>
          <div className="integ-detail-name">{provider.name}: IAM role</div>
          <div className="integ-detail-sub">Connected via an assumed role, with no long-lived key on file.</div>
        </div>
        <span className={`integ-status${healthy ? ' integ-status--on' : ''}`} style={{ marginLeft: 'auto', fontSize: 11.5 }}>
          <StatusDot tone={healthy ? 'success' : 'neutral'} />
          {healthy ? 'Authenticated' : 'Not yet verified'}
        </span>
      </div>

      <div className="integ-section">
        <SectionLabel>Connection</SectionLabel>
        <div className="integ-form" style={{ marginTop: 8 }}>
          <label>
            <span className="ds-field-label">Role ARN</span>
            <div className="mono" style={{ fontSize: 12.5, wordBreak: 'break-all' }}>
              {nonSecrets.roleArn ?? 'not set'}
            </div>
          </label>
          <label>
            <span className="ds-field-label">Region</span>
            <div className="mono" style={{ fontSize: 12.5 }}>{nonSecrets.region ?? 'not set'}</div>
          </label>
        </div>
      </div>

      <AwsResourceAccessStatus slug={slug} connectionId={connectionId} />

      <div className="integ-note">
        This connection&apos;s own authentication status above is unaffected by the resource-access check. That check is
        an additional, informational signal only (FR-025).
      </div>
    </aside>
  );
}

function SetupWizard({
  slug,
  provider,
  onCancelSetup,
}: {
  slug: string;
  provider: Provider;
  onCancelSetup?: () => void;
}): React.ReactElement {
  const queryClient = useQueryClient();

  // ── Draft (Story 1) — GET first, POST only on a confirmed 404 ───────────
  const draftQuery = useQuery({
    queryKey: ['aws-role-draft', slug],
    queryFn: () => getAwsRoleDraft(slug),
  });
  const startMutation = useMutation({
    mutationFn: () => startAwsRoleDraft(slug),
    onSuccess: (draft) => queryClient.setQueryData(['aws-role-draft', slug], draft),
  });
  const abandonMutation = useMutation({
    mutationFn: () => abandonAwsRoleDraft(slug),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['aws-role-draft', slug] }),
  });

  // Auto-start exactly once GET has confirmed "no draft has ever been
  // started" (data === null) — never speculatively, and never more than once
  // per mount (research.md R6/S6).
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!draftQuery.isSuccess || draftQuery.data !== null) return;
    if (autoStarted.current || startMutation.isPending) return;
    autoStarted.current = true;
    startMutation.mutate();
  }, [draftQuery.isSuccess, draftQuery.data, startMutation]);

  const draft = draftQuery.data ?? undefined;

  // ── Trust policy (Story 2) ───────────────────────────────────────────────
  const trustPolicyQuery = useQuery({
    queryKey: ['aws-trust-policy', slug, draft?.externalId],
    queryFn: () => getAwsTrustPolicy(slug),
    enabled: !!draft,
  });
  const trustPolicy = trustPolicyQuery.data;

  // ── Permission policy (Story 3) — pure function of these inputs; no draft
  // required, so it can be requested independently of the draft's own state. ─
  const [logGroupArnsRaw, setLogGroupArnsRaw] = useState('');
  const [addons, setAddons] = useState<Set<AwsAddonId>>(() => new Set(['architecture-map']));
  const logGroupArns = splitLogGroupArns(logGroupArnsRaw);
  const addonList = Array.from(addons);
  const permissionPolicyQuery = useQuery({
    queryKey: ['aws-permission-policy', slug, logGroupArns.join(','), addonList.sort().join(',')],
    queryFn: () => getAwsPermissionPolicy(slug, { logGroupArns, addons: addonList }),
  });
  const permissionPolicy = permissionPolicyQuery.data;

  const toggleAddon = (id: AwsAddonId): void => {
    setAddons((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // ── Final step: role ARN + (Nth connection only) a label ────────────────
  const [roleArn, setRoleArn] = useState('');
  const [region, setRegion] = useState('');
  const [label, setLabel] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  // Pre-fill the region field from the trust-policy response's suggestedRegion
  // (research.md R8 nit) — only once, and only if the admin has not already
  // typed something themselves.
  const regionPrefilled = useRef(false);
  useEffect(() => {
    if (regionPrefilled.current || region) return;
    if (trustPolicy?.available && trustPolicy.suggestedRegion) {
      regionPrefilled.current = true;
      setRegion(trustPolicy.suggestedRegion);
    }
  }, [trustPolicy, region]);

  const completeMutation = useMutation({
    mutationFn: () => {
      if (!draft) throw new Error('No draft to complete. Reload and try again.');
      return completeAwsRoleSetup(slug, {
        roleArn: roleArn.trim(),
        externalId: draft.externalId,
        region: region.trim(),
        ...(logGroupArns.length ? { logGroupArns } : {}),
        ...(addonList.length ? { addons: addonList } : {}),
        ...(provider.connectionCount && provider.connectionCount > 0 && label.trim() ? { label: label.trim() } : {}),
      });
    },
    onSuccess: () => {
      setSubmitError(null);
      void queryClient.invalidateQueries({ queryKey: ['integrations', slug] });
    },
    onError: (e: Error) => {
      if (isAwsRoleSetupStale(e)) {
        setStale(true);
      } else {
        setSubmitError(e.message);
      }
    },
  });

  const reloadAfterStale = (): void => {
    setStale(false);
    setSubmitError(null);
    void draftQuery.refetch();
  };

  if (draftQuery.isLoading) {
    return (
      <aside className="integ-detail">
        <p className="muted">Loading…</p>
      </aside>
    );
  }

  if (draftQuery.isError) {
    return (
      <aside className="integ-detail">
        <p className="integ-health integ-health--bad">{(draftQuery.error as Error).message}</p>
        <Button variant="outline" onClick={() => void draftQuery.refetch()}>
          Retry
        </Button>
      </aside>
    );
  }

  if (!draft) {
    // The GET confirmed no draft exists yet and the auto-start POST is either
    // in flight or (rarely) failed — never render the rest of the wizard on
    // an absent draft, since every later step needs its externalId.
    return (
      <aside className="integ-detail">
        {startMutation.isError ? (
          <>
            <p className="integ-health integ-health--bad">{(startMutation.error as Error).message}</p>
            <Button variant="outline" onClick={() => startMutation.mutate()} disabled={startMutation.isPending}>
              Retry
            </Button>
          </>
        ) : (
          <p className="muted">Generating your external id…</p>
        )}
      </aside>
    );
  }

  if (trustPolicy && !trustPolicy.available) {
    return (
      <aside className="integ-detail">
        <SectionLabel>IAM role setup unavailable</SectionLabel>
        <p style={{ marginTop: 8 }}>{trustPolicy.reason}</p>
        {onCancelSetup && (
          <Button variant="outline" onClick={onCancelSetup} style={{ marginTop: 12 }}>
            Use static access keys instead
          </Button>
        )}
      </aside>
    );
  }

  const roleName = 'landfall-readonly';

  return (
    <aside className="integ-detail" data-testid="aws-role-wizard">
      <div className="integ-detail-head">
        <div>
          <div className="integ-detail-name">{provider.name}: connect via IAM role</div>
          <div className="integ-detail-sub">No long-lived key ever leaves your account.</div>
        </div>
      </div>

      <div className="integ-section">
        <SectionLabel>1. Your external id</SectionLabel>
        <p style={{ margin: '6px 0' }}>
          Generated for this connection. Never type or invent your own. It goes into the trust policy below.
        </p>
        <CopyField label="External ID" value={draft.externalId} />
        <Button variant="ghost" small onClick={() => void abandonMutation.mutate()} disabled={abandonMutation.isPending}>
          {abandonMutation.isPending ? 'Starting over…' : 'Start over (generate a new external id)'}
        </Button>
      </div>

      {trustPolicy?.available && (
        <div className="integ-section">
          <SectionLabel>2. Trust policy</SectionLabel>
          <p style={{ margin: '6px 0' }}>
            Paste this as your role&apos;s trust relationship. It names Landfall&apos;s real identity in this
            environment (<code className="mono">{trustPolicy.principalArn}</code>) and the external id above.
          </p>
          <CopyField label="Trust policy JSON" value={JSON.stringify(trustPolicy.document, null, 2)} />
        </div>
      )}

      {trustPolicy?.available && (
        <div className="integ-section">
          <SectionLabel>3. Permission policy</SectionLabel>
          <label style={{ display: 'block', marginTop: 8 }}>
            <span className="ds-field-label">Log group names/ARNs (optional, one per line)</span>
            <textarea
              className="ds-input"
              rows={2}
              value={logGroupArnsRaw}
              onChange={(e) => setLogGroupArnsRaw(e.target.value)}
              placeholder="arn:aws:logs:us-east-1:111122223333:log-group:/my-app"
            />
          </label>
          <p className="muted small" style={{ margin: '4px 0 10px' }}>
            Left blank, the logs actions fall back to account-wide. The copy below explains exactly why.
          </p>
          {(Object.keys(ADDON_COPY) as AwsAddonId[]).map((id) => (
            <label key={id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
              <Toggle checked={addons.has(id)} onChange={() => toggleAddon(id)} label={ADDON_COPY[id].label} />
              <span>
                <strong>{ADDON_COPY[id].label}</strong>
                <div style={{ fontSize: 12, color: 'var(--ds-text-secondary, #666)' }}>{ADDON_COPY[id].help}</div>
              </span>
            </label>
          ))}
          {permissionPolicy && (
            <>
              <CopyField label="Permission policy JSON" value={JSON.stringify(permissionPolicy.document, null, 2)} />
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, color: 'var(--ds-text-secondary, #666)' }}>
                {permissionPolicy.notes.map((note, i) => (
                  <li key={i}>{note}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {trustPolicy?.available && (
        <div className="integ-section">
          <SectionLabel>4. Create the role in AWS</SectionLabel>
          <p style={{ margin: '6px 0' }}>
            <strong>Console:</strong> IAM → Roles → Create role → Custom trust policy → paste the trust policy
            above → Next → Create policy (opens a new tab) → JSON tab → paste the permission policy above → name
            and create it → back in the role wizard, attach that policy → name the role → Create role.
          </p>
          <p style={{ margin: '6px 0' }}>
            <strong>Command line</strong> (save the two JSON documents above as{' '}
            <code className="mono">trust-policy.json</code> / <code className="mono">permission-policy.json</code>{' '}
            first, so the policy is a reusable, versioned customer-managed one and not inline):
          </p>
          <pre className="mono" style={{ fontSize: 12, whiteSpace: 'pre-wrap', background: 'var(--wl)', padding: 10, borderRadius: 8 }}>
            {cliSnippet(roleName)}
          </pre>
        </div>
      )}

      {trustPolicy?.available && (
        <div className="integ-section">
          <SectionLabel>5. Paste the resulting role ARN</SectionLabel>
          {stale ? (
            <>
              <p className="integ-health integ-health--bad" style={{ marginTop: 8 }}>
                This draft was regenerated since you loaded this page. Reload and try again.
              </p>
              <Button variant="outline" onClick={reloadAfterStale}>
                Reload
              </Button>
            </>
          ) : (
            <div className="integ-form" style={{ marginTop: 8 }}>
              <label>
                <span className="ds-field-label">Role ARN *</span>
                <input
                  className="ds-input"
                  value={roleArn}
                  onChange={(e) => setRoleArn(e.target.value)}
                  placeholder="arn:aws:iam::111122223333:role/landfall-readonly"
                />
              </label>
              <label>
                <span className="ds-field-label">Region *</span>
                <input className="ds-input" value={region} onChange={(e) => setRegion(e.target.value)} placeholder="us-east-1" />
              </label>
              {!!provider.connectionCount && provider.connectionCount > 0 && (
                <label>
                  <span className="ds-field-label">Connection label</span>
                  <input
                    className="ds-input"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="e.g. production"
                  />
                </label>
              )}
            </div>
          )}
          <div className="integ-actions">
            <Button
              variant="primary"
              onClick={() => void completeMutation.mutate()}
              disabled={completeMutation.isPending || !roleArn.trim() || !region.trim() || stale}
            >
              {completeMutation.isPending ? 'Connecting…' : 'Connect'}
            </Button>
            {completeMutation.isSuccess && <span className="integ-health integ-health--ok">✓ connected</span>}
          </div>
          {submitError && (
            <div className="integ-health integ-health--bad" style={{ marginTop: 8 }}>
              {submitError}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
