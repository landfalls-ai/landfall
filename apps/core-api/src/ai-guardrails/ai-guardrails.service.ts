// ai-guardrails.service.ts: the one place that decides whether a model call may be made on an
// organization's behalf, and records that it was.
//
// Every model call site does the same three things (specs/20261010-cost-guardrails/plan.md):
//
//   1. `reserve()` before the call. Counts the caps from the ledger, inside a transaction holding a
//      per-organization advisory lock (the `withRunStartLock` pattern), so two replicas cannot both
//      pass the same cap. A refusal throws AiGuardrailException and writes nothing but an audit entry.
//      An allowed call writes a ledger row, so the caps count it from that moment.
//   2. Run the model with `buildBudget()` attached, which caps the run and asks the fair-share limiter
//      before every Bedrock request.
//   3. `settle()` in a finally, with the tokens the SDK reported.
//
// What a refusal does is the call site's decision, never this service's: an HTTP caller gets the
// error, the queue consumer acks and notes it, the chat reactor posts a notice, the learning pass uses
// its deterministic path, an embedding returns null.
//
// FAIL OPEN on an unexpected error. If the guard itself breaks (a query fails, a column is missing),
// the call goes ahead and the failure is logged at error level. The reason is that the guard exists to
// stop abuse, and a bug in it must not become an outage of incident investigation. A refusal is never
// swallowed: only an unexpected error is. The daily caps are counted in Postgres, the same database
// every other part of the product needs, so "the ledger is down" and "the product is down" coincide.
import { Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { requireOrgAdmin } from '../organizations/org-admin';
import { AuditService } from '@landfall/observability';
import {
  aiLimitProblems,
  decideCountCap,
  decideModelCall,
  globalDailyCapRefusal,
  guardUnavailableRefusal,
  estimateCostUsd,
  parseAiLimits,
  parsePriceTable,
  type AiCallKind,
  type AiLimits,
  type Decision,
  type ModelPrice,
  type Refusal,
} from '@landfall/ai-guardrails';
import { AiGuardrailException } from './ai-guardrail.exception';
import { AiModelLimiter } from './ai-model-limiter';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';
import type { AgentBudget } from '../diagnosis/esm-loader';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long the runtime kill switch (a row in platform_settings) is trusted before it is read again. */
export const KILL_SWITCH_TTL_MS = 10_000;

/**
 * Stable log markers an alarm can watch (deploy/aws/modules/ai_guardrails). A guard that fails open is
 * invisible by design to the caller, so the only way anyone learns that every cap has silently stopped
 * working is a signal: a metric filter on this exact text raises an alarm.
 */
export const FAIL_OPEN_MARKER = 'AI_GUARDRAIL_FAIL_OPEN';
export const FAIL_CLOSED_MARKER = 'AI_GUARDRAIL_FAIL_CLOSED';
export const BOOT_CHECK_MARKER = 'AI_GUARDRAIL_BOOT_CHECK_FAILED';

/** The kinds of call that have a fallback, so a broken guard can safely REFUSE them (review S1). */
const FAIL_CLOSED_KINDS: ReadonlySet<AiCallKind> = new Set<AiCallKind>(['learning', 'architecture_ingest']);

/**
 * A ledger row that never became a run (the claim failed, or the global daily cap refused it) must not
 * count toward a cap: a person whose run never started should not lose one of their runs for it.
 */
const NOT_STARTED_REASONS = ['claim_failed', 'not_started'];
/** `stop_reason` is nullable, and `NOT (x IN ...)` is NULL for a null, so the null case is spelled out. */
const COUNTS_AS_A_RUN = { OR: [{ stopReason: null }, { stopReason: { notIn: NOT_STARTED_REASONS } }] };

/** How long an organization's gate (AI switched off, owner unverified) is trusted on the embedding path. */
const ORG_GATE_TTL_MS = 60_000;

/** Structured-output calls (the learning pass, an architecture read) may retry a malformed answer a few times. */
const STRUCTURED_MAX_MODEL_CALLS = 6;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReserveInput {
  tenantId: string;
  kind: AiCallKind;
  modelId: string;
  /** The incident the call is about, for the per-incident diagnosis cap. */
  incidentId?: string;
  /** Who asked, when a person did. Recorded in the ledger and the audit entry. Never used to look a user up (see decideAndWrite). */
  actorId?: string;
}

export interface SettleInput {
  inputTokens: number;
  outputTokens: number;
  modelCalls: number;
  outcome: 'ok' | 'error' | 'stopped';
  stopReason?: string;
}

/** The handle a call site holds between `reserve()` and the end of the call. */
export interface Reservation {
  /** The ledger row, or null when the guard failed open and there is no row. */
  readonly id: string | null;
  readonly kind: AiCallKind;
  /** Records what the call used. Never throws; the last call wins. */
  settle(result: SettleInput): Promise<void>;
  /** Marks the call failed without touching the token counts a previous `settle` recorded. Never throws. */
  markFailed(reason?: string): Promise<void>;
}

/** The handle for a call the guard let through without a row. */
const NO_RESERVATION = (kind: AiCallKind): Reservation => ({
  id: null,
  kind,
  settle: async () => undefined,
  markFailed: async () => undefined,
});

@Injectable()
export class AiGuardrailsService implements OnModuleInit {
  private readonly logger = new Logger(AiGuardrailsService.name);
  readonly limits: AiLimits;
  private readonly prices: Record<string, ModelPrice>;
  private killCache: { at: number; value: boolean } | undefined;
  private readonly gateCache = new Map<string, { at: number; value: { aiDisabled: boolean; owner: { createdAt: Date; emailVerified: boolean } | null } }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly limiter: AiModelLimiter,
    private readonly window: SharedRateWindow,
    @Optional() private readonly audit?: AuditService,
  ) {
    this.limits = parseAiLimits(this.config.aiLimitEnv);
    this.prices = parsePriceTable(this.config.aiPriceTableJson);
  }

  async onModuleInit(): Promise<void> {
    const problems = aiLimitProblems(this.config.aiLimitEnv);
    if (problems.length > 0) {
      this.logger.warn(`AI limits: these values could not be read, so the safe defaults are in use: ${problems.join(', ')}`);
    }
    this.logger.log(
      `AI guardrails: AI ${this.limits.enabled ? 'on' : 'OFF (AI_ENABLED)'}, verified email required for accounts created since ${
        this.limits.requireVerifiedEmailSince?.toISOString() ?? '(rule off)'
      }`,
    );
    await this.bootCheck();
  }

  /**
   * At boot, prove the ledger exists and the application role can read and write it (review S1). If a
   * migration did not run, or a grant is missing, every `reserve` would fail and fail OPEN, silently, so
   * this says so once, loudly, in a line an alarm watches. It never throws: a failed check must not stop
   * the process from starting.
   */
  async bootCheck(): Promise<boolean> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ exists: boolean; can_select: boolean; can_insert: boolean; can_update: boolean }>>`
        SELECT to_regclass('public.ai_usage_events') IS NOT NULL AS exists,
               has_table_privilege(current_user, 'ai_usage_events', 'SELECT') AS can_select,
               has_table_privilege(current_user, 'ai_usage_events', 'INSERT') AS can_insert,
               has_table_privilege(current_user, 'ai_usage_events', 'UPDATE') AS can_update`;
      const r = rows[0];
      if (r && r.exists && r.can_select && r.can_insert && r.can_update) return true;
      this.logger.error(`${BOOT_CHECK_MARKER}: the AI usage ledger is not usable (${JSON.stringify(r ?? {})}). Every AI limit will fail open until it is fixed. Did migration 0074 run?`);
      return false;
    } catch (error) {
      this.logger.error(`${BOOT_CHECK_MARKER}: could not check the AI usage ledger: ${(error as Error).message}. Every AI limit will fail open until it is fixed.`);
      return false;
    }
  }

  /**
   * Whether AI is on, read at RUNTIME (review M3). The environment value AI_ENABLED is the boot default; a
   * row `ai_enabled` in platform_settings overrides it either way, read at most every KILL_SWITCH_TTL_MS, so
   * an operator can stop all model calls in seconds without touching a container. If the row cannot be
   * read the last known answer (or the boot default) stands: a switch must not fail into an outage.
   */
  async aiEnabled(): Promise<boolean> {
    const cached = this.killCache;
    if (cached && Date.now() - cached.at < KILL_SWITCH_TTL_MS) return cached.value;
    let value = cached?.value ?? this.limits.enabled;
    try {
      const row = await this.prisma.platformSetting.findUnique({ where: { key: 'ai_enabled' } });
      const raw = row?.value.trim().toLowerCase();
      if (raw === 'false' || raw === '0' || raw === 'off' || raw === 'no') value = false;
      else if (raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes') value = true;
      else value = this.limits.enabled; // no row, or a value that is not a switch: the boot default
    } catch (error) {
      this.logger.warn(`could not read the AI kill switch, keeping the last known state: ${(error as Error).message}`);
    }
    this.killCache = { at: Date.now(), value };
    return value;
  }

  // ---------------------------------------------------------------------------------------------
  // Model calls
  // ---------------------------------------------------------------------------------------------

  /**
   * Allows or refuses one model call and, when allowed, writes its ledger row. Throws
   * AiGuardrailException on a refusal; any other error fails open (see the header).
   */
  async reserve(input: ReserveInput): Promise<Reservation> {
    // The kill switch is read at runtime (a platform_settings row over the boot default) and does not
    // touch the ledger, so it answers even if the ledger is unreachable.
    if (!(await this.aiEnabled())) {
      const refusal = decideModelCall({
        limits: { ...this.limits, enabled: false },
        kind: input.kind,
        now: new Date(),
        orgAiDisabled: false,
        owner: null,
        actor: null,
        orgCallsLast24h: 0,
      });
      if (!refusal.ok) throw new AiGuardrailException(refusal);
    }

    let outcome: { decision: Decision; id?: string };
    try {
      outcome = await this.decideAndWrite(input);
    } catch (error) {
      // Review S1: an unexpected error here used to mean "allow", silently disabling every cap. Now the
      // kinds that have a fallback (a learning pass, an architecture read) are REFUSED, which costs
      // nothing, and investigations and chat replies still fail open (an outage of incident handling is
      // worse than a missed cap) but with a stable marker that an alarm watches.
      if (FAIL_CLOSED_KINDS.has(input.kind)) {
        this.logger.error(`${FAIL_CLOSED_MARKER}: the AI limit check failed for ${input.kind}, so the call was refused: ${(error as Error).message}`);
        throw new AiGuardrailException(guardUnavailableRefusal());
      }
      this.logger.error(
        `${FAIL_OPEN_MARKER}: the AI limit check failed for ${input.kind} in organization ${input.tenantId}; allowing the call: ${(error as Error).message}`,
      );
      return NO_RESERVATION(input.kind);
    }

    if (!outcome.decision.ok) {
      await this.auditRefusal(input, outcome.decision);
      throw new AiGuardrailException(outcome.decision);
    }
    const reservation = this.reservationFor(input, outcome.id ?? null);

    // The platform wide daily bound (review S7), taken only AFTER the organization's own checks passed so
    // that a refusal there does not spend it. A run the global cap then refuses is marked not started, which
    // keeps it out of every cap's count, and the caller sees a 503 for everyone, not a limit on this org.
    if (input.kind !== 'embedding' && !(await this.window.tryAcquire('ai:global-calls-day', this.limits.globalAiCallsPerDay, DAY_MS))) {
      await reservation.markFailed('not_started');
      throw new AiGuardrailException(globalDailyCapRefusal(this.limits.globalAiCallsPerDay));
    }
    return reservation;
  }

  /**
   * The embedding path (finding 6). An embedding is made on the retrieval hot path, every memory write
   * and every memory lookup, so it must not pay what `reserve` pays: a transaction, an advisory lock and
   * four queries per call. Instead:
   *
   *   - the kill switch is read from memory;
   *   - the per-organization gate (is AI switched off, is the owner unverified) comes from a small
   *     cache that is at most `ORG_GATE_TTL_MS` old;
   *   - the daily cap is a rolling 24 hour Redis window, one round trip, correct across replicas;
   *   - the ledger row is written ONCE, when the call ends, with the real tokens: one insert, no lock.
   *
   * The trade-offs, stated: the cap is enforced in Redis, so it fails OPEN if Redis is down (the Bedrock
   * embedding alarm is the backstop); a switch flipped or an email verified takes up to the cache TTL
   * to show; and an embedding that is still in flight has no ledger row yet, so the usage read can lag
   * by a call. The daily cap itself is not weakened. Returns null when refused, which is this call
   * site's contract for "degrade quietly": the caller falls back to lexical matching.
   */
  async reserveEmbedding(tenantId: string, modelId: string): Promise<Reservation | null> {
    if (!(await this.aiEnabled())) return null;
    const gate = await this.orgGate(tenantId);
    const decision = decideModelCall({
      // The runtime switch (aiEnabled) was checked just above; the boot default must not be applied again.
      limits: { ...this.limits, enabled: true },
      kind: 'embedding',
      now: new Date(),
      orgAiDisabled: gate.aiDisabled,
      owner: gate.owner,
      actor: null,
      orgCallsLast24h: 0,
    });
    if (!decision.ok) return null;
    if (!(await this.window.tryAcquire(`embed:${tenantId}`, this.limits.embeddingCallsPerOrgPerDay, DAY_MS))) return null;
    const write = async (data: Prisma.AiUsageEventUncheckedCreateInput): Promise<void> => {
      try {
        await withTenant(this.prisma, tenantId, (tx) => tx.aiUsageEvent.create({ data }));
      } catch (error) {
        this.logger.warn(`could not record an embedding in the AI usage ledger: ${(error as Error).message}`);
      }
    };
    return {
      id: null,
      kind: 'embedding',
      settle: (r) => write({ tenantId, kind: 'embedding', modelId, inputTokens: r.inputTokens, outputTokens: r.outputTokens, modelCalls: r.modelCalls, outcome: r.outcome, finishedAt: new Date() }),
      markFailed: () => write({ tenantId, kind: 'embedding', modelId, outcome: 'error', finishedAt: new Date() }),
    };
  }

  /** The two per-organization facts an embedding needs, cached briefly. Fails open: unknown means "no gate". */
  private async orgGate(tenantId: string): Promise<{ aiDisabled: boolean; owner: { createdAt: Date; emailVerified: boolean } | null }> {
    const cached = this.gateCache.get(tenantId);
    if (cached && Date.now() - cached.at < ORG_GATE_TTL_MS) return cached.value;
    try {
      const value = await withTenant(this.prisma, tenantId, async (tx) => {
        const org = await tx.organization.findUnique({ where: { id: tenantId }, select: { aiDisabledAt: true, ownerUserId: true } });
        const owner = org?.ownerUserId ? await tx.user.findUnique({ where: { id: org.ownerUserId }, select: { createdAt: true, emailVerified: true } }) : null;
        return { aiDisabled: org?.aiDisabledAt != null, owner };
      });
      if (this.gateCache.size > 5000) this.gateCache.clear();
      this.gateCache.set(tenantId, { at: Date.now(), value });
      return value;
    } catch (error) {
      this.logger.error(`organization gate lookup failed for ${tenantId}; not gating this embedding: ${(error as Error).message}`);
      return { aiDisabled: false, owner: null };
    }
  }

  private async decideAndWrite(input: ReserveInput): Promise<{ decision: Decision; id?: string }> {
    const now = new Date();
    return withTenant(this.prisma, input.tenantId, async (tx) => {
      // Serialises every reservation of this kind for this organization across replicas, so the count
      // below and the insert are one step. Held until the transaction ends.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-reserve:${input.tenantId}:${input.kind}`}))`;

      const org = await tx.organization.findUnique({
        where: { id: input.tenantId },
        select: { aiDisabledAt: true, ownerUserId: true },
      });
      const owner = org?.ownerUserId ? await tx.user.findUnique({ where: { id: org.ownerUserId }, select: { createdAt: true, emailVerified: true } }) : null;

      const since = new Date(now.getTime() - DAY_MS);
      const windowWhere = { tenantId: input.tenantId, kind: input.kind, createdAt: { gte: since }, ...COUNTS_AS_A_RUN };
      const orgCallsLast24h = await tx.aiUsageEvent.count({ where: windowWhere });
      const oldest =
        orgCallsLast24h > 0
          ? await tx.aiUsageEvent.findFirst({ where: windowWhere, orderBy: { createdAt: 'asc' }, select: { createdAt: true } })
          : null;

      let incidentRuns: number | undefined;
      let lastIncidentRunAt: Date | null | undefined;
      if (input.kind === 'diagnosis' && input.incidentId) {
        const incidentWhere = { tenantId: input.tenantId, kind: 'diagnosis', incidentId: input.incidentId, ...COUNTS_AS_A_RUN };
        incidentRuns = await tx.aiUsageEvent.count({ where: incidentWhere });
        const last = incidentRuns > 0 ? await tx.aiUsageEvent.findFirst({ where: incidentWhere, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }) : null;
        lastIncidentRunAt = last?.createdAt ?? null;
      }

      const decision = decideModelCall({
        // The runtime switch (aiEnabled) was checked by `reserve`; the boot default must not be applied again.
        limits: { ...this.limits, enabled: true },
        kind: input.kind,
        now,
        orgAiDisabled: org?.aiDisabledAt != null,
        // The ORGANIZATION'S OWNER is the account checked (finding 3, the part that can be done here).
        // It covers the paths that have no actor: a webhook launched run and the background learning pass.
        //
        // NOT checked: the acting person. The only lookup available to this service is the session
        // subject compared with users.id, which is exactly the shape the repo's INV-1 spec
        // (identity-lookup-shape.spec.ts) forbids outside two audited sites, and the call sites here hold a
        // subject string, not a resolved User.id. The honest fix is to thread a resolved user id from the
        // HTTP layer (MeService.resolveUserId knows the issuer) into `reserve`, and the pure decision
        // already accepts it (`actor`). Until then an unverified member invited into a verified owner's
        // organization is not refused. That is recorded as deferred in verification.md.
        //
        // The decision for an organization with NO owner: the rule is skipped, so the call is ALLOWED. That
        // is deliberate. With no owner and no resolvable actor there is no person to refuse, and refusing
        // would lock a system organization out of incident handling, which is the one thing these guardrails
        // must never do. The rule only ever refuses a person it can name, created after the cutover, who
        // has not confirmed their address.
        owner,
        actor: null,
        orgCallsLast24h,
        oldestCallInWindowAt: oldest?.createdAt ?? null,
        ...(incidentRuns === undefined ? {} : { incidentRuns }),
        ...(lastIncidentRunAt === undefined ? {} : { lastIncidentRunAt }),
      });
      if (!decision.ok) return { decision };

      const row = await tx.aiUsageEvent.create({
        data: {
          tenantId: input.tenantId,
          kind: input.kind,
          modelId: input.modelId,
          outcome: 'reserved',
          ...(input.incidentId && UUID_SHAPE.test(input.incidentId) ? { incidentId: input.incidentId } : {}),
          ...(input.actorId ? { actorId: input.actorId } : {}),
        },
        select: { id: true },
      });
      return { decision, id: row.id };
    });
  }

  private reservationFor(input: ReserveInput, id: string | null): Reservation {
    if (id === null) return NO_RESERVATION(input.kind);
    const update = async (data: Prisma.AiUsageEventUpdateInput): Promise<void> => {
      try {
        await withTenant(this.prisma, input.tenantId, (tx) => tx.aiUsageEvent.update({ where: { id }, data }));
      } catch (error) {
        // The reservation row already records that the call happened and counts toward every cap, so a
        // failed settle loses detail, never the cap.
        this.logger.warn(`could not settle AI usage row ${id}: ${(error as Error).message}`);
      }
    };
    // A run that timed out is marked failed first, and the engine's own `finally` may settle it a moment
    // later with the tokens it did use. Those late counts are kept, but the outcome stays `error`.
    let failed = false;
    return {
      id,
      kind: input.kind,
      settle: (r) =>
        update({
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          modelCalls: r.modelCalls,
          outcome: failed ? 'error' : r.outcome,
          ...(failed ? {} : { stopReason: r.stopReason ?? null }),
          finishedAt: new Date(),
        }),
      markFailed: (reason) => {
        failed = true;
        return update({ outcome: 'error', ...(reason ? { stopReason: reason.slice(0, 120) } : {}), finishedAt: new Date() });
      },
    };
  }

  /**
   * The ceiling for one run of `kind`, wired to settle `reservation` when the run ends and to wait
   * for a fair share of the Bedrock quota before every request.
   */
  buildBudget(reservation: Reservation, tenantId: string, runDeadlineMs?: number): AgentBudget {
    const agentRun = reservation.kind === 'diagnosis' || reservation.kind === 'chat';
    // When the caller will abandon the run at a deadline, a full Bedrock window is waited out until then
    // (see AiModelLimiter.acquire); without one the wait is capped by AI_BEDROCK_RPM_MAX_WAIT_MS.
    const deadlineAt = runDeadlineMs === undefined ? undefined : Date.now() + runDeadlineMs;
    return {
      maxModelCalls: agentRun ? this.limits.agentMaxModelCalls : STRUCTURED_MAX_MODEL_CALLS,
      // A structured-output call (the learning pass, an architecture read) has NO tool ceiling at all
      // (review M1): the SDK delivers its answer as a tool call, and the old `0` cancelled it. The model
      // call ceiling above is what bounds those calls.
      ...(agentRun ? { maxToolCalls: this.limits.agentMaxToolCalls } : {}),
      maxInputTokens: this.limits.agentMaxInputTokens,
      beforeModelCall: () => this.limiter.acquire(tenantId, this.limits, undefined, undefined, deadlineAt),
      onFinish: (stats) =>
        reservation.settle({
          inputTokens: stats.inputTokens,
          outputTokens: stats.outputTokens,
          modelCalls: stats.modelCalls,
          outcome: stats.stopped ? 'stopped' : 'ok',
          ...(stats.stopped ? { stopReason: stats.stopped.code } : {}),
        }),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Caps that are not model calls
  // ---------------------------------------------------------------------------------------------

  /** Throws when `tenantId` has declared `incidentsPerOrgPerDay` incidents by hand in the last 24 hours. */
  async assertIncidentAllowed(tenantId: string, actorId?: string): Promise<void> {
    // Finding 2: this used to COUNT THE INCIDENTS TABLE, which holds every incident of the organization
    // however it was opened. An alert storm (monitoring webhooks, the demo seed, practice rooms) filled
    // the count and then refused a responder who tried to declare an incident by hand in the middle of
    // that very outage. The incident row has no source column to filter on, so the cap is its own rolling
    // 24 hour window that ONLY this manual path ever feeds: nothing automated can use it up, and the one
    // path a responder needs mid outage can never be starved by an automated one. Redis backed and
    // fail-open, like every SharedRateWindow use; a declaration that then fails for its own reasons has
    // still spent a slot, which is fine at the size of this cap.
    if (await this.window.tryAcquire(`incident-declared:${tenantId}`, this.limits.incidentsPerOrgPerDay, DAY_MS)) return;
    const decision = decideCountCap({ used: this.limits.incidentsPerOrgPerDay, cap: this.limits.incidentsPerOrgPerDay, what: 'incidents declared by hand', per: 'per day' });
    if (decision.ok) return;
    await this.record(tenantId, actorId, 'organization.incident_declared.refused', decision, { cap: this.limits.incidentsPerOrgPerDay });
    throw new AiGuardrailException(decision);
  }

  /** Throws when `tenantId` has sent `invitesPerOrgPerDay` invitations in the last 24 hours. */
  async assertInviteAllowed(tenantId: string, actorId?: string): Promise<void> {
    await this.assertCount(
      tenantId,
      'invitation.sent',
      this.limits.invitesPerOrgPerDay,
      'invitations',
      'per day',
      actorId,
      (tx) => tx.invitation.count({ where: { tenantId, createdAt: { gte: new Date(Date.now() - DAY_MS) } } }),
    );
  }

  /** Throws when one more artifact of `incomingBytes` would pass the organization's count or byte cap. */
  async assertArtifactAllowed(tenantId: string, incomingBytes: number, actorId?: string): Promise<void> {
    // Finding 7. ONE scan of the organization's `artifact.shared` events returns both the count and the
    // bytes (it used to scan twice per upload). The size cast is guarded: `::bigint` on a payload `size`
    // that is not a plain number (a legacy or malformed event) used to THROW, and assertCount treats a
    // throw as "allow", so one bad row silently switched the byte cap off for the whole organization.
    // A size that is not 1 to 15 digits now counts as 0 bytes instead of failing the query.
    //
    // NOT locked, deliberately: a lock would have to be held from this check until the new `artifact.shared`
    // event is appended, which happens in another service after the object store write, and a lock that
    // is released when this transaction ends serialises nothing that matters. So both caps are SOFT:
    // concurrent uploads can overshoot by at most (uploads in flight) x (the per file limit, 5 MiB).
    // If the check itself fails (the database is unreachable) the upload is allowed and the failure is
    // logged at error level, the same fail-open rule as every other check here.
    let usage: { count: number; bytes: number };
    try {
      usage = await withTenant(this.prisma, tenantId, async (tx) => {
        const rows = await tx.$queryRaw<Array<{ n: bigint | number; total: bigint | number }>>`
          SELECT COUNT(*) AS n,
                 COALESCE(SUM(CASE WHEN payload->>'size' ~ '^[0-9]{1,15}$' THEN (payload->>'size')::bigint ELSE 0 END), 0) AS total
            FROM timeline_events
           WHERE tenant_id = ${tenantId}::uuid AND type = 'artifact.shared' AND occurred_at >= ${new Date(Date.now() - DAY_MS)}`;
        return { count: Number(rows[0]?.n ?? 0), bytes: Number(rows[0]?.total ?? 0) };
      });
    } catch (error) {
      this.logger.error(`artifact limit check failed for organization ${tenantId}; allowing the upload: ${(error as Error).message}`);
      return;
    }
    const byCount = decideCountCap({ used: usage.count, cap: this.limits.artifactsMaxPerOrg, what: 'shared files', per: 'per day' });
    // The file about to be added counts against the byte cap: used + incoming must stay within it.
    const byBytes = decideCountCap({ used: usage.bytes + incomingBytes - 1, cap: this.limits.artifactsMaxBytesPerOrg, what: 'bytes of shared files', per: 'per day' });
    const refused = !byCount.ok ? byCount : byBytes;
    if (refused.ok) return;
    await this.record(tenantId, actorId, 'artifact.shared.refused', refused, { count: usage.count, bytes: usage.bytes });
    throw new AiGuardrailException(refused);
  }

  /**
   * Returns a refusal when `tenantId` has built `widgetBuildsPerOrgPerDay` widgets in the last 24 hours,
   * or null. Returns rather than throws, because the widget path reports a failed build as an outcome
   * (`{ ok: false, error }`) that the agent reads and the room shows, not as an HTTP error.
   *
   * Counted in a rolling 24 hour Redis window, not from the database: a widget is a timeline event, not a
   * row, so counting means scanning the organization's events, and builds are frequent. Fail-open on a
   * Redis outage, like every use of SharedRateWindow; the model call that chose the widget is already
   * counted by the diagnosis and chat caps, which are in Postgres.
   */
  async checkWidgetBuild(tenantId: string): Promise<Refusal | null> {
    const admitted = await this.window.tryAcquire(`widget-build:${tenantId}`, this.limits.widgetBuildsPerOrgPerDay, DAY_MS);
    if (admitted) return null;
    const decision = decideCountCap({ used: this.limits.widgetBuildsPerOrgPerDay, cap: this.limits.widgetBuildsPerOrgPerDay, what: 'widget builds', per: 'per day' });
    return decision.ok ? null : decision;
  }

  /** Throws when a person already owns `orgsPerUser` organizations. Pure: the caller counts. */
  assertOrgCreationAllowed(ownedOrganizations: number): void {
    const decision = decideCountCap({ used: ownedOrganizations, cap: this.limits.orgsPerUser, what: 'organizations', per: 'per person', permanent: true });
    if (!decision.ok) throw new AiGuardrailException(decision);
  }

  private async assertCount(
    tenantId: string,
    action: string,
    cap: number,
    what: string,
    per: string,
    actorId: string | undefined,
    count: (tx: Prisma.TransactionClient) => Promise<number>,
  ): Promise<void> {
    let decision: Decision;
    try {
      const used = await withTenant(this.prisma, tenantId, count);
      decision = decideCountCap({ used, cap, what, per });
    } catch (error) {
      this.logger.error(`limit check ${action} failed for organization ${tenantId}; allowing: ${(error as Error).message}`);
      return;
    }
    if (decision.ok) return;
    await this.record(tenantId, actorId, `${action}.refused`, decision, { cap });
    throw new AiGuardrailException(decision);
  }

  // ---------------------------------------------------------------------------------------------
  // Audit and usage
  // ---------------------------------------------------------------------------------------------

  private async auditRefusal(input: ReserveInput, refusal: Refusal): Promise<void> {
    // The global switch is a state, not an event: a refusal per call would flood the audit log for as
    // long as it stays off. The log line below is enough, and the operator turned it off themselves.
    if (refusal.code === 'ai_disabled') return;
    await this.record(input.tenantId, input.actorId, 'ai.call.refused', refusal, { kind: input.kind, ...(input.incidentId ? { incidentId: input.incidentId } : {}) });
  }

  private async record(tenantId: string, actorId: string | undefined, action: string, refusal: Refusal, metadata: Record<string, unknown>): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.record({
        tenantId,
        actorType: actorId ? 'human' : 'system',
        actorId: actorId ?? 'ai-guardrails',
        action,
        targetType: 'ai',
        outcome: 'denied',
        metadata: { code: refusal.code, ...metadata } as Prisma.InputJsonValue,
      });
    } catch (error) {
      this.logger.warn(`could not audit ${action}: ${(error as Error).message}`);
    }
  }

  /**
   * The admin read behind `GET /o/:slug/ai-usage`: resolves the slug (a bare by-slug read 404s under row
   * level security, so it goes through the SECURITY DEFINER resolver), requires an owner or admin of that
   * organization, and returns the report. The slug lookup lives here rather than in the controller, which
   * the repo's `no-controller-slug-lookups` rule requires.
   */
  async usageReportForAdmin(slug: string, userId: string, days: number): Promise<UsageReport> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    if (!this.audit) throw new Error('AuditService is required to read AI usage');
    await requireOrgAdmin(this.prisma, this.audit, tenantId, userId, 'ai.usage.read', 'ai', 'You must be an owner or admin of this organization to read its AI usage');
    return this.usageReport(tenantId, days);
  }

  /**
   * One organization's usage over the last `days` days, by day, kind and model, with an ESTIMATED cost.
   * The estimate uses the price table (built in, or AI_PRICE_TABLE_JSON). It is not billing data.
   */
  async usageReport(tenantId: string, days: number): Promise<UsageReport> {
    const since = new Date(Date.now() - days * DAY_MS);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<
        Array<{ day: Date; kind: string; model_id: string; calls: bigint; model_calls: bigint; input_tokens: bigint; output_tokens: bigint; errors: bigint; stopped: bigint }>
      >`
        SELECT date_trunc('day', created_at) AS day, kind, model_id,
               COUNT(*) AS calls,
               COALESCE(SUM(model_calls), 0) AS model_calls,
               COALESCE(SUM(input_tokens), 0) AS input_tokens,
               COALESCE(SUM(output_tokens), 0) AS output_tokens,
               COUNT(*) FILTER (WHERE outcome = 'error') AS errors,
               COUNT(*) FILTER (WHERE outcome = 'stopped') AS stopped
          FROM ai_usage_events
         WHERE tenant_id = ${tenantId}::uuid AND created_at >= ${since}
         GROUP BY 1, 2, 3
         ORDER BY 1 DESC, 2, 3`,
    );
    const lines = rows.map((r) => {
      const inputTokens = Number(r.input_tokens);
      const outputTokens = Number(r.output_tokens);
      return {
        day: r.day.toISOString().slice(0, 10),
        kind: r.kind,
        modelId: r.model_id,
        calls: Number(r.calls),
        modelCalls: Number(r.model_calls),
        inputTokens,
        outputTokens,
        errors: Number(r.errors),
        stopped: Number(r.stopped),
        estimatedCostUsd: round(estimateCostUsd({ inputTokens, outputTokens }, r.model_id, this.prices)),
      };
    });
    const total = lines.reduce(
      (t, l) => ({ calls: t.calls + l.calls, inputTokens: t.inputTokens + l.inputTokens, outputTokens: t.outputTokens + l.outputTokens, estimatedCostUsd: t.estimatedCostUsd + l.estimatedCostUsd }),
      { calls: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 },
    );
    return {
      days,
      since: since.toISOString(),
      total: { ...total, estimatedCostUsd: round(total.estimatedCostUsd) },
      lines,
      note: 'Estimated cost from list prices, not billing data. Compare with Cost Explorer before relying on it.',
    };
  }
}

export interface UsageReport {
  days: number;
  since: string;
  total: { calls: number; inputTokens: number; outputTokens: number; estimatedCostUsd: number };
  lines: Array<{
    day: string;
    kind: string;
    modelId: string;
    calls: number;
    modelCalls: number;
    inputTokens: number;
    outputTokens: number;
    errors: number;
    stopped: number;
    estimatedCostUsd: number;
  }>;
  note: string;
}

function round(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
