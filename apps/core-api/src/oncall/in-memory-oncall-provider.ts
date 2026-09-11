// in-memory-oncall-provider.ts — the in-memory `OnCallProvider` (pluggable-core
// FR-006): seedable per tenant, usable by tests and the local harness without a
// PagerDuty account, and it refuses to start in production (`assertNotProduction`,
// the same guard every other in-memory port uses). Selected by
// `ONCALL_PROVIDER=memory`.
//
// It keeps the port's honesty rules: an unseeded tenant is "not configured" (a
// named throw, never a fabricated responder), and `page()` RECORDS the draft it
// was handed and returns it — it never sends (FR-009).
import { assertNotProduction } from '@landfall/config';
import {
  OnCallProviderNotConfiguredError,
  type OnCallPageDraft,
  type OnCallProvider,
  type OnCallProviderCapabilities,
  type OnCallProviderContext,
  type OnCallQuery,
  type OnCallReadResponder,
  type OnCallReadResult,
  type PdEscalationLevel,
  type PdEscalationPolicyResult,
  type PdScheduleResult,
  type ScheduleQuery,
  type EscalationPolicyQuery,
} from '@landfall/integrations';

export interface InMemoryOnCallSeed {
  /** Responders `readOnCall` returns, keyed by escalation policy id (any id matches `'*'`). */
  oncall?: Record<string, OnCallReadResponder[]>;
  schedules?: Record<string, Omit<PdScheduleResult, 'scheduleId'>>;
  policies?: Record<string, PdEscalationLevel[]>;
  defaultEscalationPolicyIds?: string[];
  /** Epic #640, senior design review M2 (research.md R0): sibling to
   * `defaultEscalationPolicyIds` above — a category → policy id mapping for
   * this tenant. Absent/no entry both mean "not routed by category". */
  categoryEscalationPolicies?: Record<string, string>;
}

export class InMemoryOnCallProvider implements OnCallProvider {
  readonly name = 'memory';
  private readonly tenants = new Map<string, InMemoryOnCallSeed>();
  /** Every draft `page()` was handed, for assertions. Nothing is ever sent. */
  readonly pages: Array<{ tenantId: string; draft: OnCallPageDraft }> = [];

  constructor(nodeEnv: string | undefined = process.env.NODE_ENV) {
    assertNotProduction('ONCALL_PROVIDER=memory', nodeEnv);
  }

  /** Configure a tenant. Calling it again replaces that tenant's seed. */
  seed(tenantId: string, seed: InMemoryOnCallSeed): this {
    this.tenants.set(tenantId, seed);
    return this;
  }

  capabilities(): OnCallProviderCapabilities {
    return { schedules: true, escalationPolicies: true, paging: true };
  }

  private tenant(ctx: OnCallProviderContext): InMemoryOnCallSeed {
    const seed = this.tenants.get(ctx.tenantId);
    if (!seed) throw new OnCallProviderNotConfiguredError(this.name, ctx.tenantId);
    return seed;
  }

  async readOnCall(q: OnCallQuery, ctx: OnCallProviderContext): Promise<OnCallReadResult> {
    const seed = this.tenant(ctx);
    const byUser = new Map<string, OnCallReadResponder>();
    const ids = q.escalationPolicyIds?.length ? q.escalationPolicyIds : Object.keys(seed.oncall ?? {});
    for (const id of ids) {
      for (const r of seed.oncall?.[id] ?? seed.oncall?.['*'] ?? []) {
        const existing = byUser.get(r.id);
        if (!existing || (r.role === 'primary' && existing.role !== 'primary')) byUser.set(r.id, r);
      }
    }
    const responders = [...byUser.values()];
    return { responders, outcome: responders.length ? 'resolved' : 'no-oncall' };
  }

  async readSchedules(q: ScheduleQuery, ctx: OnCallProviderContext): Promise<PdScheduleResult[]> {
    const seed = this.tenant(ctx);
    return q.scheduleIds.map((scheduleId) => {
      const s = seed.schedules?.[scheduleId];
      return s ? { scheduleId, ...s } : { scheduleId, outcome: 'no-coverage', current: null, next: null };
    });
  }

  async readEscalationPolicy(q: EscalationPolicyQuery, ctx: OnCallProviderContext): Promise<PdEscalationPolicyResult[]> {
    const seed = this.tenant(ctx);
    return q.policyIds.map((policyId) => {
      const levels = (seed.policies?.[policyId] ?? []).filter((l) => l.responders.length > 0);
      // Same renumbering contract as the PagerDuty adapter: 1..N over non-empty levels.
      return { policyId, levels: levels.map((l, i) => ({ ...l, level: i + 1 })) };
    });
  }

  async defaultEscalationPolicyIds(ctx: OnCallProviderContext): Promise<string[] | undefined> {
    const ids = this.tenants.get(ctx.tenantId)?.defaultEscalationPolicyIds;
    return ids && ids.length ? ids : undefined;
  }

  /** Epic #640, senior design review M2 (research.md R0): mirrors
   * `defaultEscalationPolicyIds`'s own "never throw for unseeded" posture —
   * an unseeded tenant and a seeded tenant with no entry for `category` both
   * collapse to `undefined`. */
  async categoryEscalationPolicyId(category: string, ctx: OnCallProviderContext): Promise<string | undefined> {
    return this.tenants.get(ctx.tenantId)?.categoryEscalationPolicies?.[category];
  }

  async page(draft: OnCallPageDraft, ctx: OnCallProviderContext): Promise<OnCallPageDraft> {
    this.tenant(ctx);
    this.pages.push({ tenantId: ctx.tenantId, draft });
    return draft;
  }
}
