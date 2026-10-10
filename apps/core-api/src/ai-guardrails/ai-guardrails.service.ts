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

/** Structured-output calls (the learning pass, an architecture read) may retry a malformed answer a few times. */
const STRUCTURED_MAX_MODEL_CALLS = 6;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReserveInput {
  tenantId: string;
  kind: AiCallKind;
  modelId: string;
  /** The incident the call is about, for the per-incident diagnosis cap. */
  incidentId?: string;
  /** Who asked, when a person did. Recorded in the ledger and the audit entry; never used to look a user up. */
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

  onModuleInit(): void {
    const problems = aiLimitProblems(this.config.aiLimitEnv);
    if (problems.length > 0) {
      this.logger.warn(`AI limits: these values could not be read, so the safe defaults are in use: ${problems.join(', ')}`);
    }
    this.logger.log(
      `AI guardrails: AI ${this.limits.enabled ? 'on' : 'OFF (AI_ENABLED)'}, verified email required for accounts created since ${
        this.limits.requireVerifiedEmailSince?.toISOString() ?? '(rule off)'
      }`,
    );
  }

  // ---------------------------------------------------------------------------------------------
  // Model calls
  // ---------------------------------------------------------------------------------------------

  /**
   * Allows or refuses one model call and, when allowed, writes its ledger row. Throws
   * AiGuardrailException on a refusal; any other error fails open (see the header).
   */
  async reserve(input: ReserveInput): Promise<Reservation> {
    // The kill switch needs no database at all, so it answers even if the ledger is unreachable.
    if (!this.limits.enabled) {
      const refusal = decideModelCall({
        limits: this.limits,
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
      this.logger.error(
        `AI guardrail check failed for ${input.kind} in organization ${input.tenantId}; allowing the call: ${(error as Error).message}`,
      );
      return NO_RESERVATION(input.kind);
    }

    if (!outcome.decision.ok) {
      await this.auditRefusal(input, outcome.decision);
      throw new AiGuardrailException(outcome.decision);
    }
    return this.reservationFor(input, outcome.id ?? null);
  }

  /**
   * Like `reserve`, but a refusal returns null instead of throwing. For a call site whose contract is
   * "degrade quietly" (an embedding returns null when it cannot embed).
   */
  async tryReserve(input: ReserveInput): Promise<Reservation | null> {
    try {
      return await this.reserve(input);
    } catch (error) {
      if (error instanceof AiGuardrailException) return null;
      throw error;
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
      const windowWhere = { tenantId: input.tenantId, kind: input.kind, createdAt: { gte: since } };
      const orgCallsLast24h = await tx.aiUsageEvent.count({ where: windowWhere });
      const oldest =
        orgCallsLast24h > 0
          ? await tx.aiUsageEvent.findFirst({ where: windowWhere, orderBy: { createdAt: 'asc' }, select: { createdAt: true } })
          : null;

      let incidentRuns: number | undefined;
      let lastIncidentRunAt: Date | null | undefined;
      if (input.kind === 'diagnosis' && input.incidentId) {
        const incidentWhere = { tenantId: input.tenantId, kind: 'diagnosis', incidentId: input.incidentId };
        incidentRuns = await tx.aiUsageEvent.count({ where: incidentWhere });
        const last = incidentRuns > 0 ? await tx.aiUsageEvent.findFirst({ where: incidentWhere, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }) : null;
        lastIncidentRunAt = last?.createdAt ?? null;
      }

      const decision = decideModelCall({
        limits: this.limits,
        kind: input.kind,
        now,
        orgAiDisabled: org?.aiDisabledAt != null,
        // The ORGANIZATION'S OWNER is the account checked, never the acting person. The session
        // subject is not reliably a User.id (MeService.findUser's own history: conflating them was a
        // security bug), and the owner check is the one that closes the abuse path anyway: a bot
        // registers, creates an organization, and everything after runs under that organization,
        // webhook-launched runs and the background learning pass included.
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
  buildBudget(reservation: Reservation, tenantId: string): AgentBudget {
    const agentRun = reservation.kind === 'diagnosis' || reservation.kind === 'chat';
    return {
      maxModelCalls: agentRun ? this.limits.agentMaxModelCalls : STRUCTURED_MAX_MODEL_CALLS,
      maxToolCalls: agentRun ? this.limits.agentMaxToolCalls : 0,
      maxInputTokens: this.limits.agentMaxInputTokens,
      beforeModelCall: () => this.limiter.acquire(tenantId, this.limits),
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
    await this.assertCount(
      tenantId,
      'organization.incident_declared',
      this.limits.incidentsPerOrgPerDay,
      'incidents declared by hand',
      'per day',
      actorId,
      (tx) => tx.incident.count({ where: { tenantId, createdAt: { gte: new Date(Date.now() - DAY_MS) } } }),
    );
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
    await this.assertCount(
      tenantId,
      'artifact.shared',
      this.limits.artifactsMaxPerOrg,
      'shared files',
      'per organization',
      actorId,
      (tx) => tx.timelineEvent.count({ where: { tenantId, type: 'artifact.shared' } }),
    );
    await this.assertCount(
      tenantId,
      'artifact.shared',
      this.limits.artifactsMaxBytesPerOrg,
      'bytes of shared files',
      'per organization',
      actorId,
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ total: bigint | number | null }>>`
          SELECT COALESCE(SUM((payload->>'size')::bigint), 0) AS total
            FROM timeline_events
           WHERE tenant_id = ${tenantId}::uuid AND type = 'artifact.shared'`;
        // The file about to be added counts against the byte cap, so compare used + incoming below.
        return Number(rows[0]?.total ?? 0) + incomingBytes - 1;
      },
    );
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
    const decision = decideCountCap({ used: ownedOrganizations, cap: this.limits.orgsPerUser, what: 'organizations', per: 'per person' });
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
