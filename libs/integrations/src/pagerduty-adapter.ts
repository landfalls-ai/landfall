// pagerduty-adapter.ts — the PagerDuty integration (feature 018c + 028). The
// feature-028 READ-ONLY `readOnCall` operation (`GET /oncalls`, new `oncall-read`
// capability) now uses the OFFICIAL `@pagerduty/pdjs` client (research D3). Both it
// and the health check use the user's REST API token supplied in the wizard at
// runtime — never held by the framework/autopilot. This adapter NEVER writes to
// PagerDuty.
//
// INJECTABLE SEAM: the pdjs client is created by a factory (constructor arg) so
// every unit/contract/integration test injects a FAKE client — no real
// pagerduty.com call is ever made in a test. `verify()` keeps its injected-`fetch`
// path (feature 018) so its existing contract test is undisturbed.
import { api } from '@pagerduty/pdjs';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

/** One resolved on-call responder (read-only projection of GET /oncalls). */
export interface OnCallReadResponder {
  id: string;
  name: string;
  email?: string;
  role: 'primary' | 'secondary' | 'other';
  escalationPolicyRef: string;
}

export interface OnCallReadResult {
  responders: OnCallReadResponder[];
  outcome: 'resolved' | 'no-oncall';
}

export interface OnCallQuery {
  escalationPolicyIds?: string[];
  serviceIds?: string[];
}

/** The minimal slice of the pdjs client this adapter uses (read-only GET). The real
 * `api({token})` client satisfies it structurally; tests inject a fake. */
export interface PdClientLike {
  get(resource: string, params?: { data?: Record<string, unknown> }): Promise<{ ok?: boolean; status?: number; data?: unknown }>;
}

/** Build a read-only pdjs client for a REST token. Injected in tests; the default
 * constructs the official `@pagerduty/pdjs` client. */
export type PdClientFactory = (token: string) => PdClientLike;

const defaultPdClientFactory: PdClientFactory = (token) => api({ token, tokenType: 'token' }) as unknown as PdClientLike;

/** Map a PagerDuty escalation_level (1 = primary, 2 = secondary, …) to our role. */
function roleForLevel(level: unknown): 'primary' | 'secondary' | 'other' {
  const n = typeof level === 'number' ? level : Number(level);
  if (n === 1) return 'primary';
  if (n === 2) return 'secondary';
  return 'other';
}

// ---------------------------------------------------------------------------
// Story #212 (epic #193, P0-3): read-only GET /schedules + GET /escalation_policies.
// Both follow readOnCall's exact contract above: injectable client, fail-closed
// token guard before any call, throw (never fabricate) on a transport/HTTP error.
// Neither ever writes to PagerDuty. Deliberately flat, libs/integrations-local
// shapes — NOT libs/oncall's ScheduleResolution/ScheduleShift (already shipped,
// different shapes; libs/integrations cannot and must not import @landfall/oncall).
// ---------------------------------------------------------------------------

/** One shift on a PagerDuty schedule — a flat, adapter-local shape (see header note). */
export interface PdScheduleShift {
  responders: OnCallReadResponder[];
  startsAt: string; // ISO8601, passed through verbatim
  endsAt: string;
}

export type PdScheduleOutcome = 'resolved' | 'no-coverage' | 'lookup-failed';

export interface PdScheduleResult {
  scheduleId: string;
  outcome: PdScheduleOutcome;
  current: PdScheduleShift | null;
  next: PdScheduleShift | null;
}

export interface ScheduleQuery {
  scheduleIds: string[];
  /** Horizon for the "next" shift lookahead; a caller-supplied default is applied if absent. */
  sinceIso?: string;
  untilIso?: string;
}

export interface PdEscalationLevel {
  level: number; // 1-based, ascending — renumbered over non-empty rules only
  responders: OnCallReadResponder[];
  /** EVERY schedule id that fed this level's responders (one entry per distinct
   * `schedule_reference` target — a split/follow-the-sun level commonly has more
   * than one). Lets a caller fetch the FULL current+next shift detail (with
   * boundary timing) for this level via `readSchedules`, which this level's own
   * `responders` alone don't carry (no shift start/end here). Absent/empty for a
   * `user_reference`-only level. Corrected from an earlier single-`scheduleId`
   * field (PR review finding): that shape silently dropped any level fed by more
   * than one schedule, since a caller doing `.find(l => l.scheduleId)` would
   * skip a real, schedule-backed level in favor of a lower-priority one. */
  scheduleIds?: string[];
}

export interface PdEscalationPolicyResult {
  policyId: string;
  levels: PdEscalationLevel[];
}

export interface EscalationPolicyQuery {
  policyIds: string[];
}

interface PdRenderedScheduleEntry {
  start?: unknown;
  end?: unknown;
  user?: Record<string, unknown>;
}

/** Merge a newly-seen responder into an already-started "current" shift (multiple
 * rendered entries can cover the same instant), or start a fresh one. */
function mergeCurrentShift(existing: PdScheduleShift | undefined, responder: OnCallReadResponder, startsAt: string, endsAt: string): PdScheduleShift {
  if (existing === undefined) return { responders: [responder], startsAt, endsAt };
  return { responders: existing.responders.concat([responder]), startsAt: existing.startsAt, endsAt: existing.endsAt };
}

/** Map a raw pdjs schedule-entry `user` the same way readOnCall maps `oc.user`. */
function toShiftResponder(user: Record<string, unknown> | undefined): OnCallReadResponder | undefined {
  if (!user) return undefined;
  const id = String(user.id ?? '');
  if (!id) return undefined;
  return {
    id,
    name: String(user.summary ?? user.name ?? id),
    email: typeof user.email === 'string' ? user.email : undefined,
    // A schedule shift has no escalation level of its own — always 'primary'.
    role: 'primary',
    escalationPolicyRef: '',
  };
}

const DEFAULT_SCHEDULE_HORIZON_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export class PagerDutyIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'pagerduty';
  readonly name = 'PagerDuty';
  // 028: add the read-only `oncall-read` capability alongside `paging`.
  readonly capabilities = ['paging', 'oncall-read'] as const;
  // Feature 20260818 (US3): the guide was already published (apps/docs/src/pages/integrations/PagerDuty.tsx)
  // but this field was simply never set, so ProviderDetail.tsx's "Setup docs" link never rendered.
  readonly docsPath = 'integrations/pagerduty';
  readonly configSchema = {
    fields: [
      { key: 'apiToken', label: 'REST API token', type: 'secret' as const, required: true, help: 'PagerDuty REST API token (read access)' },
      // Story #206 / task #237. The shared secret PagerDuty issues per webhook
      // SUBSCRIPTION — a different credential from the REST API token above, and
      // deliberately OPTIONAL: inbound webhooks are opt-in, and until a tenant
      // sets this every delivery for that tenant is refused. Configuring it is
      // what turns `POST /triggers/pagerduty/:slug` on; there is no separate
      // feature flag, because a flag that can be on while the secret is unset
      // would only mean "the route exists and rejects everything".
      { key: 'webhookSecret', label: 'Webhook v3 signing secret', type: 'secret' as const, required: false, help: 'Shown once when you create the PagerDuty webhook subscription; used to verify inbound X-PagerDuty-Signature' },
      // Epic #193 (P0-3) reachability closure (plan.md CLOSED DECISION,
      // specs/20260819-121322-oncall-context-room): there is no
      // incident->service->escalation-policy mapping anywhere in the platform, so
      // without an org-level default the room/sweep/brief surfaces this feature adds
      // would be unreachable except by a manual API call. Optional — unset behaves
      // exactly like "PagerDuty not configured" for those surfaces.
      { key: 'escalationPolicyIds', label: 'Default escalation policy IDs (comma-separated)', type: 'text' as const, required: false, help: "Used for the war room's on-call/handoff context and the manager brief. Find a policy's id in its PagerDuty URL: app.pagerduty.com/escalation_policies/<id>." },
    ],
  };

  constructor(private readonly clientFactory: PdClientFactory = defaultPdClientFactory) {}

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const token = String(config.apiToken ?? '');
    if (!token) return { ok: false, status: 'failed', detail: 'apiToken required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f('https://api.pagerduty.com/abilities', {
        headers: { authorization: `Token token=${token}`, accept: 'application/vnd.pagerduty+json;version=2' },
      });
      if (r.ok) return { ok: true, status: 'connected', detail: 'connected to PagerDuty' };
      return { ok: false, status: 'failed', detail: `PagerDuty HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }

  /**
   * READ-ONLY current on-call resolution (feature 028). Calls `GET /oncalls`
   * filtered by escalation policy (or service) and returns the current on-call
   * responders. Never writes. Throws on transport/HTTP error so the caller can
   * record an honest `lookup-failed` (it must NOT fabricate a responder).
   */
  async readOnCall(config: IntegrationConfigValues, q: OnCallQuery, ctx: VerifyContext): Promise<OnCallReadResult> {
    void ctx; // tenant context part of the operation contract; the client carries the token
    const token = String(config.apiToken ?? '');
    if (!token) throw new Error('apiToken required');

    // pdjs GET: query params (incl. array `[]` filters) travel via `data`. Read-only.
    const data: Record<string, unknown> = { earliest: true };
    if (q.escalationPolicyIds?.length) data['escalation_policy_ids[]'] = q.escalationPolicyIds;
    if (q.serviceIds?.length) data['service_ids[]'] = q.serviceIds;

    const res = await this.clientFactory(token).get('/oncalls', { data });
    if (res?.ok === false) throw new Error(`PagerDuty GET /oncalls HTTP ${res.status ?? 'error'}`);
    const body = (res?.data ?? {}) as { oncalls?: Array<Record<string, unknown>> };
    const oncalls = Array.isArray(body?.oncalls) ? body.oncalls : [];

    // De-dupe by user id, keeping the most senior (lowest escalation level → primary).
    const byUser = new Map<string, OnCallReadResponder>();
    for (const oc of oncalls) {
      const user = (oc.user ?? {}) as Record<string, unknown>;
      const id = String(user.id ?? '');
      if (!id) continue;
      const policy = (oc.escalation_policy ?? {}) as Record<string, unknown>;
      const role = roleForLevel(oc.escalation_level);
      const candidate: OnCallReadResponder = {
        id,
        name: String(user.summary ?? user.name ?? id),
        email: typeof user.email === 'string' ? user.email : undefined,
        role,
        escalationPolicyRef: String(policy.id ?? ''),
      };
      const existing = byUser.get(id);
      if (!existing || (role === 'primary' && existing.role !== 'primary')) byUser.set(id, candidate);
    }

    const responders = [...byUser.values()];
    return { responders, outcome: responders.length ? 'resolved' : 'no-oncall' };
  }

  /**
   * READ-ONLY schedule resolution (story #212). One `GET /schedules/{id}` per
   * requested schedule id, filtered by `since`/`until`. Never writes. Throws on
   * transport/HTTP error so the caller can record an honest `lookup-failed` — it
   * must NOT fabricate a shift.
   */
  async readSchedules(config: IntegrationConfigValues, q: ScheduleQuery, ctx: VerifyContext): Promise<PdScheduleResult[]> {
    const token = String(config.apiToken ?? '');
    if (!token) throw new Error('apiToken required');

    const now = new Date(ctx.nowMs ?? Date.now());
    const client = this.clientFactory(token);
    const results: PdScheduleResult[] = [];

    for (const scheduleId of q.scheduleIds) {
      const since = q.sinceIso ?? now.toISOString();
      const until = q.untilIso ?? new Date(now.getTime() + DEFAULT_SCHEDULE_HORIZON_MS).toISOString();
      const res = await client.get(`/schedules/${scheduleId}`, { data: { since, until } });
      if (res?.ok === false) throw new Error(`PagerDuty GET /schedules HTTP ${res.status ?? 'error'}`);

      const body = (res?.data ?? {}) as { schedule?: { final_schedule?: { rendered_schedule_entries?: PdRenderedScheduleEntry[] } } };
      const entries = Array.isArray(body?.schedule?.final_schedule?.rendered_schedule_entries)
        ? (body.schedule!.final_schedule!.rendered_schedule_entries as PdRenderedScheduleEntry[])
        : [];

      let current: PdScheduleShift | undefined;
      let next: PdScheduleShift | undefined;
      let nextStartMs = Infinity;
      for (const entry of entries) {
        const startMs = Date.parse(String(entry.start ?? ''));
        const endMs = Date.parse(String(entry.end ?? ''));
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
        const responder = toShiftResponder(entry.user);
        if (!responder) continue;
        const startsAtIso = new Date(startMs).toISOString();
        const endsAtIso = new Date(endMs).toISOString();

        if (startMs <= now.getTime() && now.getTime() < endMs) {
          current = mergeCurrentShift(current, responder, startsAtIso, endsAtIso);
        }
        if (startMs >= now.getTime() && startMs < nextStartMs) {
          next = { responders: [responder], startsAt: startsAtIso, endsAt: endsAtIso };
          nextStartMs = startMs;
        }
      }

      results.push({
        scheduleId,
        outcome: current || next ? 'resolved' : 'no-coverage',
        current: current ?? null,
        next: next ?? null,
      });
    }

    return results;
  }

  /**
   * READ-ONLY escalation policy resolution (story #212). One
   * `GET /escalation_policies/{id}` per requested policy id, resolving each level's
   * targets to named responders — `user_reference` directly, `schedule_reference`
   * via the current shift `readSchedules` would compute. Never writes. Levels with
   * zero resolved responders are dropped, then the remainder renumbered 1..N (matches
   * `buildEscalationChain`'s own renumbering contract in `libs/oncall/src/escalation.ts`).
   */
  async readEscalationPolicy(config: IntegrationConfigValues, q: EscalationPolicyQuery, ctx: VerifyContext): Promise<PdEscalationPolicyResult[]> {
    const token = String(config.apiToken ?? '');
    if (!token) throw new Error('apiToken required');

    const now = new Date(ctx.nowMs ?? Date.now());
    const client = this.clientFactory(token);
    const results: PdEscalationPolicyResult[] = [];

    for (const policyId of q.policyIds) {
      const res = await client.get(`/escalation_policies/${policyId}`);
      if (res?.ok === false) throw new Error(`PagerDuty GET /escalation_policies HTTP ${res.status ?? 'error'}`);

      const body = (res?.data ?? {}) as { escalation_policy?: { escalation_rules?: Array<Record<string, unknown>> } };
      const rules = Array.isArray(body?.escalation_policy?.escalation_rules) ? body.escalation_policy!.escalation_rules! : [];

      const rawLevels: PdEscalationLevel[] = [];
      for (const rule of rules) {
        const targets = Array.isArray(rule.targets) ? (rule.targets as Array<Record<string, unknown>>) : [];
        const responders: OnCallReadResponder[] = [];
        const scheduleIdsSeen: string[] = [];
        for (const target of targets) {
          const type = String(target.type ?? '');
          if (type === 'user_reference') {
            const id = String(target.id ?? '');
            if (!id) continue;
            responders.push({ id, name: String(target.summary ?? id), role: 'other', escalationPolicyRef: policyId });
          } else if (type === 'schedule_reference') {
            const scheduleId = String(target.id ?? '');
            if (!scheduleId) continue;
            scheduleIdsSeen.push(scheduleId);
            const [scheduleResult] = await this.readSchedules(config, { scheduleIds: [scheduleId] }, { ...ctx, nowMs: now.getTime() });
            const currentResponders = scheduleResult?.current?.responders ?? [];
            for (const r of currentResponders) responders.push({ ...r, escalationPolicyRef: policyId });
          }
          // any other/unknown target type is skipped, not thrown
        }
        if (responders.length > 0) {
          rawLevels.push({ level: rawLevels.length + 1, responders, ...(scheduleIdsSeen.length ? { scheduleIds: scheduleIdsSeen } : {}) });
        }
      }

      results.push({ policyId, levels: rawLevels });
    }

    return results;
  }
}
