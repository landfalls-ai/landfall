// pagerduty-oncall-provider.ts — the PagerDuty `OnCallProvider` (pluggable-core
// US4, research.md R18). A thin wrapper over the registry's
// `PagerDutyIntegrationAdapter` (its three READ-ONLY operations,
// `pagerduty-adapter.ts`) plus the org-level default escalation policy ids the
// connection's `escalationPolicyIds` field carries. Per-tenant credentials are
// resolved through the injected resolver — `IntegrationsService.configWithSecrets`
// in production — so this class never holds a token and never reads another
// tenant's (FR-015/FR-018).
//
// Paging goes through the comms draft path exactly as before: `page()` returns
// the draft for the approval gate and sends nothing (FR-009). PagerDuty's own
// paging API is deliberately not called — Landfall pages people through the
// chat/DM channel the responder is reachable on, under a human's approval.
import {
  OnCallProviderNotConfiguredError,
  parseCategoryEscalationPolicies,
  type IntegrationConfigValues,
  type OnCallCapableAdapter,
  type OnCallPageDraft,
  type OnCallProvider,
  type OnCallProviderCapabilities,
  type OnCallProviderContext,
  type OnCallQuery,
  type OnCallReadResult,
  type PdEscalationPolicyResult,
  type PdScheduleResult,
  type ScheduleQuery,
  type EscalationPolicyQuery,
} from '@landfall/integrations';

/** The tenant's config-with-secrets for this provider, or undefined when not configured. */
export type OnCallConfigResolver = (tenantId: string) => Promise<IntegrationConfigValues | undefined>;

/** Parse the comma-separated `escalationPolicyIds` connection field. Exported for tests. */
export function parseDefaultEscalationPolicyIds(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return ids.length ? ids : undefined;
}

export class PagerDutyOnCallProvider implements OnCallProvider {
  readonly name: string;

  constructor(
    private readonly adapter: OnCallCapableAdapter,
    private readonly resolveConfig: OnCallConfigResolver,
  ) {
    this.name = adapter.id;
  }

  capabilities(): OnCallProviderCapabilities {
    return { schedules: true, escalationPolicies: true, paging: true };
  }

  /** Fail closed: no config → a named throw, never a call with an empty token. A
   * secrets-backend failure propagates from the resolver untouched (FR-015). */
  private async config(ctx: OnCallProviderContext): Promise<IntegrationConfigValues> {
    const config = await this.resolveConfig(ctx.tenantId);
    if (!config) throw new OnCallProviderNotConfiguredError(this.name, ctx.tenantId);
    return config;
  }

  async readOnCall(q: OnCallQuery, ctx: OnCallProviderContext): Promise<OnCallReadResult> {
    return this.adapter.readOnCall(await this.config(ctx), q, { tenantId: ctx.tenantId, nowMs: ctx.nowMs });
  }

  async readSchedules(q: ScheduleQuery, ctx: OnCallProviderContext): Promise<PdScheduleResult[]> {
    return this.adapter.readSchedules(await this.config(ctx), q, { tenantId: ctx.tenantId, nowMs: ctx.nowMs });
  }

  async readEscalationPolicy(q: EscalationPolicyQuery, ctx: OnCallProviderContext): Promise<PdEscalationPolicyResult[]> {
    return this.adapter.readEscalationPolicy(await this.config(ctx), q, { tenantId: ctx.tenantId, nowMs: ctx.nowMs });
  }

  /**
   * `undefined` when PagerDuty isn't configured OR the org hasn't set a default —
   * both collapse to the same "not reachable" outcome callers already handle
   * (epic #193 P0-3 reachability closure). A secrets-backend failure still throws.
   */
  async defaultEscalationPolicyIds(ctx: OnCallProviderContext): Promise<string[] | undefined> {
    const config = await this.resolveConfig(ctx.tenantId);
    return parseDefaultEscalationPolicyIds(config?.escalationPolicyIds);
  }

  /**
   * Epic #640, senior design review M2 (research.md R0): resolves the tenant's
   * config the same way `defaultEscalationPolicyIds` does above, and parses
   * `categoryEscalationPolicies` via the CANONICAL parser imported from
   * `@landfall/integrations` (`pagerduty-adapter.ts`) rather than redefining
   * it — the same parse `validateReferences` uses at save time, so the two
   * can never drift. `undefined` for "not configured" and "no entry for this
   * category" alike, never a throw for either.
   */
  async categoryEscalationPolicyId(category: string, ctx: OnCallProviderContext): Promise<string | undefined> {
    const config = await this.resolveConfig(ctx.tenantId);
    const map = parseCategoryEscalationPolicies(config?.categoryEscalationPolicies);
    return map[category];
  }

  /** The comms draft path IS the page: the draft goes back unchanged for the gate. */
  async page(draft: OnCallPageDraft, ctx: OnCallProviderContext): Promise<OnCallPageDraft> {
    void ctx;
    return draft;
  }
}
