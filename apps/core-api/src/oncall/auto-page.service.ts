// auto-page.service.ts — routing rules and automatic paging
// (specs/20261017-oncall-routing-autopage; the plan's senior design review is
// binding, and the numbers below refer to it; constitution v2.3.4).
//
// One decision per incident, for every outcome. The flow:
//
//   1. An org with no enabled rule is never touched (SC-005): no row, no event.
//   2. The seed must be complete (review 1): the reactor wakes on
//      `severity.proposed` (seq 1 on every ingest path) and re-reads the
//      timeline; with fewer than 2 events, or 3 when the source suggests a
//      category, it waits briefly and otherwise leaves the incident to the
//      backstop, so it never takes the seq the ingest's `category.suggested`
//      is about to use (ingest never 500s because of routing).
//   3. Exclusions (R3, review 12): no alert at seq 0, a demo or practice room,
//      self-monitoring, the vendor pagers and the human-declared sources.
//   4. The rules are evaluated (`evaluateRouting`) against the seq-0 routing
//      facts, never the raw payload.
//   5. The claim (review 5): one `withTenant` transaction holding
//      `pg_advisory_xact_lock(hashtext('autopage:' + tenantId))` checks the
//      incident's decision row, counts the rounds paged in the cap window,
//      inserts the row, and commits. The unique `(tenant_id, incident_id)`
//      makes the reactor and the backstop race-safe.
//   6. The decision is recorded once as the server-only `oncall.routing.decided`
//      (review 16). It carries no contact value.
//   7. A paged decision walks the routed chain itself (review 2): skipped steps
//      are recorded, the first non-empty step is the round (`oncall.resolved`)
//      and is paged through the escalation-page path under the named rule
//      `routing-auto-page` (review 7, 8), so `oncall.escalation.paged` is
//      recorded and the sweep carries on from there.
//
// `AUTO_PAGE_ENABLED=false` (review 10) records `disabled` and sends nothing,
// and a held release is not sent either. Nothing here ever writes to PagerDuty
// or Opsgenie: the routed page is Landfall's own Slack DM or email.
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import {
  buildEscalationChain,
  chainIdentity,
  decideRoutingOutcome,
  escalationSkippedEvent,
  evaluateRouting,
  isRoutingExcludedSource,
  ONCALL_EVENT_TYPES,
  type RoutingAlertFacts,
  type RoutingOutcome,
} from '@landfall/oncall';
import { ROUTING_DECIDED_EVENT, suggestCategoryForSource, type RoutingDecidedPayload, type TimelineEvent } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { isSyntheticTimeline } from '../incidents/incident-events';
import { loadPolicies } from '../native-oncall/native-oncall-data';
import { autoPageAuthority, loadRoutingRules, pagedRoundsSince, toRuleSpec, type AutoPageAuthority } from '../native-oncall/routing-data';
import { OnCallService } from './oncall.service';

const ROUTING_ACTOR = 'routing-auto-page';

/** The backstop looks back this far for incidents nobody routed (FR-012). */
export const BACKSTOP_LOOKBACK_MS = 30 * 60 * 1000;
/** ...and leaves incidents younger than this to the reactor. */
export const BACKSTOP_MIN_AGE_MS = 20 * 1000;
/** How long the reactor waits for an incomplete seed before leaving it to the backstop. */
const SEED_RETRIES = 3;
const SEED_RETRY_MS = 300;

/** One stored decision, as the service reads it back. */
export interface DecisionRow {
  id: string;
  incidentId: string;
  outcome: RoutingOutcome;
  ruleId: string | null;
  rulesVersion: string | null;
  policyRef: string | null;
  providerId: string | null;
  urgency: string | null;
  releaseAt: Date | null;
  pagedAt: Date | null;
  reason: string | null;
}

export type RouteResult =
  | { status: 'no-rules' }
  | { status: 'deferred' }
  | { status: 'existing'; outcome: RoutingOutcome }
  | { status: 'decided'; outcome: RoutingOutcome; reason?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class AutoPageService {
  private readonly logger = new Logger(AutoPageService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly oncall: OnCallService,
  ) {}

  /**
   * Route one incident (reactor or backstop). Never throws for an expected
   * case; a failed page is recorded as `failed`, not raised.
   */
  async route(tenantId: string, slug: string, incidentId: string, via: 'reactor' | 'backstop', now = new Date()): Promise<RouteResult> {
    const rules = await loadRoutingRules(this.prisma, tenantId);
    if (!rules.some((r) => r.enabled)) return { status: 'no-rules' };

    const existing = await this.findDecision(tenantId, incidentId);
    if (existing) {
      await this.ensureApplied(tenantId, slug, existing);
      return { status: 'existing', outcome: existing.outcome };
    }

    let tl = await this.incidents.getTimeline(slug, incidentId);
    const triggeredOf = (events: TimelineEvent[]) => events.find((e) => e.type === 'incident.triggered');
    if (via === 'reactor') {
      for (let attempt = 0; ; attempt++) {
        const t = triggeredOf(tl);
        const source = String(((t?.payload ?? {}) as Record<string, unknown>)['source'] ?? '');
        const need = suggestCategoryForSource(source) ? 3 : 2;
        if (t && tl.length >= need) break;
        if (attempt >= SEED_RETRIES) return { status: 'deferred' };
        await sleep(SEED_RETRY_MS);
        tl = await this.incidents.getTimeline(slug, incidentId);
      }
    }

    const triggered = triggeredOf(tl);
    const tp = (triggered?.payload ?? {}) as Record<string, unknown>;
    const source = String(tp['source'] ?? '');
    const excludedReason = !triggered
      ? 'not-an-alert'
      : isSyntheticTimeline(tl)
        ? 'synthetic'
        : tp['ingest'] === 'sns' || tl.some((e) => e.type === 'selfmon.marked')
          ? 'self-monitoring'
          : isRoutingExcludedSource(source)
            ? `source:${source}`
            : !(await this.oncall.isOpen(slug, incidentId))
              ? 'closed'
              : undefined;

    const facts = factsOf(tp, tl);
    const specs = rules.map(toRuleSpec);
    const evaluation = evaluateRouting(specs, facts, now.toISOString());
    const authority = await autoPageAuthority(this.prisma, tenantId, rules);
    const pre = decideRoutingOutcome({ autoPageEnabled: this.config.autoPageEnabled, excludedReason, evaluation, approved: authority.valid });
    const rule = excludedReason ? null : evaluation.rule;

    const claim = await withTenant(this.prisma, tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`autopage:${tenantId}`}))`;
      const found = await tx.onCallRoutingDecision.findUnique({ where: { tenantId_incidentId: { tenantId, incidentId } } });
      if (found) return { claimed: false as const, row: found };
      let outcome: RoutingOutcome = pre.outcome;
      let reason = pre.reason;
      if (outcome === 'paged') {
        const since = new Date(now.getTime() - this.config.autoPageWindowMinutes * 60_000);
        if ((await pagedRoundsSince(tx, tenantId, since)) >= this.config.autoPageMaxRounds) {
          outcome = 'rate-limited';
          reason = 'rate limit reached';
        }
      }
      const row = await tx.onCallRoutingDecision.create({
        data: {
          tenantId,
          incidentId,
          outcome,
          ruleId: rule?.id ?? null,
          rulesVersion: rule ? authority.rulesVersion : null,
          policyRef: rule?.action.policy.id ?? null,
          providerId: rule?.action.policy.provider ?? null,
          urgency: rule?.action.urgency ?? null,
          releaseAt: outcome === 'held' && evaluation.releaseAt ? new Date(evaluation.releaseAt) : null,
          pagedAt: outcome === 'paged' ? now : null,
          reason: reason ?? null,
        },
      });
      return { claimed: true as const, row };
    });
    const row = claim.row as DecisionRow;
    if (!claim.claimed) {
      await this.ensureApplied(tenantId, slug, row);
      return { status: 'existing', outcome: row.outcome };
    }

    await this.recordDecision(tenantId, slug, row, { ruleName: rule?.name, zone: evaluation.zone });
    if (row.outcome === 'paged') await this.walk(tenantId, slug, row, authority);
    return { status: 'decided', outcome: row.outcome, ...(row.reason ? { reason: row.reason } : {}) };
  }

  /**
   * The backstop (FR-012, review 6), run per tenant from the escalation sweep:
   * recent incidents nobody routed, held decisions whose window has opened,
   * and paged decisions whose record or page did not land (a crash between the
   * claim and the page). Every step is idempotent.
   */
  async backstop(tenantId: string, slug: string, now = new Date()): Promise<void> {
    const rules = await loadRoutingRules(this.prisma, tenantId);
    if (!rules.some((r) => r.enabled)) {
      // Held decisions are still released (and recorded as not approved) when
      // every rule was turned off since; otherwise there is nothing to do.
      await this.releaseHeld(tenantId, slug, now);
      return;
    }
    const from = new Date(now.getTime() - BACKSTOP_LOOKBACK_MS);
    const to = new Date(now.getTime() - BACKSTOP_MIN_AGE_MS);
    const { recent, decided, paged } = await withTenant(this.prisma, tenantId, async (tx) => {
      const recentRows = await tx.incident.findMany({ where: { tenantId, createdAt: { gte: from, lte: to } }, select: { id: true } });
      const ids = recentRows.map((r) => r.id);
      const decidedRows = ids.length
        ? await tx.onCallRoutingDecision.findMany({ where: { tenantId, incidentId: { in: ids } }, select: { incidentId: true } })
        : [];
      const pagedRows = await tx.onCallRoutingDecision.findMany({ where: { tenantId, outcome: 'paged', pagedAt: { gte: from } } });
      return { recent: ids, decided: new Set(decidedRows.map((d) => d.incidentId)), paged: pagedRows };
    });
    for (const incidentId of recent) {
      if (decided.has(incidentId)) continue;
      try {
        await this.route(tenantId, slug, incidentId, 'backstop', now);
      } catch (e) {
        this.logger.error(`routing backstop failed for incident ${incidentId}: ${(e as Error).message}`);
      }
    }
    for (const row of paged) {
      try {
        await this.ensureApplied(tenantId, slug, row as DecisionRow);
      } catch (e) {
        this.logger.error(`routing backstop could not finish incident ${row.incidentId}: ${(e as Error).message}`);
      }
    }
    await this.releaseHeld(tenantId, slug, now);
  }

  /**
   * Held pages whose window has opened (FR-014): sent when the incident is
   * still open, the switch is on, the approval is valid and the cap allows;
   * otherwise the row records why not. Re-checked under the claim lock, so two
   * sweeps release once.
   */
  async releaseHeld(tenantId: string, slug: string, now = new Date()): Promise<void> {
    const due = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallRoutingDecision.findMany({ where: { tenantId, outcome: 'held', releaseAt: { lte: now } }, select: { incidentId: true } }),
    );
    for (const { incidentId } of due) {
      try {
        await this.releaseOne(tenantId, slug, incidentId, now);
      } catch (e) {
        this.logger.error(`held page release failed for incident ${incidentId}: ${(e as Error).message}`);
      }
    }
  }

  private async releaseOne(tenantId: string, slug: string, incidentId: string, now: Date): Promise<void> {
    const open = await this.oncall.isOpen(slug, incidentId);
    const authority = await autoPageAuthority(this.prisma, tenantId);
    const result = await withTenant(this.prisma, tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`autopage:${tenantId}`}))`;
      const row = await tx.onCallRoutingDecision.findUnique({ where: { tenantId_incidentId: { tenantId, incidentId } } });
      if (!row || row.outcome !== 'held' || !row.releaseAt || row.releaseAt > now) return undefined;
      let outcome: RoutingOutcome = 'paged';
      let reason: string | null = null;
      if (!open) {
        outcome = 'held';
        reason = 'incident-closed';
      } else if (!this.config.autoPageEnabled) {
        outcome = 'disabled';
        reason = 'auto-page-disabled';
      } else if (!authority.valid) {
        outcome = 'not-approved';
        reason = authority.reason;
      } else {
        const since = new Date(now.getTime() - this.config.autoPageWindowMinutes * 60_000);
        if ((await pagedRoundsSince(tx, tenantId, since)) >= this.config.autoPageMaxRounds) {
          outcome = 'rate-limited';
          reason = 'rate limit reached';
        }
      }
      return tx.onCallRoutingDecision.update({
        where: { id: row.id },
        data: { outcome, reason, releaseAt: null, pagedAt: outcome === 'paged' ? now : null, ...(outcome === 'paged' && authority.valid ? { rulesVersion: authority.rulesVersion } : {}) },
      });
    });
    if (!result) return;
    const row = result as DecisionRow;
    const rules = await loadRoutingRules(this.prisma, tenantId);
    await this.recordDecision(tenantId, slug, row, { ruleName: rules.find((r) => r.id === row.ruleId)?.name, released: true });
    if (row.outcome === 'paged') await this.walk(tenantId, slug, row, authority);
  }

  /**
   * Finish a decision someone else claimed (or this process claimed and then
   * crashed on): its record, and for a paged one the walk. Idempotent.
   */
  async ensureApplied(tenantId: string, slug: string, row: DecisionRow): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, row.incidentId);
    if (!hasDecided(tl, row.outcome, row.reason ?? undefined)) {
      const rules = await loadRoutingRules(this.prisma, tenantId);
      await this.recordDecision(tenantId, slug, row, { ruleName: rules.find((r) => r.id === row.ruleId)?.name });
    }
    if (row.outcome !== 'paged') return;
    if (walkFinished(tl, row.id)) return;
    await this.walk(tenantId, slug, row, await autoPageAuthority(this.prisma, tenantId));
  }

  /**
   * The paged decision's chain walk (review 2). Records each empty step before
   * the first one with someone on call as `oncall.escalation.skipped`, appends
   * the round's `oncall.resolved` with that step's people, and pages each of
   * them through `sendEscalationPage` under the routing rule. Nobody reachable,
   * or a policy that cannot be read, turns the decision into `failed`.
   */
  private async walk(tenantId: string, slug: string, row: DecisionRow, authority: AutoPageAuthority): Promise<void> {
    if (!this.config.autoPageEnabled || !authority.valid) return; // the switch or the approval moved since the claim
    const provider = row.providerId === 'pagerduty' ? 'pagerduty' : 'native';
    const resolved = row.policyRef
      ? await this.oncall.resolveRoutedEscalationPolicy(slug, { provider, id: row.policyRef }).catch(() => undefined)
      : undefined;
    if (!resolved) return this.fail(tenantId, slug, row, 'policy-unavailable');
    const chain = buildEscalationChain({
      policyRef: resolved.policyRef,
      providerId: resolved.providerId,
      policyLevels: resolved.levels,
      ...(resolved.stableLevels ? { stableLevels: true } : {}),
    });
    const first = chain.levels.find((l) => l.responders.length > 0);
    if (chain.source !== 'provider-policy' || !first) return this.fail(tenantId, slug, row, 'nobody-on-call');
    const chainId = chainIdentity(chain);
    const responders = resolved.stableLevels ? await this.oncall.withReachability(slug, first.responders) : first.responders;
    const seq = await this.oncall.appendRoutedRoundOnce(slug, row.incidentId, { query: routedRoundQuery(row.id), serviceRef: resolved.policyRef, responders });

    for (const level of chain.levels) {
      if (level.level >= first.level) break;
      const at = new Date().toISOString();
      const ev = escalationSkippedEvent(seq, level.level, chain.source, chain.policyRef, chainId, level.skipped?.scheduleIds ?? [], at, chain.providerId, level.skipped?.scheduleNames);
      await this.appendOnce(slug, row.incidentId, ev.type, ev.payload, (e) => {
        const p = (e.payload ?? {}) as Record<string, unknown>;
        return e.type === ONCALL_EVENT_TYPES.escalationSkipped && Number(p['resolutionSeq']) === seq && Number(p['level']) === level.level && p['chainId'] === chainId;
      });
    }

    const results = [];
    for (const responder of responders) {
      results.push(
        await this.oncall
          .sendEscalationPage(slug, row.incidentId, {
            responder,
            level: first.level,
            resolutionSeq: seq,
            chainSource: chain.source,
            policyRef: chain.policyRef,
            providerId: chain.providerId,
            approvedByUserId: authority.approvedByUserId,
            standingApprovalVersion: '',
            routing: { rulesVersion: authority.rulesVersion },
          })
          .catch((e: Error) => ({ status: 'failed' as const, messageId: '', reason: e.message })),
      );
    }
    if (results.some((r) => r.status === 'sent' || r.status === 'drafted-only')) return;
    const reason = results.every((r) => r.reason === 'unreachable') ? 'unreachable' : (results[0]?.reason ?? 'send-failed');
    await this.fail(tenantId, slug, row, reason);
  }

  /** Turn a paged decision into `failed` with its reason, and say so in the room. */
  private async fail(tenantId: string, slug: string, row: DecisionRow, reason: string): Promise<void> {
    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallRoutingDecision.update({ where: { id: row.id }, data: { outcome: 'failed', reason } }),
    );
    const rules = await loadRoutingRules(this.prisma, tenantId);
    await this.recordDecision(tenantId, slug, updated as DecisionRow, { ruleName: rules.find((r) => r.id === row.ruleId)?.name });
  }

  /** Append `oncall.routing.decided` once per (outcome, reason). */
  private async recordDecision(
    tenantId: string,
    slug: string,
    row: DecisionRow,
    extra: { ruleName?: string; zone?: string; released?: boolean },
  ): Promise<void> {
    const policyName =
      row.providerId === 'native' && row.policyRef ? (await loadPolicies(this.prisma, tenantId, [row.policyRef])).get(row.policyRef)?.name : undefined;
    const zone = extra.zone ?? (row.outcome === 'held' && row.ruleId ? (await loadRoutingRules(this.prisma, tenantId)).find((r) => r.id === row.ruleId)?.supportHours?.zone : undefined);
    const payload: RoutingDecidedPayload = {
      outcome: row.outcome,
      ...(row.ruleId ? { ruleId: row.ruleId } : {}),
      ...(extra.ruleName ? { ruleName: extra.ruleName } : {}),
      ...(row.rulesVersion ? { rulesVersion: row.rulesVersion } : {}),
      ...(row.policyRef ? { policyRef: row.policyRef } : {}),
      ...(policyName ? { policyName } : {}),
      ...(row.providerId ? { providerId: row.providerId } : {}),
      ...(row.urgency === 'high' || row.urgency === 'low' || row.urgency === 'dynamic' ? { urgency: row.urgency } : {}),
      ...(row.outcome === 'held' && row.releaseAt ? { releaseAt: row.releaseAt.toISOString(), ...(zone ? { zone } : {}) } : {}),
      ...(row.reason ? { reason: row.reason } : {}),
    };
    await this.appendOnce(slug, row.incidentId, ROUTING_DECIDED_EVENT, payload as Record<string, unknown>, (e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      return e.type === ROUTING_DECIDED_EVENT && p['outcome'] === row.outcome && (p['reason'] ?? null) === (row.reason ?? null);
    });
  }

  /** Append unless an event matching `exists` is already there, re-checked inside the conflict loop. */
  private async appendOnce(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, exists: (e: TimelineEvent) => boolean): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (tl.some(exists)) return;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, ROUTING_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException(`could not append ${type} after retries`);
  }

  private async findDecision(tenantId: string, incidentId: string): Promise<DecisionRow | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallRoutingDecision.findUnique({ where: { tenantId_incidentId: { tenantId, incidentId } } }),
    );
    return (row as DecisionRow | null) ?? null;
  }

  // ---- what the escalation sweep reads (review 3, 9) ----

  /** The routed policy of each incident whose decision is `paged`. */
  async routedPolicies(tenantId: string, incidentIds: string[]): Promise<Map<string, { provider: 'native' | 'pagerduty'; id: string }>> {
    if (incidentIds.length === 0) return new Map();
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallRoutingDecision.findMany({ where: { tenantId, incidentId: { in: incidentIds }, outcome: 'paged' }, select: { incidentId: true, policyRef: true, providerId: true } }),
    );
    return new Map(
      rows
        .filter((r) => r.policyRef)
        .map((r) => [r.incidentId, { provider: r.providerId === 'pagerduty' ? ('pagerduty' as const) : ('native' as const), id: r.policyRef! }]),
    );
  }

  /** The authority for a routed chain's later steps: the auto-page approval, and the switch. */
  async routedAuthority(tenantId: string): Promise<AutoPageAuthority & { enabled: boolean }> {
    return { ...(await autoPageAuthority(this.prisma, tenantId)), enabled: this.config.autoPageEnabled };
  }
}

/** The `query` the routed round's `oncall.resolved` carries: names the decision, never a person. */
export function routedRoundQuery(decisionId: string): string {
  return `routing:${decisionId}`;
}

/** The routing facts from the seq-0 alert (review 4), with the proposal as the
 * severity when an older payload carries none, and the source's category. */
export function factsOf(triggered: Record<string, unknown>, tl: readonly TimelineEvent[]): RoutingAlertFacts {
  const routing = (triggered['routing'] ?? {}) as { severity?: unknown; state?: unknown; tags?: unknown };
  const proposed = tl.find((e) => e.type === 'severity.proposed');
  const severity = typeof routing.severity === 'string' ? routing.severity : String(((proposed?.payload ?? {}) as Record<string, unknown>)['severity'] ?? '') || undefined;
  const source = String(triggered['source'] ?? '');
  const entity = (triggered['entity'] ?? {}) as { id?: unknown };
  const suggested = tl.find((e) => e.type === 'category.suggested');
  const category = String(((suggested?.payload ?? {}) as Record<string, unknown>)['category'] ?? '') || suggestCategoryForSource(source) || undefined;
  const tags = routing.tags && typeof routing.tags === 'object' ? (routing.tags as Record<string, string>) : undefined;
  return {
    source,
    ...(severity ? { severity } : {}),
    ...(category ? { category } : {}),
    ...(typeof entity.id === 'string' && entity.id ? { entityId: entity.id } : {}),
    ...(typeof routing.state === 'string' ? { state: routing.state } : {}),
    ...(tags ? { tags } : {}),
  };
}

function hasDecided(tl: readonly TimelineEvent[], outcome: string, reason?: string): boolean {
  return tl.some((e) => {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    return e.type === ROUTING_DECIDED_EVENT && p['outcome'] === outcome && (p['reason'] ?? null) === (reason ?? null);
  });
}

/** Whether a paged decision's walk landed: its round, and a page recorded on it
 * (or the decision turned failed, which `ensureApplied` never reaches). */
function walkFinished(tl: readonly TimelineEvent[], decisionId: string): boolean {
  const round = tl.find((e) => e.type === ONCALL_EVENT_TYPES.resolved && ((e.payload ?? {}) as Record<string, unknown>)['query'] === routedRoundQuery(decisionId));
  if (!round) return false;
  const seq = Number(((round.payload ?? {}) as Record<string, unknown>)['lookupSeq'] ?? round.seq);
  return tl.some((e) => e.type === ONCALL_EVENT_TYPES.escalationPaged && Number(((e.payload ?? {}) as Record<string, unknown>)['resolutionSeq']) === seq);
}
