// Integrations framework (feature 018): provider catalog, config wizard,
// health checks. Secrets go to the vault server-side, never echoed back.
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export interface ConfigField {
  key: string;
  label: string;
  /** `boolean` renders as a checkbox and is sent as `'true'`/`'false'`. */
  type: 'text' | 'secret' | 'url' | 'select' | 'boolean';
  required?: boolean;
  help?: string;
  options?: string[];
}

/** One configured connection, as the server returns it (never a secret value).
 * 604-aws-iam-onboarding: mirrors `IntegrationsService`'s own `ConnectionView` —
 * added here because `AwsRoleWizard`'s "connected" status view and
 * `AwsResourceAccessStatus` need a specific connection's own `connectionId`
 * and `nonSecrets` (e.g. `authMode`, `roleArn`, `region`), not just the
 * provider-level summary `Provider` already carried. */
export interface ConnectionView {
  integrationId: string;
  connectionId: string;
  label?: string;
  nonSecrets: Record<string, string>;
  secretKeys: string[];
  configuredAt: string;
  lastHealthCheckAt?: string;
  lastHealthStatus?: 'connected' | 'failed';
}

export interface Provider {
  id: string;
  name: string;
  capabilities: string[];
  configSchema: { fields: ConfigField[] };
  /** Path (no leading slash) into the public docs site — see libs/integrations's
   * IntegrationAdapter.docsPath. Absent when no setup guide exists yet. */
  docsPath?: string;
  configured?: boolean;
  secretKeys?: string[];
  nonSecrets?: Record<string, string>;
  lastHealthStatus?: 'connected' | 'failed' | null;
  healthFreshness?: 'never' | 'fresh' | 'stale';
  /** 604-aws-iam-onboarding: how many configured connections this provider
   * has today — `AwsRoleWizard`'s final step shows a connection-label field
   * only when this is > 0 (a first AWS connection needs no label). Already
   * computed server-side (`IntegrationsService.listProviders()`); just not
   * previously surfaced to any client. */
  connectionCount?: number;
  /** Every configured connection for this provider (feature 046 — a provider
   * may have several). `nonSecrets`/`secretKeys`/`lastHealthStatus` above
   * mirror `connections[0]` for backwards compatibility with callers that
   * only ever knew about one connection per provider. */
  connections?: ConnectionView[];
}

export interface Health {
  ok: boolean;
  status: 'connected' | 'failed';
  detail?: string;
}

export async function listProviders(slug: string): Promise<Provider[]> {
  const r = await fetchJson<{ providers?: Provider[] }>(`${orgPath(slug)}/integrations`);
  return r.providers ?? [];
}

export async function healthCheck(
  slug: string,
  providerId: string,
  config: Record<string, string>,
): Promise<Health> {
  return fetchJson(`${orgPath(slug)}/integrations/${encodeURIComponent(providerId)}/health-check`, {
    method: 'POST',
    body: { config },
  });
}

export async function configureProvider(
  slug: string,
  providerId: string,
  config: Record<string, string>,
): Promise<void> {
  await fetchJson(`${orgPath(slug)}/integrations/${encodeURIComponent(providerId)}/configure`, {
    method: 'POST',
    body: { config },
  });
}

/**
 * Feature 20260818 (T013/T016): the GitHub App install URL, carrying a
 * short-lived signed `state` binding the flow to this tenant — the frontend
 * does a real top-level navigation to it (not a fetch), since it's GitHub's
 * own browser-based install/repo-selection flow, not an API call this app
 * can complete itself.
 */
export async function getGithubInstallUrl(slug: string): Promise<string> {
  const r = await fetchJson<{ url: string }>(`${orgPath(slug)}/integrations/github/install-url`);
  return r.url;
}

/**
 * Feature 20260818 (T014/T034): a merge-preserving partial update to a
 * connection's non-secret config — `repoMappings`, `enabledEventTypes`,
 * `deployCriticalWorkflows`. Never a whole-config overwrite; unlisted fields
 * on the stored connection are left exactly as they are.
 */
export async function patchConnectionConfig(
  slug: string,
  providerId: string,
  connectionId: string,
  partial: Record<string, unknown>,
): Promise<void> {
  await fetchJson(
    `${orgPath(slug)}/integrations/${encodeURIComponent(providerId)}/connections/${encodeURIComponent(connectionId)}/config`,
    { method: 'PATCH', body: partial },
  );
}

export async function removeConnection(
  slug: string,
  providerId: string,
  connectionId: string,
): Promise<void> {
  await fetchJson(
    `${orgPath(slug)}/integrations/${encodeURIComponent(providerId)}/connections/${encodeURIComponent(connectionId)}`,
    { method: 'DELETE' },
  );
}
