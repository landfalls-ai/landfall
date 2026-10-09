// oncall-provider.ts — the OnCallProvider port (pluggable-core US4, research.md
// R18, contracts/phase-2-ports.md).
//
// WHY IT LIVES HERE AND NOT IN libs/oncall: `pagerduty-adapter.ts` records that
// libs/integrations must never import @landfall/oncall (that lib's escalation
// logic consumes these reads), so a port in libs/oncall typed over
// `OnCallQuery`/`ScheduleQuery`/`EscalationPolicyQuery` would be the reverse edge.
// The port sits next to the types it is typed over; core-api binds it
// (`apps/core-api/src/oncall/`), and the domain lib stays vendor-free.
//
// SAFETY (FR-009): `page()` returns a DRAFT shaped like libs/oncall's
// `OutboundDraftInput` — it goes through the comms approval gate like every
// other outbound message. The port never sends, and has no member that could.
import type { IntegrationConfigValues } from './types';
import type {
  EscalationPolicyQuery,
  OnCallQuery,
  OnCallReadResult,
  PdEscalationPolicyResult,
  PdScheduleResult,
  ScheduleQuery,
} from './oncall-types';

/** DI token for the PROCESS-LEVEL default provider (`ONCALL_PROVIDER` env selector).
 * Per-tenant resolution (`resolveOnCallProvider` in core-api) may pick another. */
export const ONCALL_PROVIDER = Symbol.for('landfall.oncall-provider');

/** What a provider can do. The conformance battery skips what is declared false
 * and fails on what is declared true but not delivered (spec edge case). */
export interface OnCallProviderCapabilities {
  schedules: boolean;
  escalationPolicies: boolean;
  paging: boolean;
}

/** Per-call tenant context: every read is on behalf of ONE tenant, whose
 * credentials the provider resolves itself (never another tenant's). */
export interface OnCallProviderContext {
  tenantId: string;
  /** Injected clock (ms) for schedule "now"; tests pass a fixed value. */
  nowMs?: number;
}

/**
 * The page draft a provider hands back — structurally identical to
 * `OutboundDraftInput` in libs/oncall (`kind: 'page'` and the paging-specific
 * payload fields), restated here because this lib cannot import that one.
 */
export interface OnCallPageDraft {
  kind: 'page';
  channel: string;
  body: string;
  responderId: string;
  idempotencyKey: string;
  dashboardUrl: string;
  onboardingSnippet: string;
}

export interface OnCallProvider {
  /** Provider id as registered in the integration registry (e.g. 'pagerduty', 'memory'). */
  readonly name: string;
  capabilities(): OnCallProviderCapabilities;
  /** Current on-call responders. Throws `OnCallProviderNotConfiguredError` when the
   * tenant has no usable credentials — never a fabricated responder. */
  readOnCall(q: OnCallQuery, ctx: OnCallProviderContext): Promise<OnCallReadResult>;
  readSchedules(q: ScheduleQuery, ctx: OnCallProviderContext): Promise<PdScheduleResult[]>;
  readEscalationPolicy(q: EscalationPolicyQuery, ctx: OnCallProviderContext): Promise<PdEscalationPolicyResult[]>;
  /** The tenant's org-level default escalation policy id(s); `undefined` when the
   * provider is not configured for the tenant OR no default is set — both collapse
   * to the same "not reachable" outcome callers already handle. */
  defaultEscalationPolicyIds(ctx: OnCallProviderContext): Promise<string[] | undefined>;
  /**
   * Epic #640 (classification-aware routing), senior design review M2
   * (research.md R0): the escalation policy id, if any, the tenant has mapped
   * a given incident CATEGORY onto — the actual, legal route to this config
   * (`IntegrationsService.configWithSecrets` is private). `undefined` when the
   * provider is not configured for the tenant OR the tenant has no entry for
   * this category — both collapse to the same "nothing to route" outcome,
   * mirroring `defaultEscalationPolicyIds`'s own contract exactly. Never
   * throws for either expected case.
   */
  categoryEscalationPolicyId(category: string, ctx: OnCallProviderContext): Promise<string | undefined>;
  /** Shape a page for this provider. Returns a draft for the comms gate; NEVER sends. */
  page(draft: OnCallPageDraft, ctx: OnCallProviderContext): Promise<OnCallPageDraft>;
}

/** Thrown by a provider read when the tenant has no configured connection for it.
 * Callers record an honest `lookup-failed` naming the provider. */
export class OnCallProviderNotConfiguredError extends Error {
  readonly code = 'ONCALL_PROVIDER_NOT_CONFIGURED' as const;
  constructor(readonly providerId: string, readonly tenantId: string) {
    super(`on-call provider "${providerId}" is not configured for this organization`);
    this.name = 'OnCallProviderNotConfiguredError';
  }
}

/** Thrown by the resolver when a tenant's chosen provider is not available in
 * this deployment. The process default is NEVER substituted silently (spec edge
 * case: "a per-organization override selects a provider the organization has not
 * configured: the request fails with a clear error"). */
export class OnCallProviderUnavailableError extends Error {
  readonly code = 'ONCALL_PROVIDER_UNAVAILABLE' as const;
  constructor(readonly providerId: string, readonly tenantId: string, detail?: string) {
    super(
      `on-call provider "${providerId}" is configured for this organization but is not available in this deployment${detail ? `: ${detail}` : ''}`,
    );
    this.name = 'OnCallProviderUnavailableError';
  }
}

/** The minimal shape an `IntegrationAdapter` must have to back a provider with
 * per-tenant credentials (PagerDuty today). Structural: the registry adapter is
 * checked with `isOnCallCapableAdapter`, never by class. */
export interface OnCallCapableAdapter {
  readonly id: string;
  readOnCall(config: IntegrationConfigValues, q: OnCallQuery, ctx: { tenantId: string; nowMs?: number }): Promise<OnCallReadResult>;
  readSchedules(config: IntegrationConfigValues, q: ScheduleQuery, ctx: { tenantId: string; nowMs?: number }): Promise<PdScheduleResult[]>;
  readEscalationPolicy(
    config: IntegrationConfigValues,
    q: EscalationPolicyQuery,
    ctx: { tenantId: string; nowMs?: number },
  ): Promise<PdEscalationPolicyResult[]>;
}

export function isOnCallCapableAdapter(a: unknown): a is OnCallCapableAdapter {
  const o = a as Partial<OnCallCapableAdapter> | null;
  return Boolean(o && typeof o.readOnCall === 'function' && typeof o.readSchedules === 'function' && typeof o.readEscalationPolicy === 'function');
}
