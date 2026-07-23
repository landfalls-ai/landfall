// config-store.ts — integration config persistence contract (feature 018f). Non-
// secret config + a "configured" status are stored; SECRET VALUES are held in the
// store's secret slot and are NEVER returned in listings (only which secret keys
// are set). In prod, secrets MUST go to the vault (External Secrets) — the durable
// vault-backed store implements this same port; the in-memory store here is for
// dev/tests. Pure — jest-testable.

import type { IntegrationConfigValues } from './types';

/** A stored integration WITHOUT secret values — safe to return to the UI. */
export interface StoredIntegration {
  integrationId: string;
  configured: boolean;
  nonSecrets: IntegrationConfigValues;
  secretKeys: string[]; // which secret fields are set (names only, never values)
  configuredAt: string;
}

/** The full entry incl. secret values — used internally (e.g. to run a health check). */
export interface StoredIntegrationWithSecrets extends StoredIntegration {
  secrets: IntegrationConfigValues;
}

export interface ConfigStore {
  save(tenantId: string, entry: StoredIntegrationWithSecrets): Promise<void>;
  get(tenantId: string, integrationId: string): Promise<StoredIntegrationWithSecrets | undefined>;
  /** Listing NEVER includes secret values. */
  list(tenantId: string): Promise<StoredIntegration[]>;
}

/** Strip secret values from a stored entry (defense-in-depth for anything returned). */
export function redact(entry: StoredIntegrationWithSecrets): StoredIntegration {
  const { secrets: _secrets, ...safe } = entry;
  void _secrets;
  return safe;
}

/** Dev/test in-memory store. Durable + vault-backed store is a prod follow-up (same port). */
export class InMemoryConfigStore implements ConfigStore {
  private readonly byTenant = new Map<string, Map<string, StoredIntegrationWithSecrets>>();

  // eslint-disable-next-line @typescript-eslint/require-await
  async save(tenantId: string, entry: StoredIntegrationWithSecrets): Promise<void> {
    const m = this.byTenant.get(tenantId) ?? new Map();
    m.set(entry.integrationId, entry);
    this.byTenant.set(tenantId, m);
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async get(tenantId: string, integrationId: string): Promise<StoredIntegrationWithSecrets | undefined> {
    return this.byTenant.get(tenantId)?.get(integrationId);
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async list(tenantId: string): Promise<StoredIntegration[]> {
    return [...(this.byTenant.get(tenantId)?.values() ?? [])].map(redact);
  }
}
