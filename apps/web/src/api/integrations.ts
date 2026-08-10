// Integrations framework (feature 018): provider catalog, config wizard,
// health checks. Secrets go to the vault server-side, never echoed back.
import { fetchJson, orgPath } from './client';

export interface ConfigField {
  key: string;
  label: string;
  type: 'text' | 'secret' | 'url' | 'select';
  required?: boolean;
  help?: string;
  options?: string[];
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
