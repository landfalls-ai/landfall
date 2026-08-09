// registry.ts — the integration registry + health-check engine (feature 018a).
// Holds the provider adapters, lists them as SAFE descriptors (schema only, never
// secrets), validates a config against the adapter's schema, and runs the health
// check (verify) with error handling → a typed HealthResult for the UI's approve/
// deny. Pure orchestration — the real API call lives inside each adapter's verify.

import { validateConfig } from './validate';
import type {
  Capability,
  HealthResult,
  IntegrationAdapter,
  IntegrationConfigValues,
  IntegrationDescriptor,
  VerifyContext,
} from './types';

export class IntegrationRegistry {
  private readonly adapters = new Map<string, IntegrationAdapter>();

  register(adapter: IntegrationAdapter): this {
    this.adapters.set(adapter.id, adapter);
    return this;
  }
  get(id: string): IntegrationAdapter | undefined {
    return this.adapters.get(id);
  }

  /** Safe listing for the Integrations page — capabilities + schema, NEVER secret values. */
  describe(capability?: Capability): IntegrationDescriptor[] {
    return [...this.adapters.values()]
      .filter((a) => !capability || a.capabilities.includes(capability))
      .map((a) => ({ id: a.id, name: a.name, capabilities: a.capabilities, configSchema: a.configSchema, docsPath: a.docsPath }));
  }

  /**
   * Run a provider's health check with the user's config: validate required fields,
   * then call verify() (the real API call, inside the adapter) with error handling.
   * Returns a typed HealthResult; a thrown/failed verify becomes status 'failed'
   * (never throws) so the UI can render an honest deny with the reason.
   */
  async runHealthCheck(id: string, config: IntegrationConfigValues, ctx: VerifyContext, now?: () => string): Promise<HealthResult> {
    const at = (now ?? (() => new Date().toISOString()))();
    const adapter = this.get(id);
    if (!adapter) return { ok: false, status: 'failed', detail: `unknown integration "${id}"`, checkedAt: at };
    const v = validateConfig(adapter.configSchema, config);
    if (!v.ok) return { ok: false, status: 'failed', detail: `missing required: ${v.missing.join(', ')}`, checkedAt: at };
    try {
      const res = await adapter.verify(config, ctx);
      return { ...res, checkedAt: res.checkedAt ?? at };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message, checkedAt: at };
    }
  }
}
