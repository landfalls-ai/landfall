// pagerduty-adapter.ts — the PagerDuty integration (feature 018c + 028 + 195).
// The feature-028 READ-ONLY `readOnCall` operation (`GET /oncalls`, new
// `oncall-read` capability) uses the OFFICIAL `@pagerduty/pdjs` client (research
// D3). Both it and the health check use the user's REST API token supplied in
// the wizard at runtime — never held by the framework/autopilot.
//
// 195-paging-sync: this adapter is NO LONGER strictly read-only. Its write
// methods (`acknowledge`/`resolveIncident`/`addNote`/`resolveUserId`) are used
// EXCLUSIVELY through the comms `draft → approve → send` gate
// (`PagerDutyCommsAdapter` in `@landfall/comms`) — never called autonomously,
// never called without the tenant's `pagerduty-write` flag being on (checked one
// layer up, by `IntegrationsService.pagerDutyWriteAccessFor`), and never called
// with credentials outside the tenant's own stored token. Every read method
// above this comment is UNCHANGED and remains read-only.
//
// INJECTABLE SEAM: the pdjs client is created by a factory (constructor arg) so
// every unit/contract/integration test injects a FAKE client — no real
// pagerduty.com call is ever made in a test. `verify()` keeps its injected-`fetch`
// path (feature 018) so its existing contract test is undisturbed. The write
// methods below extend the SAME `PdClientLike` seam with `.put`/`.post`, so they
// are unit-testable the identical way every read method already is.
//
// NOT VALIDATED AGAINST A LIVE PAGERDUTY SANDBOX CALL (recorded, open gap —
// spec.md Assumptions): the exact `@pagerduty/pdjs` `.put`/`.post` call
// signature below is inferred from PagerDuty's documented REST API v2 shape and
// is exercised only against the injected-fake-client seam in tests.
import { api } from '@pagerduty/pdjs';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import type {
  EscalationPolicyQuery,
  OnCallQuery,
  OnCallReadResponder,
  OnCallReadResult,
  PdEscalationLevel,
  PdEscalationPolicyResult,
  PdScheduleResult,
  PdScheduleShift,
  ScheduleQuery,
} from './oncall-types';

// pluggable-core US4 (research.md R18): the query/result shapes moved to the
// provider-neutral `./oncall-types.ts` so `OnCallProvider` can be typed over them
// without naming PagerDuty. Re-exported here so every existing importer of this
// module keeps compiling unchanged.
export type {
  EscalationPolicyQuery,
  OnCallQuery,
  OnCallReadResponder,
  OnCallReadResult,
  PdEscalationLevel,
  PdEscalationPolicyResult,
  PdScheduleOutcome,
  PdScheduleResult,
  PdScheduleShift,
  ScheduleQuery,
} from './oncall-types';

/** The minimal slice of the pdjs client this adapter uses. The real
 * `api({token})` client satisfies it structurally; tests inject a fake.
 * `.put`/`.post` (195-paging-sync) are the write half — every write method
 * below passes a `From` header identifying the acting PagerDuty user, per
 * PagerDuty's own REST API v2 requirement for any write endpoint. */
export interface PdClientLike {
  get(resource: string, params?: { data?: Record<string, unknown> }): Promise<{ ok?: boolean; status?: number; data?: unknown }>;
  put(resource: string, params?: { data?: Record<string, unknown> }, headers?: Record<string, string>): Promise<{ ok?: boolean; status?: number; data?: unknown }>;
  post(resource: string, params?: { data?: Record<string, unknown> }, headers?: Record<string, string>): Promise<{ ok?: boolean; status?: number; data?: unknown }>;
}

/** Outcome of a write call — mirrors `libs/comms`'s `PagerDutyWriteResult` shape
 * so the comms adapter's port can pass this straight through with no translation. */
export interface PdWriteOutcome {
  ok: boolean;
  output?: string;
  error?: string;
}

/** Build a read-only pdjs client for a REST token. Injected in tests; the default
 * constructs the official `@pagerduty/pdjs` client. */
export type PdClientFactory = (token: string) => PdClientLike;

const defaultPdClientFactory: PdClientFactory = (token) => api({ token, tokenType: 'token' }) as unknown as PdClientLike;

/** An HTTP-shaped failure from a PagerDuty GET, carrying the response `status`
 * as a real property (not just embedded in the message text) — epic #640,
 * senior design review S3: `validateReferences` (below) needs to distinguish a
 * genuine 404 (not-found — reject the save) from anything else (transient/5xx
 * — never block an unrelated save over it) without parsing message strings. */
export interface PdHttpError extends Error {
  status?: number;
}

function pdHttpError(operation: string, status: number | undefined): PdHttpError {
  const err = new Error(`PagerDuty GET ${operation} HTTP ${status ?? 'error'}`) as PdHttpError;
  err.status = status;
  return err;
}

/** Parse the comma-separated `categoryEscalationPolicies` connection field
 * (epic #640, story #644; canonical location per senior design review M2 —
 * research.md R0: `libs/integrations` cannot depend on `apps/core-api`, and
 * BOTH this file's own `validateReferences` below AND core-api's
 * `PagerDutyOnCallProvider.categoryEscalationPolicyId` need the identical
 * parse, so it lives here, not duplicated in core-api).
 *
 * "security=P1,billing=P2" -> { security: 'P1', billing: 'P2' }. Defensive:
 * read on every escalation-sweep tick for potentially many incidents, so a
 * malformed stored value degrades to skipping that one entry rather than
 * throwing — a bad value must never crash the sweep for a whole tenant. */
export function parseCategoryEscalationPolicies(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  const map: Record<string, string> = {};
  for (const pair of raw.split(',')) {
    const [rawCategory, rawPolicyId] = pair.split('=');
    const category = rawCategory?.trim();
    const policyId = rawPolicyId?.trim();
    if (!category || !policyId) continue; // malformed entry: skipped, never thrown
    map[category] = policyId; // a duplicate category here: the LAST entry wins (lenient read)
  }
  return map;
}

/**
 * STRICT save-time syntax check for the raw `categoryEscalationPolicies`
 * string — data-model.md's validation rules / FR-003: malformed pair syntax
 * and a duplicate category in the same value are both rejected at save time,
 * deliberately stricter than the lenient `parseCategoryEscalationPolicies`
 * above (which is read on every escalation-sweep tick and must never throw —
 * a save-time rejection is what keeps a bad value from ever reaching that read
 * in the first place). Used only by `validateReferences`, below. Returns an
 * empty list when the raw value is absent/empty (an optional field) or every
 * entry is well-formed and unique.
 */
function categoryEscalationPolicySyntaxErrors(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const errors: string[] = [];
  const seenCategories = new Set<string>();
  for (const rawPair of raw.split(',')) {
    const pair = rawPair.trim();
    if (!pair) continue; // a stray/trailing comma is tolerated, not an error
    const eq = pair.indexOf('=');
    if (eq === -1) {
      errors.push(`"${pair}" is missing "="`);
      continue;
    }
    const category = pair.slice(0, eq).trim();
    const policyId = pair.slice(eq + 1).trim();
    if (!category) {
      errors.push(`"${pair}" has no category`);
      continue;
    }
    if (!policyId) {
      errors.push(`"${pair}" has no policy id`);
      continue;
    }
    if (seenCategories.has(category)) {
      errors.push(`category "${category}" is listed more than once`);
      continue;
    }
    seenCategories.add(category);
  }
  return errors;
}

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
// The shapes (`PdScheduleShift`, `PdScheduleResult`, `ScheduleQuery`,
// `PdEscalationLevel`, `PdEscalationPolicyResult`, `EscalationPolicyQuery`) now
// live in `./oncall-types.ts` and are re-exported above.
// ---------------------------------------------------------------------------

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
      // Epic #640 (classification-aware routing), story #644: additive to the
      // default policy above, never a replacement — an org that sets nothing
      // here observes no change to its existing escalation behavior (FR-002).
      // Validated at save time by `validateReferences` below (FR-003).
      {
        key: 'categoryEscalationPolicies',
        label: 'Category-specific escalation policies',
        type: 'text' as const,
        required: false,
        help: 'Route a specific incident category to its own escalation policy, e.g. "security=PABC123,billing=PXYZ789". Categories with no entry here use the default escalation policy above.',
      },
      // 195-paging-sync (data-model.md §3): collected on the write-enable toggle
      // route, not required for the read-only connection everyone already has.
      // Sent as the `From` header on every write PagerDuty requires one for.
      { key: 'writeAsEmail', label: 'Write-back requester email', type: 'text' as const, required: false, help: 'A real PagerDuty user email, sent as the From header on every acknowledge/resolve/note write this feature performs. Only required once PagerDuty writes are enabled.' },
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
      if (res?.ok === false) throw pdHttpError('/escalation_policies', res.status);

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

  /**
   * Save-time reference check for `categoryEscalationPolicies` (epic #640,
   * senior design review M2/M3/M4, research.md R0/R4): every policy id it
   * names must resolve to a real, currently-accessible PagerDuty escalation
   * policy with at least one usable level — the check FR-003 wants for THIS
   * field. The pre-existing `escalationPolicyIds` default field is
   * deliberately NOT retrofitted with this check (research.md R4) — its
   * behavior is unchanged by this feature.
   *
   * S3: rejects ONLY on a genuine NOT-FOUND (`PdHttpError.status === 404`).
   * Anything else — a missing `apiToken` (defensive; both real call sites
   * always supply one), a transient network error, a 5xx — is treated as
   * "could not verify this tick" and passed through, never blocking an
   * unrelated config save. This is why PagerDuty is NOT added to
   * `IntegrationsService`'s `VERIFY_BEFORE_SAVE` set for this hook.
   */
  async validateReferences(config: IntegrationConfigValues, ctx: VerifyContext): Promise<string | undefined> {
    const syntaxErrors = categoryEscalationPolicySyntaxErrors(config.categoryEscalationPolicies);
    if (syntaxErrors.length > 0) return `categoryEscalationPolicies: ${syntaxErrors.join('; ')}`;

    const map = parseCategoryEscalationPolicies(config.categoryEscalationPolicies);
    const policyIds = [...new Set(Object.values(map))];
    if (policyIds.length === 0) return undefined;

    const token = String(config.apiToken ?? '');
    if (!token) return undefined; // nothing to verify with; validateConfig already requires apiToken on the base connect flow

    const notFound: string[] = [];
    for (const policyId of policyIds) {
      let levels: PdEscalationLevel[];
      try {
        const [result] = await this.readEscalationPolicy(config, { policyIds: [policyId] }, ctx);
        levels = result?.levels ?? [];
      } catch (e) {
        if ((e as PdHttpError)?.status === 404) notFound.push(policyId);
        continue; // any other failure: transient — pass through (S3)
      }
      if (levels.length === 0) notFound.push(policyId);
    }

    if (notFound.length === 0) return undefined;
    return `categoryEscalationPolicies: no usable PagerDuty escalation policy found for id(s) ${notFound.join(', ')}`;
  }

  // ---------------------------------------------------------------------------
  // 195-paging-sync: WRITE methods. Called exclusively through
  // `PagerDutyCommsAdapter` (@landfall/comms), itself reachable only via
  // `CommsService`'s `draft → approve → send` gate — never autonomously, and
  // never without the tenant's `pagerduty-write` flag on (checked one layer up
  // by `IntegrationsService`). Every method requires `config.writeAsEmail` (the
  // `From` header PagerDuty's write endpoints require) and throws if absent,
  // exactly like every read method throws on a missing `apiToken` — a thrown
  // error here becomes the comms adapter's `failed` outcome, never a silent
  // fabricated success.
  // ---------------------------------------------------------------------------

  /** `PUT /incidents/{id}` — set status to `acknowledged` or `resolved`. Both are
   * idempotent state-SET operations on PagerDuty's side (spec.md US1 AC5): a
   * repeat call against an already-acknowledged/resolved incident succeeds
   * harmlessly rather than erroring. */
  private async setIncidentStatus(config: IntegrationConfigValues, pdIncidentId: string, status: 'acknowledged' | 'resolved'): Promise<PdWriteOutcome> {
    const { token, from } = this.writeCreds(config);
    if (!token) return { ok: false, error: 'apiToken required' };
    if (!from) return { ok: false, error: 'writeAsEmail required' };
    try {
      const res = await this.clientFactory(token).put(
        `/incidents/${pdIncidentId}`,
        { data: { incident: { type: 'incident_reference', status } } },
        { From: from },
      );
      if (res?.ok === false) return { ok: false, error: `PagerDuty PUT /incidents HTTP ${res.status ?? 'error'}` };
      return { ok: true, output: `${pdIncidentId} ${status}` };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async acknowledge(config: IntegrationConfigValues, pdIncidentId: string): Promise<PdWriteOutcome> {
    return this.setIncidentStatus(config, pdIncidentId, 'acknowledged');
  }

  async resolveIncident(config: IntegrationConfigValues, pdIncidentId: string): Promise<PdWriteOutcome> {
    return this.setIncidentStatus(config, pdIncidentId, 'resolved');
  }

  /** `POST /incidents/{id}/notes` — the room-link note and any mirrored status update. */
  async addNote(config: IntegrationConfigValues, pdIncidentId: string, body: string): Promise<PdWriteOutcome> {
    const { token, from } = this.writeCreds(config);
    if (!token) return { ok: false, error: 'apiToken required' };
    if (!from) return { ok: false, error: 'writeAsEmail required' };
    try {
      const res = await this.clientFactory(token).post(`/incidents/${pdIncidentId}/notes`, { data: { note: { content: body } } }, { From: from });
      if (res?.ok === false) return { ok: false, error: `PagerDuty POST /incidents/notes HTTP ${res.status ?? 'error'}` };
      const noteId = ((res?.data as { note?: { id?: unknown } } | undefined)?.note?.id as string | undefined) ?? '';
      return { ok: true, output: noteId };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /**
   * `GET /users?query=<email>` — resolves a `writeAsEmail` to a real PagerDuty
   * user id (senior design review finding M7), used ONLY for the inbound
   * self-authored-echo comparison (`event.agent.id`) — never for the write call
   * itself, which uses `writeAsEmail` verbatim in the `From` header per
   * PagerDuty's own API contract. Read-only: the existing REST token already has
   * scope for this. Returns `undefined` when no user matches (the write-enable
   * flow then fails closed rather than storing an unresolvable id).
   */
  async resolveUserId(config: IntegrationConfigValues, email: string): Promise<{ id: string } | undefined> {
    const token = String(config.apiToken ?? '');
    if (!token || !email) return undefined;
    const res = await this.clientFactory(token).get('/users', { data: { query: email } });
    if (res?.ok === false) throw new Error(`PagerDuty GET /users HTTP ${res.status ?? 'error'}`);
    const body = (res?.data ?? {}) as { users?: Array<Record<string, unknown>> };
    const users = Array.isArray(body.users) ? body.users : [];
    const match = users.find((u) => typeof u.email === 'string' && u.email.toLowerCase() === email.toLowerCase()) ?? users[0];
    const id = match ? String(match.id ?? '') : '';
    return id ? { id } : undefined;
  }

  private writeCreds(config: IntegrationConfigValues): { token: string; from: string } {
    return { token: String(config.apiToken ?? ''), from: String(config.writeAsEmail ?? '') };
  }
}
