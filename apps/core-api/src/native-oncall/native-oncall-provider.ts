// native-oncall-provider.ts — Landfall's own `OnCallProvider`
// (specs/20261017-130858-native-oncall, research.md R4, review #6, #11, #14).
//
// It reads the four native tables and answers through the pure engine in
// `@landfall/oncall`, so every surface built on the port (paging, the
// escalation sweep, handoff warnings and records, the handoff brief) works
// against native schedules unchanged.
//
//   * configured = the org chose Landfall as its on-call source AND has a
//     default policy. Otherwise reads throw `OnCallProviderNotConfiguredError`
//     (an honest lookup-failed / not-configured), and `defaultEscalationPolicyIds`
//     answers undefined, as the port asks.
//   * readSchedules answers per-shift (unmerged) current/next within 14 days, so
//     `endsAt` is a real boundary and repeated reads give the same answer.
//   * readEscalationPolicy expands repeat into stable levels with each step's own
//     wait; a step with nobody on call is kept as a skipped level.
//   * Responder ids are Landfall user ids; name and email come from `users`.
//   * page() returns the draft unchanged; nothing here can send.
//
// Built by `IntegrationsService` over its own PrismaService (it depends on
// persistence only), so the module graph gains no edge.
import {
  OnCallProviderNotConfiguredError,
  type EscalationPolicyQuery,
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
} from '@landfall/integrations';
import { expandPolicy, portCurrentNext, whoIsOnCall, type NativePolicyTarget } from '@landfall/oncall';
import type { PrismaService } from '@landfall/persistence';
import {
  activeMembers,
  loadPolicies,
  loadSchedules,
  nativeOrgSettings,
  type ActiveMember,
  type LoadedPolicy,
  type LoadedSchedule,
} from './native-oncall-data';

export const NATIVE_ONCALL_PROVIDER_ID = 'native';

/** How far back an override can still cover now (the longest is 31 days). */
const OVERRIDE_LOOKBACK_MS = 32 * 86_400_000;
/** The port's lookahead for "next" (review #6), plus the engine's own margin. */
const HORIZON_DAYS = 14;
const LOOKAHEAD_MS = (HORIZON_DAYS + 33) * 86_400_000;

export class NativeOnCallProvider implements OnCallProvider {
  readonly name = NATIVE_ONCALL_PROVIDER_ID;

  constructor(private readonly prisma: PrismaService) {}

  capabilities(): OnCallProviderCapabilities {
    return { schedules: true, escalationPolicies: true, paging: true };
  }

  private nowMs(ctx: OnCallProviderContext): number {
    return ctx.nowMs ?? Date.now();
  }

  /** The default policy id of a configured tenant; throws when not configured. */
  private async requireConfigured(ctx: OnCallProviderContext): Promise<string> {
    const settings = await nativeOrgSettings(this.prisma, ctx.tenantId);
    if (settings.source !== 'landfall' || !settings.defaultPolicyId) {
      throw new OnCallProviderNotConfiguredError(this.name, ctx.tenantId);
    }
    return settings.defaultPolicyId;
  }

  async readOnCall(q: OnCallQuery, ctx: OnCallProviderContext): Promise<OnCallReadResult> {
    const defaultPolicyId = await this.requireConfigured(ctx);
    const policyIds = q.escalationPolicyIds?.length ? q.escalationPolicyIds : [defaultPolicyId];
    const results = await this.expand(policyIds, ctx);
    const byUser = new Map<string, OnCallReadResponder>();
    for (const r of results) {
      const first = r.levels.find((l) => l.level === 1);
      for (const responder of first?.responders ?? []) {
        if (!byUser.has(responder.id)) byUser.set(responder.id, { ...responder, role: 'primary' });
      }
    }
    const responders = [...byUser.values()];
    return { responders, outcome: responders.length ? 'resolved' : 'no-oncall' };
  }

  async readSchedules(q: ScheduleQuery, ctx: OnCallProviderContext): Promise<PdScheduleResult[]> {
    await this.requireConfigured(ctx);
    const now = this.nowMs(ctx);
    const [schedules, members] = await Promise.all([this.schedules(q.scheduleIds, ctx), activeMembers(this.prisma, ctx.tenantId)]);
    const isActive = (userId: string) => members.has(userId);
    return q.scheduleIds.map((scheduleId) => {
      const s = schedules.get(scheduleId);
      if (!s) return { scheduleId, outcome: 'no-coverage', current: null, next: null };
      const { current, next } = portCurrentNext(s.engine, new Date(now).toISOString(), HORIZON_DAYS, { isActive });
      const shift = (x: typeof current) =>
        x ? { responders: [readResponder(x.userId, members, 'primary', '')], startsAt: x.startsAt, endsAt: x.endsAt } : null;
      return { scheduleId, outcome: current ? 'resolved' : 'no-coverage', current: shift(current), next: shift(next) };
    });
  }

  async readEscalationPolicy(q: EscalationPolicyQuery, ctx: OnCallProviderContext): Promise<PdEscalationPolicyResult[]> {
    await this.requireConfigured(ctx);
    return this.expand(q.policyIds, ctx);
  }

  async defaultEscalationPolicyIds(ctx: OnCallProviderContext): Promise<string[] | undefined> {
    const settings = await nativeOrgSettings(this.prisma, ctx.tenantId);
    if (settings.source !== 'landfall' || !settings.defaultPolicyId) return undefined;
    return [settings.defaultPolicyId];
  }

  /** Category routing stays PagerDuty-only in this slice (research.md R4). */
  async categoryEscalationPolicyId(_category: string, _ctx: OnCallProviderContext): Promise<string | undefined> {
    return undefined;
  }

  async page(draft: OnCallPageDraft, _ctx: OnCallProviderContext): Promise<OnCallPageDraft> {
    return draft;
  }

  private async schedules(ids: string[], ctx: OnCallProviderContext): Promise<Map<string, LoadedSchedule>> {
    const now = this.nowMs(ctx);
    return loadSchedules(this.prisma, ctx.tenantId, ids, new Date(now - OVERRIDE_LOOKBACK_MS), new Date(now + LOOKAHEAD_MS));
  }

  /** Expand each policy at now. Budget per call (review #12): one policy read,
   * one read of the schedules it targets with their layers and overrides, and
   * one membership read. */
  private async expand(policyIds: string[], ctx: OnCallProviderContext): Promise<PdEscalationPolicyResult[]> {
    const now = this.nowMs(ctx);
    const atIso = new Date(now).toISOString();
    const policies = await loadPolicies(this.prisma, ctx.tenantId, policyIds);
    const scheduleIds = [...policies.values()].flatMap((p: LoadedPolicy) =>
      p.steps.flatMap((s) => s.targets.filter((t) => t.kind === 'schedule').map((t) => t.id)),
    );
    const [schedules, members] = await Promise.all([this.schedules(scheduleIds, ctx), activeMembers(this.prisma, ctx.tenantId)]);
    const isActive = (userId: string) => members.has(userId);

    return policyIds.map((policyId) => {
      const policy = policies.get(policyId);
      if (!policy) return { policyId, levels: [] };
      const resolveTarget = (t: NativePolicyTarget, at: string): OnCallReadResponder[] => {
        if (t.kind === 'user') return members.has(t.id) ? [readResponder(t.id, members, 'other', policyId)] : [];
        const s = schedules.get(t.id);
        if (!s || s.archivedAt) return [];
        const who = whoIsOnCall(s.engine, at, { isActive }).userId;
        return who ? [readResponder(who, members, 'other', policyId)] : [];
      };
      const expanded = expandPolicy(policy, resolveTarget, atIso);
      const levels: PdEscalationLevel[] = expanded.levels.map((l) => ({
        level: l.level,
        responders: l.responders,
        ...(l.scheduleIds.length ? { scheduleIds: l.scheduleIds } : {}),
        waitMinutes: l.waitMinutes,
        ...(l.skipped
          ? { skipped: { ...l.skipped, scheduleNames: l.skipped.scheduleIds.map((id) => schedules.get(id)?.name ?? 'a schedule') } }
          : {}),
      }));
      return { policyId, levels, stableLevels: true };
    });
  }
}

function readResponder(
  userId: string,
  members: Map<string, ActiveMember>,
  role: OnCallReadResponder['role'],
  escalationPolicyRef: string,
): OnCallReadResponder {
  const m = members.get(userId);
  return { id: userId, name: m?.displayName ?? 'a former member', ...(m?.email ? { email: m.email } : {}), role, escalationPolicyRef };
}
