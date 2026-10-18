// GitHubConnection.tsx — feature 20260818 (T016/T034/T036): the GitHub
// provider's own detail pane, rendered by IntegrationsPanel.tsx INSTEAD OF
// the generic ProviderDetail form. GitHub can't use that generic
// config-schema form the way every other provider does — there is no key or
// secret to type in. Connecting is a real GitHub-hosted redirect (T013's
// install-url), and repository access is scoped by GitHub's own install UI,
// not a field here (research D2's "Repo selection" note) — this pane only
// ever DISPLAYS what was granted, plus the two things that ARE this app's
// own config: the service→repo mapping and the incident-trigger rule (T034).
//
// specs/20261018-ui-overhaul (T056, FR-004): the grey explanatory paragraphs are
// InfoTips beside their section labels; only a consequence stays visible
// (deploy-critical workflows) plus one read-only line at the foot.
import { orgHost } from '../../host';
import { warRoomHost } from '@landfall/warroom-ui';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AgentMark, Button, InfoTip, LinkButton, SectionLabel, StatusDot, Toggle } from '@landfall/warroom-ui';
import type { Provider } from '../../api';
import { getGithubInstallUrl, listAuditPage, patchConnectionConfig, removeConnection } from '../../api';
import { filterGithubAuditEntries } from './githubAuditFilter';

const CONNECTION_ID = 'default';

// The explanations that used to be grey paragraphs. Each is under 40 words.
export const GITHUB_CONNECT_TIP =
  "Installs Landfall's GitHub App on your organization. You choose which repositories it can see on GitHub's own install screen, so there is nothing to set up first.";
export const GITHUB_MAPPING_TIP =
  'Lets Beacon go straight to the right repository for an alerting service. An unmapped service still works: the agent falls back to repository search.';
export const GITHUB_TRIGGER_TIP = 'Which GitHub events open a Landfall incident directly.';
export const GITHUB_ACTIVITY_TIP =
  "The agent's reads through this connection and any incident it opened, taken from your audit log and filtered to GitHub.";
export const GITHUB_READS_TIP =
  'As soon as GitHub is connected, Beacon can search code and read files, commits, pull requests, diffs and blame for every repository GitHub granted. The App has no write scope.';

interface RepoMapping {
  service: string;
  owner: string;
  repo: string;
  /** Feature 20260818-202035 (US5, T037): present only on an entry the
   * automatic mapping pass wrote. Absent (undefined) means manually entered —
   * always treated as confirmed, exactly as before this feature. */
  provenance?: 'manual' | 'automatic';
  status?: 'confirmed' | 'pending-confirmation';
  confidence?: number;
}

interface DeployCriticalWorkflow {
  owner: string;
  repo: string;
  workflowFile: string;
}

const EVENT_TYPES: Array<{ key: string; label: string; help: string }> = [
  { key: 'code_scanning_alert', label: 'Code scanning alert', help: 'A critical code-scanning finding opens an incident.' },
  { key: 'secret_scanning_alert', label: 'Secret scanning alert', help: 'A detected leaked secret opens an incident (location redacted from the timeline).' },
  { key: 'dependabot_alert', label: 'Dependabot alert', help: 'A critical dependency vulnerability opens an incident.' },
  { key: 'workflow_run_failed', label: 'Deploy-critical workflow failure', help: 'A failed run of a workflow you mark below opens an incident.' },
];

/** Exported (feature 20260818-202035, T038) purely so its own test file can
 * import it directly rather than duplicating the logic. */
export function parseRepoMappings(raw: unknown): RepoMapping[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as RepoMapping).service === 'string')
    .map((r) => ({
      service: String(r.service),
      owner: String(r.owner ?? ''),
      repo: String(r.repo ?? ''),
      ...(r.provenance === 'automatic' ? { provenance: 'automatic' as const } : {}),
      ...(r.status === 'pending-confirmation' || r.status === 'confirmed' ? { status: r.status } : {}),
      ...(typeof r.confidence === 'number' ? { confidence: r.confidence } : {}),
    }));
}

function parseDeployCritical(raw: unknown): DeployCriticalWorkflow[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (r): r is DeployCriticalWorkflow =>
      !!r && typeof r === 'object' && typeof (r as DeployCriticalWorkflow).workflowFile === 'string',
  );
}

export function GitHubConnection({ provider, slug }: { provider: Provider; slug: string }): React.ReactElement {
  const queryClient = useQueryClient();
  const nonSecrets = provider.nonSecrets ?? {};
  const orgLogin = typeof nonSecrets.orgLogin === 'string' ? nonSecrets.orgLogin : null;
  const installationId = typeof nonSecrets.installationId === 'string' ? nonSecrets.installationId : null;
  const connected = provider.configured && !!installationId;

  const [repoMappings, setRepoMappings] = useState<RepoMapping[]>(() => parseRepoMappings(nonSecrets.repoMappings));
  const [deployCritical, setDeployCritical] = useState<DeployCriticalWorkflow[]>(() =>
    parseDeployCritical(nonSecrets.deployCriticalWorkflows),
  );
  const [enabledEventTypes, setEnabledEventTypes] = useState<Set<string>>(
    () => new Set(Array.isArray(nonSecrets.enabledEventTypes) ? (nonSecrets.enabledEventTypes as string[]) : []),
  );
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: () =>
      patchConnectionConfig(slug, 'github', CONNECTION_ID, {
        repoMappings,
        enabledEventTypes: Array.from(enabledEventTypes),
        deployCriticalWorkflows: deployCritical,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['integrations', slug] }),
  });

  const disconnectMutation = useMutation({
    mutationFn: () => removeConnection(slug, 'github', CONNECTION_ID),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['integrations', slug] }),
  });

  // T036: reuses the tenant's existing GET /o/:slug/audit — the SAME trail
  // every SignalsService-routed invocation (and the incident-trigger
  // webhook) already writes to — filtered client-side to this connection's
  // own entries (githubAuditFilter.ts, T038). Not fetched until connected;
  // there is nothing to show before that.
  // The newest 500 entries through the paged route (the unpaged one used to
  // answer the whole log, and its ascending order made the ten shown the OLDEST).
  const auditQuery = useQuery({
    queryKey: ['integrations', slug, 'github', 'audit'],
    queryFn: async () => (await listAuditPage(slug, {}, null, 500)).items,
    enabled: connected,
  });
  const githubAuditEntries = filterGithubAuditEntries(auditQuery.data ?? []).slice(0, 10);

  const connect = async (): Promise<void> => {
    setConnecting(true);
    setConnectError(null);
    try {
      const url = await getGithubInstallUrl(slug);
      orgHost().openExternal(url); // real top-level nav to GitHub's own install flow
    } catch (e) {
      setConnectError((e as Error).message);
      setConnecting(false);
    }
  };

  const toggleEventType = (key: string): void => {
    setEnabledEventTypes((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <aside className="integ-detail">
      <div className="integ-detail-head">
        <span className="integ-logo integ-logo--lg">{provider.name.charAt(0)}</span>
        <div>
          <div className="integ-detail-name">{provider.name}</div>
          <div className="integ-detail-sub">Source control · read-only</div>
        </div>
        <span
          className={`integ-status${connected ? ' integ-status--on' : ''}`}
          style={{ marginLeft: 'auto', fontSize: 11.5 }}
        >
          <StatusDot tone={connected ? 'success' : 'neutral'} />
          {connected ? 'Connected' : 'Not connected'}
        </span>
      </div>

      <div className="integ-section">
        <div className="integ-section-head">
          <SectionLabel>Connect GitHub</SectionLabel>
          {provider.docsPath && (
            <LinkButton href={`${docsBase()}/${provider.docsPath}`} target="_blank" rel="noopener" variant="ghost" small>
              Setup docs ↗
            </LinkButton>
          )}
        </div>

        {!connected ? (
          <>
            <div className="integ-actions" style={{ marginTop: 4 }}>
              <Button variant="primary" onClick={() => void connect()} busy={connecting}>
                {connecting ? 'Redirecting to GitHub…' : 'Connect GitHub'}
              </Button>
              <InfoTip label="About connecting GitHub">{GITHUB_CONNECT_TIP}</InfoTip>
            </div>
            {connectError && (
              <div className="integ-health integ-health--bad" style={{ marginTop: 8 }}>
                {connectError}
              </div>
            )}
          </>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th>Organization</th>
                  <td className="mono">{orgLogin ?? '—'}</td>
                </tr>
                <tr>
                  <th>Installation</th>
                  <td className="mono">{installationId}</td>
                </tr>
                <tr>
                  <th>Repository access</th>
                  <td>
                    Set on GitHub. Manage it from your organization's App settings.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {connected && (
        <>
          <div className="integ-section">
            <div className="integ-label-row">
              <SectionLabel>Service → repository mapping</SectionLabel>
              <InfoTip label="About repository mapping">{GITHUB_MAPPING_TIP}</InfoTip>
            </div>
            <div className="integ-rows">
              {repoMappings.map((m, i) => {
                // Feature 20260818-202035 (US5, T037, FR-015/SC-008): an
                // unconfirmed automatic mapping MUST never look like a
                // human-confirmed one — a distinct badge + inline Confirm
                // action, never silently indistinguishable.
                const pending = m.provenance === 'automatic' && m.status === 'pending-confirmation';
                const confirmedAuto = m.provenance === 'automatic' && m.status !== 'pending-confirmation';
                return (
                  <div key={i} className="integ-row">
                    <label className="integ-cell">
                      <span className="integ-cell-label">Service name</span>
                      <input
                        className="ds-input"
                        value={m.service}
                        onChange={(e) =>
                          setRepoMappings((rows) => rows.map((r, j) => (j === i ? { ...r, service: e.target.value } : r)))
                        }
                      />
                    </label>
                    <label className="integ-cell">
                      <span className="integ-cell-label">Owner</span>
                      <input
                        className="ds-input"
                        value={m.owner}
                        onChange={(e) =>
                          setRepoMappings((rows) => rows.map((r, j) => (j === i ? { ...r, owner: e.target.value } : r)))
                        }
                      />
                    </label>
                    <div className="integ-cell">
                      <label className="integ-cell">
                        <span className="integ-cell-label">Repository</span>
                        <input
                          className="ds-input"
                          value={m.repo}
                          onChange={(e) =>
                            setRepoMappings((rows) => rows.map((r, j) => (j === i ? { ...r, repo: e.target.value } : r)))
                          }
                        />
                      </label>
                      {confirmedAuto && (
                        <div style={{ fontSize: 11, color: 'var(--ds-text-secondary, #666)', marginTop: 2 }}>
                          auto-mapped{typeof m.confidence === 'number' ? ` · ${Math.round(m.confidence * 100)}% match` : ''}
                        </div>
                      )}
                      {pending && (
                        <div style={{ fontSize: 11, color: 'var(--ds-warning, #b45309)', marginTop: 2 }}>
                          ⚑ needs confirmation{typeof m.confidence === 'number' ? ` · ${Math.round(m.confidence * 100)}% match` : ''}
                        </div>
                      )}
                    </div>
                    <div className="integ-row-actions">
                      {pending && (
                        <Button
                          variant="outline"
                          small
                          onClick={() =>
                            setRepoMappings((rows) => rows.map((r, j) => (j === i ? { ...r, status: 'confirmed' } : r)))
                          }
                        >
                          Confirm
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        small
                        aria-label={`Remove the mapping for ${m.service || 'this service'}`}
                        onClick={() => setRepoMappings((rows) => rows.filter((_, j) => j !== i))}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
            <Button
              variant="outline"
              small
              onClick={() => setRepoMappings((rows) => [...rows, { service: '', owner: orgLogin ?? '', repo: '' }])}
            >
              + Add mapping
            </Button>
          </div>

          <div className="integ-section">
            <div className="integ-label-row">
              <SectionLabel>Incident triggering</SectionLabel>
              <InfoTip label="About incident triggering" learnMore={`${docsBase()}/triggering/github`}>
                {GITHUB_TRIGGER_TIP}
              </InfoTip>
            </div>
            {EVENT_TYPES.map((et) => (
              <label key={et.key} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <Toggle
                  checked={enabledEventTypes.has(et.key)}
                  onChange={() => toggleEventType(et.key)}
                />
                <span>
                  <strong>{et.label}</strong>
                  <div style={{ fontSize: 12, color: 'var(--ds-text-secondary, #666)' }}>{et.help}</div>
                </span>
              </label>
            ))}

            {enabledEventTypes.has('workflow_run_failed') && (
              <div style={{ marginTop: 8 }}>
                <SectionLabel>Deploy-critical workflows</SectionLabel>
                <p className="integ-hint">Only a failed run of a listed workflow opens an incident.</p>
                <div className="integ-rows">
                  {deployCritical.map((w, i) => (
                    <div key={i} className="integ-row">
                      <label className="integ-cell">
                        <span className="integ-cell-label">Owner</span>
                        <input
                          className="ds-input"
                          value={w.owner}
                          onChange={(e) =>
                            setDeployCritical((rows) => rows.map((r, j) => (j === i ? { ...r, owner: e.target.value } : r)))
                          }
                        />
                      </label>
                      <label className="integ-cell">
                        <span className="integ-cell-label">Repository</span>
                        <input
                          className="ds-input"
                          value={w.repo}
                          onChange={(e) =>
                            setDeployCritical((rows) => rows.map((r, j) => (j === i ? { ...r, repo: e.target.value } : r)))
                          }
                        />
                      </label>
                      <label className="integ-cell">
                        <span className="integ-cell-label">Workflow file</span>
                        <input
                          className="ds-input"
                          placeholder=".github/workflows/deploy.yml"
                          value={w.workflowFile}
                          onChange={(e) =>
                            setDeployCritical((rows) =>
                              rows.map((r, j) => (j === i ? { ...r, workflowFile: e.target.value } : r)),
                            )
                          }
                        />
                      </label>
                      <div className="integ-row-actions">
                        <Button
                          variant="ghost"
                          small
                          aria-label={`Remove the workflow ${w.workflowFile || 'row'}`}
                          onClick={() => setDeployCritical((rows) => rows.filter((_, j) => j !== i))}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <Button
                  variant="outline"
                  small
                  onClick={() => setDeployCritical((rows) => [...rows, { owner: orgLogin ?? '', repo: '', workflowFile: '' }])}
                >
                  + Add workflow
                </Button>
              </div>
            )}
          </div>

          <div className="integ-section">
            <div className="integ-label-row">
              <SectionLabel>Recent activity</SectionLabel>
              <InfoTip label="About recent activity">{GITHUB_ACTIVITY_TIP}</InfoTip>
            </div>
            {auditQuery.isLoading ? (
              <div style={{ fontSize: 13, color: 'var(--ds-text-secondary, #666)' }}>Loading…</div>
            ) : githubAuditEntries.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--ds-text-secondary, #666)' }}>
                No GitHub activity recorded yet.
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Action</th>
                      <th>Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {githubAuditEntries.map((e, i) => (
                      <tr key={e.id ?? i}>
                        <td className="mono">{e.occurredAt ? new Date(e.occurredAt).toLocaleString() : '—'}</td>
                        <td className="mono">{e.targetId ?? e.action ?? '—'}</td>
                        <td>{e.outcome === 'denied' ? '✗ denied' : '✓ allowed'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="integ-actions integ-actions--footer">
            <Button variant="primary" onClick={() => void saveMutation.mutateAsync()} busy={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving…' : 'Save mapping & triggers'}
            </Button>
            <Button
              variant="outline"
              onClick={() => void disconnectMutation.mutateAsync()}
              busy={disconnectMutation.isPending}
            >
              {disconnectMutation.isPending ? 'Disconnecting…' : 'Disconnect'}
            </Button>
            {saveMutation.isSuccess && <span className="integ-health integ-health--ok">✓ saved</span>}
            {saveMutation.isError && (
              <span className="integ-health integ-health--bad">{(saveMutation.error as Error).message}</span>
            )}
          </div>
        </>
      )}

      <div className="integ-note">
        <AgentMark /> Read-only. Nothing here can push, merge or comment.
        <InfoTip label="About what Beacon can read" side="top">
          {GITHUB_READS_TIP}
        </InfoTip>
      </div>
    </aside>
  );
}

/** The docs site's origin, from the host (P3a) — `VITE_DOCS_BASE` on the
 * web; the Edge panel supplies none and the link falls back to the public
 * docs site. */
function docsBase(): string {
  return (warRoomHost().docsBase ?? 'https://docs.landfalls.ai').replace(/\/+$/, '');
}
