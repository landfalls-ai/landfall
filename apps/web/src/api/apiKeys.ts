// apiKeys.ts — personal CLI/API keys (feature 102). contracts/api-keys.md.
import { API_BASE, fetchJson, fetchVoid } from './client';

export interface ApiKeySummary {
  id: string;
  name: string;
  /** Last 4 characters only — never enough to reconstruct the key. */
  lastFour: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** Only returned once, at creation — see `key`. Never re-fetchable. */
export interface CreatedApiKey extends ApiKeySummary {
  key: string;
}

export async function listApiKeys(orgSlug: string): Promise<ApiKeySummary[]> {
  const res = await fetchJson<{ keys: ApiKeySummary[] }>(
    `${API_BASE}/me/api-keys?orgSlug=${encodeURIComponent(orgSlug)}`,
  );
  return res.keys;
}

export async function createApiKey(orgSlug: string, name: string): Promise<CreatedApiKey> {
  return fetchJson<CreatedApiKey>(`${API_BASE}/me/api-keys`, {
    method: 'POST',
    body: { orgSlug, name },
  });
}

export async function revokeApiKey(orgSlug: string, id: string): Promise<void> {
  await fetchVoid(
    `${API_BASE}/me/api-keys/${encodeURIComponent(id)}?orgSlug=${encodeURIComponent(orgSlug)}`,
    { method: 'DELETE' },
  );
}
