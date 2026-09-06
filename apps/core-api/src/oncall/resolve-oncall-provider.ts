// resolve-oncall-provider.ts — per-tenant `OnCallProvider` resolution
// (pluggable-core US4, spec FR-008 and its edge case).
//
// Order of precedence, and the one rule that never bends:
//   1. The tenant's OWN configured provider wins. Today that choice is derived
//      from the tenant's connections (`tenantOnCallProviderId`): a configured
//      connection whose registry adapter carries the `oncall-read` capability —
//      PagerDuty is the only such adapter, so the hook is small, but it is the
//      hook a future org-settings column ("on-call provider: incident.io") plugs
//      into without touching any caller.
//   2. Otherwise the PROCESS-LEVEL default (`ONCALL_PROVIDER`, `pagerduty` |
//      `memory`) answers — the port documents this fall-through as safe because
//      the default provider still fails closed per call when the tenant has no
//      credentials for it.
//   3. A tenant whose configured provider is NOT available here (not registered,
//      or registered without the read operations) gets `OnCallProviderUnavailableError`
//      naming it. The process default is NEVER substituted silently: a tenant
//      that chose incident.io must not be quietly read from PagerDuty.
import { OnCallProviderUnavailableError, type Capability, type OnCallProvider } from '@landfall/integrations';

/** The slice of a stored connection this needs; `StoredIntegration` satisfies it. */
export interface ConnectionLike {
  integrationId: string;
  configured: boolean;
}

/** The slice of the registry this needs; `IntegrationRegistry` satisfies it. */
export interface RegistryLike {
  get(id: string): { capabilities: readonly Capability[] } | undefined;
}

/**
 * The tenant's configured on-call provider id, if it has exactly one. Two
 * different providers both configured is refused rather than guessed (the same
 * posture `resolveConnection` takes between two AWS accounts).
 */
export function tenantOnCallProviderId(connections: readonly ConnectionLike[], registry: RegistryLike): string | undefined {
  const ids = new Set<string>();
  for (const c of connections) {
    if (!c.configured) continue;
    if (registry.get(c.integrationId)?.capabilities.includes('oncall-read')) ids.add(c.integrationId);
  }
  if (ids.size > 1) {
    throw new Error(`organization has more than one on-call provider configured (${[...ids].sort().join(', ')}); choose one`);
  }
  return [...ids][0];
}

export interface ResolveOnCallProviderInput {
  tenantId: string;
  /** The tenant's own choice (see header); `undefined` falls through to the default. */
  tenantProviderId?: string;
  /** The process-level `ONCALL_PROVIDER` selector. */
  processDefault: string;
  /** Every provider this deployment can offer, keyed by provider id. */
  providers: ReadonlyMap<string, OnCallProvider>;
}

export function resolveOnCallProvider(input: ResolveOnCallProviderInput): OnCallProvider {
  if (input.tenantProviderId) {
    const chosen = input.providers.get(input.tenantProviderId);
    if (!chosen) {
      throw new OnCallProviderUnavailableError(
        input.tenantProviderId,
        input.tenantId,
        `available: ${[...input.providers.keys()].sort().join(', ') || 'none'}`,
      );
    }
    return chosen;
  }
  const fallback = input.providers.get(input.processDefault);
  if (!fallback) {
    // A recognized-but-unavailable default is a deployment error, not a tenant one.
    throw new OnCallProviderUnavailableError(input.processDefault, input.tenantId, 'the process-level default is not registered');
  }
  return fallback;
}
