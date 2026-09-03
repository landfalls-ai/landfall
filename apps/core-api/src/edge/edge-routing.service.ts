// edge-routing.service.ts — where the relevance router is actually run
// (Landfall Edge T088/T089/T094; `contracts/control-plane.md` §5,
// `data-model.md` §9, FR-015–FR-023).
//
// A sibling of `room-state.port.ts`, and NOT behind the `ContextDriver` port.
// `room-state.port.ts:69-70` is binding on that point: *"ranking/policy stays in
// core-api, a driver supplies primitives, not meaning."* Deciding at what
// urgency an update should reach a human is the most policy-shaped judgment this
// feature makes, and a driver that could answer it differently would be a second
// opinion about who gets interrupted.
//
// ── THE DIVISION OF LABOUR, WHICH IS THE WHOLE DESIGN ───────────────────────
//
//   `libs/context-frame/src/route.ts`  — decides, purely, with `now` injected.
//   THIS FILE                          — reads the timeline, resolves the REAL
//                                        gate, folds the spend, appends the
//                                        consequence, publishes.
//   `apps/edge/.../delivery/surface.ts` — decides only WHEN to surface it.
//
// That is the truth/politeness split `libs/vetting/src/divergence.ts:31-42`
// already ships, and it is why Edge never re-decides relevance
// (`contracts/acp-extension.md` §2).
//
// ── THREE THINGS THIS FILE FAILS CLOSED ON ─────────────────────────────────
//
//   1. THE BUDGET (T089). If the read backing the interrupt-spend fold is behind
//      the event being routed, the budget is UNKNOWN — and an unknown budget is
//      not an empty one. The router demotes to `next-turn`. This is deliberately
//      the OPPOSITE of `RedisThrottlerStorage`'s documented fail-open, which is
//      exactly why that mechanism was rejected for this budget
//      (`data-model.md` §9). A rate limiter that fails open lets some extra
//      requests through; an interrupt budget that fails open lets an outage
//      interrupt six people without limit.
//   2. THE SPEND ITSELF. If appending `edge.interrupt.delivered` fails, the
//      interruption is NOT sent — it is demoted. An interrupt delivered without
//      a durable spend is a budget that silently does not exist.
//   3. ATTRIBUTION (FR-022). An entry whose attribution cannot be resolved is
//      DROPPED, not sent unattributed — `contracts/acp-extension.md` §2's rule,
//      verbatim. An update reaching an agent without saying who produced it is an
//      update that agent can report as its own discovery.
import { Injectable, Logger } from '@nestjs/common';
import {
  EDGE_INTERRUPT_DELIVERED,
  resolveRetractionDeliveryMode,
  type Attribution,
  type IncidentDelivery,
  type RetractionDeliveryMode,
  type RoutingDecision,
  type TimelineEvent,
} from '@landfall/contracts';
import {
  defaultInterruptPolicy,
  mergeInterruptPolicy,
  routeEvent,
  toClaimLikes,
  type FrameEvent,
  type InterruptPolicy,
  type MainContextEntry,
  type RouteParticipant,
  type RoomRoutingContext,
} from '@landfall/context-frame';
import { heldLines, ruledOutLineKeys, type EdgeTimelineEvent } from '@landfall/edge-consolidation';
import { classifyClaims } from '@landfall/mcp-gateway';
import {
  DEFAULT_POLICY,
  GOVERNANCE_EVENT_TYPES,
  projectAttention,
  projectClaims,
  projectGovernance,
  type ActorRef,
  type ContextItem,
  type VettingEvent,
} from '@landfall/vetting';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { setActiveSpanAttribute, withSpan } from '@landfall/observability';

import {
  measureDuplicateInvestigation,
  rollUpInterrupts,
  type EdgeRoutingReport,
} from './edge-routing.report';
import { IncidentsService } from '../incidents/incidents.service';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { agentVisible, type SeqRow, type ViewerRef } from '../vetting/context-filter';
import { toRosterInput, toVettingEvents } from '../vetting/governance.service';
import { projectState } from '../incidents/incident-events';
import { RealtimePublisher, type AddressedRouter } from '../realtime/realtime.publisher';
import { JoinedHumansService, type JoinedHuman } from './joined-humans.service';

/** What happened to one (event, participant) pair. Returned so a caller — and,
 * more importantly, a test — can assert the whole fan-out rather than only what
 * a socket happened to receive. */
export interface DeliveryOutcome {
  voterKey: string;
  humanActorId: string;
  decision: RoutingDecision;
  /** True when an `incident.delivery` was emitted. `available-on-read` and
   * `suppressed` are deliberately silent — see {@link EdgeRoutingService.route}. */
  published: boolean;
  /** Set when the entry was dropped rather than delivered. FR-022's only drop. */
  droppedReason?: 'unattributable';
}

/** Retry budget for the spend append, matching `LineClaimsService`'s six. */
const MAX_SPEND_ATTEMPTS = 6;

/**
 * Main-Context Governance FR-021: what the retraction rule and the delivery
 * envelope need about the room's main context, projected ONCE per routed
 * event from the FULL timeline (see {@link EdgeRoutingService.mainContext}).
 */
interface MainContextFold {
  /** `anchorSeq` → the ladder's entry shape. */
  entries: ReadonlyMap<number, MainContextEntry>;
  /** `anchorSeq` → the projected item, for the removal trail on the wire. */
  items: ReadonlyMap<number, ContextItem>;
}

/**
 * Event types that must NEVER be routed.
 *
 * ⚠️ `edge.interrupt.delivered` IS ON THIS LIST BECAUSE OF A REAL LOOP, NOT FOR
 * TIDINESS. Spending an interrupt APPENDS one, every append reaches
 * `publishIncidentEvent`, and every such append would therefore route — spending
 * another interrupt, appending another event, forever. It is also the right
 * answer independently: the record of an interruption is bookkeeping, and
 * interrupting somebody to tell them they were interrupted is absurd.
 */
const UNROUTABLE_TYPES: ReadonlySet<string> = new Set<string>([
  EDGE_INTERRUPT_DELIVERED,
  // `governance.pulled` records that an agent RECEIVED context: bookkeeping, never routed (FR-018).
  GOVERNANCE_EVENT_TYPES.pulled,
]);

@Injectable()
export class EdgeRoutingService implements AddressedRouter {
  private readonly logger = new Logger(EdgeRoutingService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly gate: AdmissionGateService,
    private readonly joinedHumans: JoinedHumansService,
    private readonly publisher: RealtimePublisher,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {
    // The publisher stays a dependency-free leaf, so the router binds itself IN
    // — the same pattern `RealtimeVettingFilter` uses, and the gateway before
    // it. Injecting this service into the publisher instead would close the
    // cycle publisher→edge→incidents→publisher.
    publisher.bindAddressedRouter(this);
  }

  /**
   * {@link AddressedRouter} — called by the publisher after EVERY committed
   * append, which is the only place that sees them all. `routeAppended` resolves
   * the slug the gate and the spend need; {@link route} is the slug-keyed entry
   * a test or a controller uses directly.
   */
  async routeAppended(tenantId: string, incidentId: string, event: TimelineEvent): Promise<void> {
    if (UNROUTABLE_TYPES.has(event.type ?? '')) return;
    const slug = await this.slugFor(tenantId);
    if (!slug) return;
    await this.route(slug, incidentId, event);
  }

  /** The workspace slug for a tenant id. Read through `withTenant` because dev
   * runs as `landfall_app` with FORCE RLS, where a bare organization read
   * matches zero rows — the #1166 correction, applied the same way
   * `realtime.gateway.ts` applies it for the org-pin lookup. */
  private async slugFor(tenantId: string): Promise<string | undefined> {
    try {
      const org = await withTenant(this.prisma, tenantId, (tx) =>
        tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }),
      );
      return org?.slug;
    } catch {
      return undefined;
    }
  }

  /**
   * Route ONE newly-appended event to every currently-joined human.
   *
   * ⚠️ TENANCY IS RESOLVED EXACTLY ONCE (research.md R9), and everything below
   * reads through that one scope. A method that re-resolved a slug per
   * participant would be six lookups and six chances to disagree.
   *
   * ⚠️ ROUTED ONLY TO HUMANS WHOSE HEARTBEAT LEASE IS LIVE — `roster.denominator`,
   * the SAME set FR-030's quorum counts and T220's claim release keys off. One
   * liveness mechanism, now three consequences, and still one threshold. The
   * reason it matters HERE is the budget: an interruption spent on a laptop that
   * is asleep is an interruption that never reached anybody, and SC-004 is a
   * promise about what an investigator experienced, not about what was emitted.
   * An absent investigator loses nothing — they hydrate the mirror on return and
   * the entry is there at `available-on-read`, which is that tier's definition.
   */
  async route(slug: string, incidentId: string, event: TimelineEvent): Promise<DeliveryOutcome[]> {
    // T218 — the routing decision path is the one place in this feature where
    // "why did/didn't I get interrupted" is decided, and it is the question
    // support will actually be asked. `withSpan` rather than a bare
    // `getTracer()` because it is what `incidents.service.ts` already uses and
    // it ends the span on the throw path too.
    //
    // ⚠️ IDENTIFIERS AND CLASSIFICATIONS ONLY — never a payload, never a
    // command, never a summary. T164's rule for the guardrail journal applies
    // identically to telemetry: a span is an export to a system with a
    // different retention policy and a different audience from the timeline,
    // and an incident payload arriving there is a redaction boundary crossed
    // sideways. `event.type` is a schema-fixed enum-like string, not content.
    return withSpan('edge.route', () => this.routeImpl(slug, incidentId, event), {
      'incident.id': incidentId,
      'edge.event.type': event.type ?? 'unknown',
      'edge.event.seq': event.seq ?? -1,
    });
  }

  private async routeImpl(
    slug: string,
    incidentId: string,
    event: TimelineEvent,
  ): Promise<DeliveryOutcome[]> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const tenantId = await this.incidents.resolveTenantId(slug);

    let read: TimelineEvent[];
    try {
      read = (await this.incidents.getTimelineByTenant(tenantId, incidentId)) as TimelineEvent[];
    } catch (error) {
      // Nothing is delivered on a failed read, and nothing is guessed. A
      // delivery decided against a timeline we could not read would be a tier
      // and an attribution invented from the one event in hand.
      this.logger.warn(
        `routing: timeline read failed for ${incidentId}; no delivery decided: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return [];
    }

    // ⚠️ STALENESS, MEASURED RATHER THAN ASSUMED (T089), AND MEASURED AGAINST
    // SOMETHING THE READ CANNOT ARGUE WITH: the event handed to us is COMMITTED
    // — the publisher only ever calls this after an append returned. If the read
    // does not contain it, the read is BEHIND (a replica that has not caught up,
    // a read that raced the append), and a spend fold computed from it can be
    // missing recent interruptions. That is the "or is stale" half of the
    // fail-closed rule, and it is checkable — unlike a wall-clock guess at how
    // fresh a read is.
    //
    // ⚠️ THE COMMITTED EVENT IS ADDED BACK, RATHER THAN THE WHOLE DELIVERY BEING
    // ABANDONED, and the distinction is the one this branch exists for. Treating
    // a stale read as "the event is not visible to anybody" would silently drop
    // the delivery — quiet, but also wrong, and it would make the fail-closed
    // DEMOTION below unreachable, which is the shape of a safety branch that
    // type-checks and never runs. The union still goes through
    // quarantine-then-admission below, so §4.1 is intact.
    const headSeq = read.reduce((max, e) => Math.max(max, e.seq ?? -1), -1);
    const budgetUnknown = typeof event.seq === 'number' && headSeq < event.seq;
    const timeline = budgetUnknown ? [...read, event] : read;

    const gate = await this.gate.effectiveGate(slug);
    const roster = this.joinedHumans.foldRoster(timeline, nowMs);
    // FR-021: projected from the FULL timeline, not a participant's visible
    // set — `agentVisible` drops both the quarantined item and every
    // `governance.pulled` row, and the retraction rule needs exactly those.
    const mainContext = this.mainContext(timeline, gate, roster, nowIso);
    // ⚠️ ADDRESSED DELIVERY IS FOR PARTICIPANTS WITH AN ATTACHED AGENT SESSION,
    // AND THAT NARROWING IS A DECISION RATHER THAN AN OMISSION.
    //
    // FR-016's two loud tiers are agent-session concepts: `next-turn` means "on
    // the next `session/prompt`" and `interrupt` means "into the running turn".
    // A web-only investigator has neither — they are LOOKING AT THE ROOM, which
    // is `available-on-read` by construction and is exactly the `incident.event`
    // broadcast they already receive unchanged. It is also who CAN receive one:
    // `realtime.gateway.ts` joins the addressed room for EDGE-scoped sockets
    // only (T091), so routing to anybody else would spend an interrupt budget on
    // a delivery with no subscriber — and FR-020's ceiling would then be
    // consumed by people who never experienced an interruption.
    const edgeJoined = new Set<string>();
    for (const e of timeline) {
      if (e.type !== 'edge.participant.joined') continue;
      const human = (e.payload ?? {})['humanActorId'];
      if (typeof human === 'string' && human) edgeJoined.add(human);
    }
    const recipients = roster.denominator.filter((h) => edgeJoined.has(h.humanActorId));
    setActiveSpanAttribute('edge.route.recipients', recipients.length);
    setActiveSpanAttribute('edge.route.budget_unknown', budgetUnknown);
    if (recipients.length === 0) return [];

    const policy = await this.policyFor(tenantId);
    const outcomes: DeliveryOutcome[] = [];

    for (const human of recipients) {
      outcomes.push(
        await this.routeToOne(
          { tenantId, slug, incidentId },
          event,
          human,
          roster.members,
          timeline,
          gate,
          policy,
          mainContext,
          budgetUnknown,
          nowMs,
          nowIso,
        ),
      );
    }

    // ⚠️ T218's "interrupts delivered vs DEMOTED" counter lives HERE and not on
    // the durable timeline, because a demotion appends nothing. Only a delivered
    // interrupt writes `edge.interrupt.delivered`; a suppression, an
    // `available-on-read`, an unattributable drop and a spend-failure demotion
    // are all invisible to any fold over events. That asymmetry is correct —
    // the timeline records what HAPPENED to the room, not what the router
    // considered — but it means the ratio SC-004/SC-005 are tuned by is only
    // observable from the decision path itself. Recorded per-decision on this
    // span so it aggregates in the trace backend, alongside the durable rollup
    // `report()` builds from the other side.
    for (const tier of ['interrupt', 'next-turn', 'available-on-read', 'suppressed'] as const) {
      const n = outcomes.filter((o) => o.decision.tier === tier).length;
      if (n > 0) setActiveSpanAttribute(`edge.route.tier.${tier}`, n);
    }
    const dropped = outcomes.filter((o) => o.droppedReason).length;
    if (dropped > 0) setActiveSpanAttribute('edge.route.dropped_unattributable', dropped);
    return outcomes;
  }

  /**
   * The measurement surface behind SC-004, SC-005 and SC-006 (T211/T212).
   *
   * ⚠️ A READ, AND ONLY A READ. It appends nothing, decides nothing and is on
   * no delivery path — a criterion's measurement that could change the thing it
   * measures is not a measurement. `route()` never calls this.
   *
   * ⚠️ IT IS DELIBERATELY NOT A CONTROLLER ROUTE. What it produces is
   * `humanActorId`-keyed pilot data for evaluating this feature, not something
   * a room member reads about their colleagues, and adding an HTTP surface
   * would be a write path's worth of authorization design for a consumer that
   * does not exist yet. The whole point of putting it here is that it is a fold
   * over the durable timeline, so a pilot can run it against a CLOSED incident
   * months later and get the same answer — see `edge-routing.report.ts`'s
   * header. Wire a route to it when there is a reader, with the tenancy and
   * role checks that reader needs.
   */
  async report(slug: string, incidentId: string): Promise<EdgeRoutingReport> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const timeline = (await this.incidents.getTimelineByTenant(
      tenantId,
      incidentId,
    )) as TimelineEvent[];
    return {
      incidentId,
      computedAt: new Date().toISOString(),
      interrupts: rollUpInterrupts(timeline, (await this.policyFor(tenantId)).maxInterruptsPerParticipant),
      duplicateInvestigation: measureDuplicateInvestigation(timeline),
    };
  }

  /**
   * The interrupt policy for this incident: FR-020's ceiling and FR-021's
   * retraction delivery mode.
   *
   * The per-incident CEILING override has no storage yet — there is no admin
   * surface and no column for it, and inventing one here would be a write path
   * with no reader. So this returns the shipped default THROUGH
   * `mergeInterruptPolicy` rather than around it: the merge and its structural
   * cap are on the decision path from day one, so the day a stored override
   * arrives it is one argument, not a new code path that has never been
   * exercised.
   *
   * The RETRACTION MODE is the first stored override to arrive, and it is an
   * organization column (`organizations.retraction_delivery_mode`,
   * `contracts/governance-settings.md`). It is read here through `withTenant`
   * rather than via `OrganizationsService.getRetractionDeliveryMode` because
   * importing `OrganizationsModule` into `EdgeModule` closes a module cycle
   * (`EdgeModule → OrganizationsModule → DemoModule → DiagnosisModule →
   * VettingModule → EdgeModule`) of exactly the shape this module's own header
   * warns takes the whole app graph down and is only caught by the integration
   * suite. Same one-line read, same `withTenant` idiom as `slugFor` above.
   *
   * Fails QUIET, not open: an unreadable column yields the shipped default
   * (`urgency-routing`), which is the ladder's own judgment — never the loud
   * `always-interrupt`.
   */
  private async policyFor(tenantId: string, override?: Partial<InterruptPolicy>): Promise<InterruptPolicy> {
    const retractionMode = await this.retractionModeFor(tenantId);
    return mergeInterruptPolicy(defaultInterruptPolicy(), { ...override, retractionMode });
  }

  private async retractionModeFor(tenantId: string): Promise<RetractionDeliveryMode> {
    try {
      const org = await withTenant(this.prisma, tenantId, (tx) =>
        tx.organization.findUnique({ where: { id: tenantId }, select: { retractionDeliveryMode: true } }),
      );
      return resolveRetractionDeliveryMode(org?.retractionDeliveryMode);
    } catch (error) {
      this.logger.warn(
        `routing: retraction delivery mode unreadable for tenant ${tenantId}; using the default: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return resolveRetractionDeliveryMode(undefined);
    }
  }

  /**
   * FR-021's main-context fold: `projectGovernance` over the FULL timeline,
   * with the same gate and roster the governance view itself passes
   * (`governance.service.ts`), so "what is in the main context" is one answer.
   * Only items that ENTERED (have an `entry`) are keyed — a waiting item was
   * never pulled as main context and has nothing to be retracted from.
   *
   * ⚠️ AGENT CONTRIBUTOR KEYS ARE EXPANDED TO THEIR OWNING HUMAN. A finding an
   * agent staged keys its author as `agent:<agentInstanceId>`; the participant
   * the ladder routes to is the HUMAN. Every `edge.participant.joined` binds an
   * instance to its human, so `agent:<instance>` is mapped onto
   * `human:<owner>` here — "my agent authored it" is "I contributed to it" for
   * FR-021's dependency test, and the ladder never has to know instance ids.
   */
  private mainContext(
    timeline: readonly TimelineEvent[],
    gate: Awaited<ReturnType<AdmissionGateService['effectiveGate']>>,
    roster: ReturnType<JoinedHumansService['foldRoster']>,
    nowIso: string,
  ): MainContextFold {
    const projection = projectGovernance(toVettingEvents(timeline), {
      gate: {
        mode: gate.mode,
        ...(gate.policy ? { policy: gate.policy } : {}),
        ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      },
      roster: toRosterInput(roster),
      now: nowIso,
    });

    const ownerOfAgent = new Map<string, string>();
    for (const e of timeline) {
      if (e.type !== 'edge.participant.joined') continue;
      const p = (e.payload ?? {}) as Record<string, unknown>;
      if (typeof p.agentInstanceId === 'string' && p.agentInstanceId && typeof p.humanActorId === 'string' && p.humanActorId) {
        ownerOfAgent.set(p.agentInstanceId, p.humanActorId);
      }
    }

    const entries = new Map<number, MainContextEntry>();
    const items = new Map<number, ContextItem>();
    for (const item of projection.items) {
      if (!item.entry) continue;
      const contributors = new Set<string>(item.contributorKeys);
      for (const key of item.contributorKeys) {
        if (!key.startsWith('agent:')) continue;
        const owner = ownerOfAgent.get(key.slice('agent:'.length));
        if (owner) contributors.add(`human:${owner}`);
      }
      entries.set(item.anchorSeq, {
        enteredAtSeq: item.entry.atSeq,
        ...(item.subject ? { subject: item.subject } : {}),
        contributors,
        kind: item.kind,
        statement: item.statement,
      });
      items.set(item.anchorSeq, item);
    }
    return { entries, items };
  }

  /**
   * FR-021's "had pulled": the highest `throughSeq` any of this human's agent
   * sessions recorded in a `governance.pulled` row, across ALL their agents.
   * Folded from the FULL timeline — `agentVisible` strips pull rows as
   * bookkeeping. `undefined` when no session of theirs ever pulled.
   */
  private pulledThroughSeq(timeline: readonly TimelineEvent[], humanActorId: string): number | undefined {
    let max: number | undefined;
    for (const e of timeline) {
      if (e.type !== GOVERNANCE_EVENT_TYPES.pulled) continue;
      const p = (e.payload ?? {}) as Record<string, unknown>;
      if (p.humanActorId !== humanActorId) continue;
      const through = typeof p.throughSeq === 'number' && Number.isFinite(p.throughSeq) ? p.throughSeq : undefined;
      if (through === undefined) continue;
      if (max === undefined || through > max) max = through;
    }
    return max;
  }

  /**
   * One (event, participant) decision, in its own span (T218).
   *
   * ⚠️ THE SPAN IS PER PARTICIPANT AND NOT PER EVENT, because the decision is.
   * The same entry is an interruption for the person whose line it disproves
   * and silence for everybody else, and a single span per event would average
   * the one thing this feature is judged on. `ruleId` and `tier` are set from
   * inside because they are what the call PRODUCES — attributes known only at
   * the end are exactly what `setActiveSpanAttribute` exists for.
   */
  private async routeToOne(
    scope: { tenantId: string; slug: string; incidentId: string },
    event: TimelineEvent,
    human: JoinedHuman,
    roster: readonly JoinedHuman[],
    timeline: TimelineEvent[],
    gate: Awaited<ReturnType<AdmissionGateService['effectiveGate']>>,
    policy: InterruptPolicy,
    mainContext: MainContextFold,
    budgetUnknown: boolean,
    nowMs: number,
    nowIso: string,
  ): Promise<DeliveryOutcome> {
    return withSpan(
      'edge.route.decide',
      async () => {
        const outcome = await this.decideForOne(
          scope,
          event,
          human,
          roster,
          timeline,
          gate,
          policy,
          mainContext,
          budgetUnknown,
          nowMs,
          nowIso,
        );
        setActiveSpanAttribute('edge.rule_id', outcome.decision.ruleId);
        setActiveSpanAttribute('edge.tier', outcome.decision.tier);
        setActiveSpanAttribute('edge.trigger', outcome.decision.trigger);
        setActiveSpanAttribute(
          'edge.outcome',
          outcome.droppedReason ?? (outcome.published ? 'published' : 'not-published'),
        );
        return outcome;
      },
      { 'incident.id': scope.incidentId, 'edge.participant.kind': human.kind },
    );
  }

  private async decideForOne(
    scope: { tenantId: string; slug: string; incidentId: string },
    event: TimelineEvent,
    human: JoinedHuman,
    roster: readonly JoinedHuman[],
    timeline: TimelineEvent[],
    gate: Awaited<ReturnType<AdmissionGateService['effectiveGate']>>,
    policy: InterruptPolicy,
    mainContext: MainContextFold,
    budgetUnknown: boolean,
    nowMs: number,
    nowIso: string,
  ): Promise<DeliveryOutcome> {
    const viewer: ViewerRef = { humanActorId: human.humanActorId, kind: human.kind };

    // ⚠️ BOOKKEEPING, THEN QUARANTINE, THEN ADMISSION — the one `agentVisible`
    // chokepoint `vetting/context-filter.ts` requires of *"any new place that
    // assembles context for an agent"*, and this is such a place: what it
    // decides ends up inside a responder's agent context window. Called here
    // rather than routed through `RoomStateService` because that class's own
    // `visible()` is private and the chokepoint call IS the house pattern.
    const visible = agentVisible(timeline as unknown as SeqRow[], viewer, {
      policy: gate.policy,
      gateEnabled: gate.gateEnabled,
      gateEnabledAt: gate.gateEnabledAt,
      now: nowIso,
    }) as unknown as FrameEvent[];

    const routed = visible.find((e) => e.seq === event.seq);
    if (!routed) {
      // The event is not visible to THIS participant — quarantined, or a staged
      // claim they are not the author's agent for. Not a delivery decision at
      // all; there is nothing to tier.
      return {
        voterKey: human.voterKey,
        humanActorId: human.humanActorId,
        decision: {
          tier: 'suppressed',
          trigger: 'own-event',
          ruleId: 'route.not-visible.v1',
          contributions: ['not visible to this participant'],
          rank: 1,
        },
        published: false,
      };
    }

    const room = this.roomContext(visible, human, gate, event, nowIso, budgetUnknown, mainContext);
    const pulledThroughSeq = this.pulledThroughSeq(timeline, human.humanActorId);
    const participant: RouteParticipant = {
      humanActorId: human.humanActorId,
      displayName: human.displayName,
      kind: human.kind,
      heldLineKeys: new Set(
        [...heldLines(timeline as unknown as EdgeTimelineEvent[]).values()]
          .filter((c) => c.holder.humanActorId === human.humanActorId)
          .map((c) => c.lineKey),
      ),
      interruptsSpent: this.interruptsSpent(timeline, human.humanActorId),
      ...(pulledThroughSeq !== undefined ? { pulledThroughSeq } : {}),
    };

    let decision = routeEvent(routed, participant, room, policy, {
      now: nowMs,
      viewerNames: [human.displayName].filter((n): n is string => Boolean(n)),
    });

    if (decision.tier === 'suppressed') {
      return { voterKey: human.voterKey, humanActorId: human.humanActorId, decision, published: false };
    }

    const attribution = attributionOf(routed, (actorId) => nameOnRoster(roster, actorId));
    if (!attribution) {
      // FR-022's ONE drop, and it is a drop rather than a downgrade: an entry
      // nobody can be credited with is an entry an agent can present as its own.
      this.logger.warn(
        `routing: dropped seq ${routed.seq} for ${scope.incidentId} — attribution could not be resolved`,
      );
      return {
        voterKey: human.voterKey,
        humanActorId: human.humanActorId,
        decision,
        published: false,
        droppedReason: 'unattributable',
      };
    }

    if (decision.tier === 'interrupt') {
      const spent = await this.spendInterrupt(scope, human, decision, event, nowIso);
      if (!spent) {
        // Fail closed #2: no durable spend, no interruption. Demoted, never
        // dropped — `decideAdmission`'s invariant 4 all over again.
        decision = {
          ...decision,
          tier: 'next-turn',
          trigger: 'budget-exhausted',
          ruleId: 'route.budget.spend-failed.v1',
          contributions: [...decision.contributions, 'the interrupt spend could not be recorded'].slice(0, 10),
        };
      }
    }

    if (decision.tier === 'available-on-read') {
      // ⚠️ `available-on-read` IS THE ABSENCE OF A DELIVERY, NOT A QUIET ONE.
      // The entry is already on its way to the mirror through the edge
      // `incident.event` stream, and that IS what the tier means (Appendix A6:
      // in the local mirror, reaching the agent only if it reads). Emitting a
      // second message per participant to say "do nothing with this" would
      // multiply the fan-out on the most common tier by the size of the room.
      return { voterKey: human.voterKey, humanActorId: human.humanActorId, decision, published: false };
    }

    const delivery: IncidentDelivery = {
      seq: routed.seq ?? -1,
      tier: decision.tier,
      trigger: decision.trigger,
      ruleId: decision.ruleId,
      attribution,
      entry: {
        seq: routed.seq ?? -1,
        type: routed.type,
        occurredAt: routed.occurredAt ?? nowIso,
        payload: routed.payload ?? {},
      },
      // FR-021: present iff the retraction rule decided this delivery — a
      // budget demotion of it keeps the block (the trigger changes, the cause
      // does not), which is why the check is on the RULE, not the trigger.
      ...retractionBlock(decision, routed, mainContext),
    };

    this.publisher.publishAddressedDelivery(
      scope.tenantId,
      scope.incidentId,
      { humanActorId: human.humanActorId, agentInstanceId: '', kind: 'member' },
      delivery,
    );

    return { voterKey: human.voterKey, humanActorId: human.humanActorId, decision, published: true };
  }

  /**
   * Everything the pure ladder reads about the room, projected ONCE per
   * participant from that participant's own already-visible timeline.
   *
   * Every judgment here is imported from the library that already owns it —
   * `projectAttention` for what is addressed, `projectClaims` + `classifyClaims`
   * for what is established, `ruledOutLineKeys` for what is disproven,
   * `projectState` for the severity the incident held a moment ago. None of them
   * is re-derived, which is the same rule `assembleFrame` follows and for the
   * same reason: a second answer to "is this claim established" is a second
   * product.
   */
  private roomContext(
    visible: FrameEvent[],
    human: JoinedHuman,
    gatePolicy: Awaited<ReturnType<AdmissionGateService['effectiveGate']>>,
    event: TimelineEvent,
    nowIso: string,
    budgetUnknown: boolean,
    mainContext: MainContextFold,
  ): RoomRoutingContext {
    const gateEnabled = gatePolicy.gateEnabled;
    const vettingEvents = visible as unknown as VettingEvent[];
    const viewerActor: ActorRef = {
      humanActorId: human.humanActorId,
      agentInstanceId: '',
      displayName: human.displayName,
      kind: human.kind,
    };
    // The SAME `ProjectAttentionOptions` shape `room-state.port.ts`'s
    // `readDelta` builds — a 029 quarantine policy at the top level and a NESTED
    // 034 admission object carrying this tenant's REAL gate. Passing a bare
    // `{ now }` would let attention answer against a different bar than the
    // filter three lines above just applied (#250, the reason `readDelta`
    // mirrors `incident-reader.ts`'s `managerBrief()` here).
    const attention = projectAttention(vettingEvents, viewerActor, {
      policy: {
        threshold: this.config.vetting.threshold ?? DEFAULT_POLICY.threshold,
        minVoters: this.config.vetting.minVoters ?? DEFAULT_POLICY.minVoters,
      },
      admission: {
        policy: gatePolicy.policy,
        gateEnabled,
        ...(gatePolicy.gateEnabledAt ? { gateEnabledAt: gatePolicy.gateEnabledAt } : {}),
        now: nowIso,
      },
      now: nowIso,
    });
    const addressedSeqs = new Set<number>([
      ...attention.votesAwaited.map((v) => v.claimSeq),
      ...attention.flaggedOwnContext.map((f) => f.targetSeq),
    ]);

    const claims = projectClaims(vettingEvents, {
      ...(gatePolicy.policy ? { policy: gatePolicy.policy } : {}),
      gateEnabled,
      ...(gatePolicy.gateEnabledAt ? { gateEnabledAt: gatePolicy.gateEnabledAt } : {}),
      now: nowIso,
    });
    const classified = classifyClaims(toClaimLikes(claims.claims), {
      gateEnabled,
      admittedSeqs: new Set(claims.admittedSeqs),
      // EMPTY, and deliberately: `visible` has ALREADY had quarantine applied by
      // `excludeQuarantined` above, so a quarantined claim is not in this input
      // at all. Re-deriving the set here would be a second quarantine judgment
      // over a list quarantine has already been applied to.
      quarantinedSeqs: new Set<number>(),
      verifiedSeqs: verifiedSeqsOf(visible),
    });
    const establishedClaimSeqs = new Set(
      classified.filter((c) => c.confidence === 'established').map((c) => c.seq),
    );

    // The severity the incident held IMMEDIATELY BEFORE this event. A
    // `severity.changed` payload carries only the new value, so without this an
    // escalation and a de-escalation are the same event — and interrupting six
    // people because an incident got BETTER is the failure FR-019 is written to
    // avoid.
    const before = visible.filter((e) => (e.seq ?? -1) < (event.seq ?? Number.MAX_SAFE_INTEGER));
    const priorSeverity = projectState(before as never).severity;

    return {
      addressedSeqs,
      gateEnabled,
      establishedClaimSeqs,
      ruledOutLineKeys: ruledOutLineKeys(visible as unknown as EdgeTimelineEvent[]),
      priorSeverity,
      ...(budgetUnknown ? { budgetUnknown: true } : {}),
      mainContextEntries: mainContext.entries,
    };
  }

  /**
   * FR-020's spend, folded from the durable timeline. NOT a counter.
   *
   * `divergence.ts:24-42`'s discipline verbatim: recomputed fresh on every call,
   * so it is replica-safe by construction and correct on an instance that has
   * never seen this incident before. It also makes SC-004 auditable from the
   * post-incident record for free — "was anybody interrupted more than four
   * times" is this fold, run later.
   */
  private interruptsSpent(timeline: readonly TimelineEvent[], humanActorId: string): number {
    let spent = 0;
    for (const e of timeline) {
      if (e.type !== EDGE_INTERRUPT_DELIVERED) continue;
      const payload = (e.payload ?? {}) as Record<string, unknown>;
      if (payload.humanActorId === humanActorId) spent += 1;
    }
    return spent;
  }

  /** Append the spend. Returns false — never throws — when it could not be
   * recorded, so the caller demotes rather than interrupting on an unrecorded
   * budget. */
  private async spendInterrupt(
    scope: { slug: string; incidentId: string },
    human: JoinedHuman,
    decision: RoutingDecision,
    event: TimelineEvent,
    nowIso: string,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_SPEND_ATTEMPTS; attempt++) {
      try {
        const timeline = await this.incidents.getTimelineByTenant(
          await this.incidents.resolveTenantId(scope.slug),
          scope.incidentId,
        );
        const expectedSeq = timeline.length
          ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1
          : 0;
        await this.incidents.appendEvent(
          scope.slug,
          scope.incidentId,
          {
            type: EDGE_INTERRUPT_DELIVERED,
            expectedSeq,
            payload: {
              humanActorId: human.humanActorId,
              agentInstanceId: '',
              trigger: decision.trigger,
              // T094 — the NAMED rule on the DURABLE record, not only in a log
              // line. Without it SC-005's "which rule caused the interruptions
              // people rated as not worth it" has nothing to correlate against
              // and the FR-020 ceiling cannot be tuned at all.
              ruleId: decision.ruleId,
              causeSeq: event.seq ?? -1,
              at: nowIso,
            },
          },
          human.humanActorId,
        );
        return true;
      } catch {
        // A concurrent writer took the seq — retry against a fresh read. Any
        // other failure retries too and then gives up, which is the fail-closed
        // branch: the caller demotes.
        continue;
      }
    }
    this.logger.warn(
      `routing: could not record the interrupt spend for ${scope.incidentId}; demoting to next-turn`,
    );
    return false;
  }
}

/**
 * FR-021's `retraction` block for the wire (`IncidentDeliverySchema`): the
 * item's kind and statement, and its latest `RemovalTrail` — flagger, voters
 * with reasons, trigger, rejection reason — so the agent is told WHY, in
 * display names only (the trail is already built that way by
 * `projectGovernance`). Empty when the decision was not the retraction rule's.
 * When the projection carries no trail yet (the quarantine row landed ahead of
 * a vote the fold can see), the row's own reason is carried rather than
 * nothing: an agent told "retracted" with no why is what FR-021 forbids.
 */
function retractionBlock(
  decision: RoutingDecision,
  routed: FrameEvent,
  mainContext: MainContextFold,
): Pick<IncidentDelivery, 'retraction'> {
  if (decision.ruleId !== 'route.interrupt.pulled-item-retracted.v1') return {};
  const targetSeq = (routed.payload ?? {})['targetSeq'];
  if (typeof targetSeq !== 'number') return {};
  const item = mainContext.items.get(targetSeq);
  if (!item) return {};
  const latest = item.removals.length ? item.removals[item.removals.length - 1] : undefined;
  const p = (routed.payload ?? {}) as Record<string, unknown>;
  const removal: Record<string, unknown> = latest
    ? { ...latest }
    : {
        quarantinedAt: routed.occurredAt ?? '',
        quarantinedAtSeq: routed.seq ?? -1,
        trigger: typeof p.trigger === 'string' ? p.trigger : 'tally',
        rejectionReason: typeof p.rejectionReason === 'string' ? p.rejectionReason : '',
        votes: [],
      };
  return {
    retraction: {
      kind: item.kind,
      statement: item.statement.slice(0, 4000),
      removal,
    },
  };
}

/** The display name the roster already resolved for an actor id — never a raw
 * id, and never a second lookup that could answer differently. */
function nameOnRoster(roster: readonly JoinedHuman[], actorId: string): string | undefined {
  return roster.find((m) => m.humanActorId === actorId)?.displayName;
}

/** `claim.verified` successes, exactly as `brief.ts` folds them. */
function verifiedSeqsOf(events: readonly FrameEvent[]): Set<number> {
  const out = new Set<number>();
  for (const e of events) {
    if (e.type !== 'claim.verified') continue;
    const p = e.payload ?? {};
    if (p['outcome'] === 'succeeded' && Number.isFinite(Number(p['claimSeq']))) {
      out.add(Number(p['claimSeq']));
    }
  }
  return out;
}

/**
 * FR-022's attribution, or `undefined` when it cannot be resolved.
 *
 * DISPLAY NAME AND KIND, NEVER A RAW ACTOR ID — `libs/vetting/src/appendix.ts`
 * and `claims.ts` both hold this codebase to that, and it is also what makes the
 * value safe to render straight into an agent's prompt. `undefined` is what
 * makes the caller drop the entry rather than send it anonymously.
 */
export function attributionOf(
  event: FrameEvent,
  /**
   * Roster fallback, and it is not optional politeness. `appendEventInTx` stamps
   * `displayName` onto CHAT and PARTICIPANT events only (#1305) — a
   * `severity.changed` a member appended from the web app carries `actorId` and
   * no name. Without this fallback the FR-019 trigger most likely to matter, a
   * severity escalation, would be dropped as unattributable every single time,
   * silently, while every other tier kept working.
   */
  resolveName: (actorId: string) => string | undefined,
): Attribution | undefined {
  const p = (event.payload ?? {}) as Record<string, unknown>;
  const stamped = typeof p.displayName === 'string' ? p.displayName.trim() : '';
  const fromRoster = event.actorType === 'human' && event.actorId ? resolveName(event.actorId) : undefined;
  // A system-authored event has an author, and it is the platform. Naming it is
  // what keeps `actorKind: 'system'` from being an unattributed entry wearing a
  // label — an agent reading "Landfall (system)" cannot present it as its own.
  const displayName = stamped || fromRoster || (event.actorType === 'system' ? 'Landfall' : '');
  if (!displayName) return undefined;
  const kind = p.kind;
  const actorKind: Attribution['actorKind'] =
    kind === 'agent' || kind === 'guest' || kind === 'member'
      ? kind
      : event.actorType === 'system'
        ? 'system'
        : 'member';
  const label = typeof p.edgeAgentLabel === 'string' ? p.edgeAgentLabel.trim() : '';
  return {
    displayName: displayName.slice(0, 200),
    actorKind,
    ...(label ? { agentLabel: label.slice(0, 200) } : {}),
  };
}
