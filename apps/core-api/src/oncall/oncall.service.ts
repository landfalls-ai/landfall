// oncall.service.ts — on-call resolution + paging + dedicated-channel binding
// (feature 028). Reads the current on-call responder(s) from PagerDuty through the
// gated feature-018 integrations adapter (simulation/honest-fail by default), and
// drafts a targeted, idempotent Slack page per responder through the feature-009
// approval-gated egress — a dashboard link + a paste-ready edge-agent onboarding
// snippet from EdgeShareService. Everything is event-sourced on the incident
// timeline, incident-scoped + tenant-isolated.
//
// SAFETY: this service NEVER sends unattended. Paging produces DRAFTS; the actual
// send goes through the reused 009 approve→send endpoints, whose only always-
// registered adapter is the dry-run SimulationCommsAdapter. A real Slack/PagerDuty
// call happens ONLY when a tenant admin has configured creds AND enabled real
// egress; the PagerDuty read is read-only and skipped (honest lookup-failed) when
// no creds are configured.
import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  ONCALL_EVENT_TYPES,
  acknowledgedEvent,
  buildPagingNotification,
  chainIdentity,
  channelBoundEvent,
  dueHandoffWarning,
  handoffOccurredEvent,
  escalationIdempotencyKey,
  escalationPagedEvent,
  joinStates,
  matchesResponderIdentity,
  pagingIdempotencyKey,
  projectChannelMirror,
  projectRoster,
  projectScheduleResolution,
  resolveAckState,
  resolvedEvent,
  rosterHistory,
  scheduleResolvedEvent,
  type AckChannel,
  type AckEventRef,
  type HandoffRecord,
  type HandoffWarning,
  type EscalationChainSource,
  type EscalationLevel,
  type JoinState,
  type OnCallResolution,
  type OnCallResponder,
  type PagingContact,
  type ScheduleResolution,
} from '@landfall/oncall';
import { ProviderNotConfiguredError, type PdScheduleResult, type PdScheduleShift } from '@landfall/integrations';
import { COMMS_EVENT_TYPES, ROUTING_AUTO_PAGE_RULE } from '@landfall/comms';
import { draftMessageOnce } from '../comms/draft-once';
import { PrismaService, orgByTenantId, resolveTenantIdBySlug } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import { isSyntheticTimeline } from '../incidents/incident-events';
import { IntegrationsService } from '../integrations/integrations.service';
import { CommsService } from '../comms/comms.service';
import { EdgeShareService } from '../edge/edge-share.service';
import { AckTicketService } from './ack-ticket.service';
import {
  ChatBridgeBindingService,
  type BridgeApprovalStatus,
  type ChatBridgeBinding,
} from '../triggers/chat-bridge-binding.service';
import { presenceFromTimeline } from './oncall-presence';
import { NATIVE_ONCALL_PROVIDER_ID } from '../native-oncall/native-oncall-provider';
import { MemberContactService } from '../member-contact/member-contact.service';

/** Handoff-warning window when the org hasn't set one (spec.md Clarification —
 * no admin settings UI in this feature; `onCallHandoffWarningMinutes` was added
 * with deliberately no SQL DEFAULT so this resolution lives in reading code). */
const DEFAULT_HANDOFF_WARNING_MINUTES = 30;

const ONCALL_ACTOR = 'oncall-service';

/** A routed page's in-flight grace: an unsettled draft older than this was
 * interrupted and is recorded as failed, never sent late. */
const ROUTED_PAGE_GRACE_MS = 2 * 60 * 1000;

export interface ResolveArgs {
  escalationPolicyIds?: string[];
  serviceIds?: string[];
  serviceRef?: string;
}

/**
 * Outcome of an acknowledgement. `alreadyAcknowledged` is INFORMATIONAL, not an
 * error: a responder who clicks twice, or who acks in the room after acking from
 * Slack, has answered the page either way (FR-004/FR-009/FR-010).
 */
export interface AckResult {
  responderId: string;
  resolutionSeq: number;
  channel: AckChannel;
  alreadyAcknowledged: boolean;
}

@Injectable()
export class OnCallService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly integrations: IntegrationsService,
    private readonly comms: CommsService,
    private readonly edgeShare: EdgeShareService,
    private readonly ackTickets: AckTicketService,
    // Epic #193 P0-3: reads `Organization.onCallHandoffWarningMinutes` directly
    // against PrismaService (PersistenceModule is @Global()) rather than adding an
    // OrganizationsModule import edge — the same shape `agent-definition.service.ts`
    // already established for reading org-level tenant configuration.
    private readonly prisma: PrismaService,
    // Landfall Edge US8: the derived chat-channel → incident index and its
    // standing approval. Injected here rather than reached from a controller
    // because the bind path DEFAULTS its channel from `oncall.channel.bound`,
    // which is this service's own timeline fold.
    private readonly chatBridge: ChatBridgeBindingService,
    // specs/20261017-oncall-contact-details (plan.md M3): a responder's saved
    // contact order, resolved at send time and never written to the timeline.
    private readonly memberContact: MemberContactService,
  ) {}

  /**
   * The saved contact order for one responder, or `undefined` (today's order).
   * Only an active member of this organization matched by user id has one
   * (native and schedule-resolved responders); a PagerDuty or typed fallback
   * responder never does, and nobody is matched by email (plan.md M3). Public
   * so the catch-up handoff brief picks its channel the same way.
   */
  async contactFor(slug: string, responder: OnCallResponder): Promise<PagingContact | undefined> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug).catch(() => null);
    if (!tenantId) return undefined;
    return this.memberContact.resolveContactForResponder(tenantId, responder);
  }

  /** Timeline as the projection input shape used by the libs/oncall folds.
   * PUBLIC (widened 2026-08-19, research.md R11) so `EscalationSweepService`
   * can read the same timeline this service's own folds already read, rather
   * than duplicating the fetch/shape logic. */
  async timeline(slug: string, incidentId: string) {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
  }

  /** PUBLIC (widened 2026-08-19, research.md R11) — the sweep's FR-012
   * "never escalate a closed incident" authority. Fails closed (returns
   * `false`, i.e. "treat as not-open, don't touch it") on any read error. */
  async isOpen(slug: string, incidentId: string): Promise<boolean> {
    try {
      const res = (await this.incidents.getState(slug, incidentId)) as { state?: { status?: string | null } };
      const status = (res?.state?.status ?? 'open').toLowerCase();
      return status !== 'resolved' && status !== 'closed';
    } catch {
      return false;
    }
  }

  /**
   * Resolve the current on-call responders from PagerDuty and append an honest
   * `oncall.resolved` event (Principle IV / FR-002). Records `lookup-failed` (with a
   * clear detail) when PagerDuty isn't configured or no service→escalation mapping
   * is provided — NEVER a fabricated responder.
   */
  async resolveOnCall(slug: string, incidentId: string, args: ResolveArgs): Promise<OnCallResolution> {
    const at = new Date().toISOString();
    let resolution: Omit<OnCallResolution, 'lookupSeq'>;

    // specs/20261017-130858-native-oncall (review #4): an org whose on-call
    // source is Landfall resolves a bare request against its default policy,
    // so step 1's people are the round. Only then; any other org keeps the
    // honest lookup-failed below, byte for byte.
    if (!args.escalationPolicyIds?.length && !args.serviceIds?.length) {
      const native = await this.nativeDefaultQuery(slug);
      if (native === 'not-configured') {
        resolution = {
          outcome: 'lookup-failed',
          responders: [],
          serviceRef: args.serviceRef ?? '',
          query: '',
          at,
          detail: 'not-configured: on-call source is Landfall but no default escalation policy is set',
        };
        const lookupSeq = await this.appendResolvedEvent(slug, incidentId, resolution);
        return { ...resolution, lookupSeq };
      }
      if (native) args = { ...args, escalationPolicyIds: native };
    }

    const serviceRef = args.serviceRef ?? args.serviceIds?.[0] ?? args.escalationPolicyIds?.[0] ?? '';
    const hasQuery = Boolean(args.escalationPolicyIds?.length || args.serviceIds?.length);

    if (!hasQuery) {
      resolution = { outcome: 'lookup-failed', responders: [], serviceRef, query: '', at, detail: 'no service→escalation-policy mapping for the affected service' };
    } else {
      const query = `GET /oncalls?${(args.escalationPolicyIds ?? []).map((id) => `escalation_policy_ids[]=${id}`).join('&') || (args.serviceIds ?? []).map((id) => `service_ids[]=${id}`).join('&')}`;
      try {
        // pluggable-core US4: the tenant's on-call READ port. An unconfigured
        // provider throws a named error, which the catch below records as an
        // honest lookup-failed — never a fabricated responder.
        const port = await this.integrations.onCallReadPort(slug);
        const read = await port.readOnCall({ escalationPolicyIds: args.escalationPolicyIds, serviceIds: args.serviceIds });
        const responders = await this.mapResponders(slug, read.responders, query);
        resolution = { outcome: read.outcome, responders, serviceRef, query, at };
      } catch (e) {
        resolution = { outcome: 'lookup-failed', responders: [], serviceRef, query, at, detail: (e as Error).message };
      }
    }

    // Append `oncall.resolved`, stamping lookupSeq = the seq it lands at (so the
    // roster projection + paging idempotency key are stable and auditable).
    const lookupSeq = await this.appendResolvedEvent(slug, incidentId, resolution);
    return { ...resolution, lookupSeq };
  }

  /**
   * For an org on native on-call, its default policy ids (or 'not-configured'
   * when it has none); `undefined` for every other org, including one whose
   * provider cannot even be resolved, which then keeps today's behaviour.
   */
  private async nativeDefaultQuery(slug: string): Promise<string[] | 'not-configured' | undefined> {
    let port: Awaited<ReturnType<IntegrationsService['onCallReadPort']>> | undefined;
    try {
      port = await this.integrations.onCallReadPort(slug);
    } catch {
      return undefined;
    }
    if (port?.providerId !== NATIVE_ONCALL_PROVIDER_ID) return undefined;
    const ids = await port.defaultEscalationPolicyIds().catch(() => undefined);
    return ids?.length ? ids : 'not-configured';
  }

  /** OCC append of `oncall.resolved`; lookupSeq is set to the landing seq. */
  private async appendResolvedEvent(slug: string, incidentId: string, resolution: Omit<OnCallResolution, 'lookupSeq'>): Promise<number> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const full: OnCallResolution = {
        ...resolution,
        lookupSeq: expectedSeq,
        responders: resolution.responders.map((r) => ({ ...r, provenance: { ...r.provenance, lookupSeq: expectedSeq } })),
      };
      const ev = resolvedEvent(full);
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, ONCALL_ACTOR);
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append oncall.resolved after retries');
  }

  /** Map PagerDuty responders to our roster shape + resolve Slack reachability. In
   * simulation (no real Slack) the responder's email is used as a clearly-simulated
   * target; with real egress the Slack user id is looked up (unmatched surfaced). */
  private async mapResponders(
    slug: string,
    pd: Array<{ id: string; name: string; email?: string; role: 'primary' | 'secondary' | 'other'; escalationPolicyRef: string }>,
    query: string,
  ): Promise<OnCallResponder[]> {
    const realEgress = await this.integrations.isRealEgress(slug).catch(() => false);
    const out: OnCallResponder[] = [];
    for (const r of pd) {
      let slackHandle: string | undefined;
      let slackReachable: OnCallResponder['slackReachable'] = 'unmatched';
      if (realEgress && r.email) {
        const email = r.email;
        const match = await this.integrations
          .chatPort(slug, 'slack')
          .then((chat) => chat.lookupUser(email))
          .catch(() => undefined);
        if (match?.userRef) { slackHandle = match.userRef; slackReachable = 'reachable'; }
      } else if (r.email) {
        // simulation: target the (real) email as a clearly-simulated DM handle.
        slackHandle = r.email;
        slackReachable = 'reachable';
      }
      out.push({
        responderId: r.id,
        displayName: r.name,
        email: r.email,
        slackHandle,
        slackReachable,
        role: r.role,
        escalationPolicyRef: r.escalationPolicyRef,
        provenance: { lookupSeq: -1, query },
      });
    }
    return out;
  }

  /** The current roster projection (read-only). */
  async getRoster(slug: string, incidentId: string): Promise<OnCallResolution> {
    return projectRoster(await this.timeline(slug, incidentId));
  }

  // ---- story #212/#213 (epic #193 P0-3): schedules + handoff awareness ----

  /**
   * Resolve the current on-call SCHEDULE from PagerDuty and append an honest
   * `oncall.schedule.resolved` event (Principle IV / FR-001/FR-003). Uses
   * `args.escalationPolicyIds` if supplied, else the org's default (FR-012 — the
   * reachability closure this feature added, since there is no
   * incident→service→escalation-policy mapping in the platform). Records an
   * honest `no-coverage`/`lookup-failed` — NEVER a fabricated shift — when no
   * policy is configured, PagerDuty isn't configured, or the configured policy
   * has no schedule-backed level (a pure user-list policy has no shift timing to
   * report; a recorded, honest scope boundary, not a silent gap).
   */
  async resolveSchedule(slug: string, incidentId: string, args?: { escalationPolicyIds?: string[] }): Promise<ScheduleResolution> {
    const at = new Date().toISOString();
    let resolution: Omit<ScheduleResolution, 'lookupSeq'>;
    // Everything that can throw — including resolving the org's DEFAULT
    // escalation policy ids, which reads through `configWithSecrets` and is
    // deliberately allowed to throw on a genuine secrets-backend outage — lives
    // inside this ONE try, so any such failure lands in the catch below as an
    // honest `lookup-failed` rather than being swallowed into a false
    // "not configured" `no-coverage` (PR review finding: a bare
    // `.catch(() => undefined)` on the default-lookup used to sit OUTSIDE this
    // protection and mislabel a real outage as "no default configured").
    let query = '';
    try {
      // pluggable-core US4: the tenant's on-call READ port; resolving it can
      // throw too (a configured-but-unavailable provider), which lands in the
      // same catch as an honest lookup-failed naming the provider.
      const port = await this.integrations.onCallReadPort(slug);
      const policyIds = args?.escalationPolicyIds?.length ? args.escalationPolicyIds : await port.defaultEscalationPolicyIds();

      if (!policyIds || policyIds.length === 0) {
        resolution = {
          outcome: 'no-coverage',
          scheduleRef: '',
          current: null,
          next: null,
          query: '',
          at,
          detail: 'no default escalation policy configured for this organization',
        };
      } else {
        query = `GET /escalation_policies?${policyIds.map((id) => `ids[]=${id}`).join('&')}`;
        // An unconfigured provider throws `OnCallProviderNotConfiguredError` here
        // (the port never answers `undefined`), caught below as lookup-failed.
        const policies = await port.readEscalationPolicy({ policyIds });
        {
          // Every schedule id feeding the earliest escalation LEVEL that has at
          // least one (spec.md Clarification: one merged picture per level — the
          // single most time-urgent boundary across whichever schedules feed
          // that level, not an exhaustive per-schedule breakdown, and not a
          // level with no schedule coverage at all skipped in favor of a
          // lower-priority one that happens to resolve to a single schedule).
          let scheduleIds: string[] = [];
          for (const policy of policies) {
            const levelScheduleIds = policy.levels.find((l) => l.scheduleIds?.length)?.scheduleIds;
            if (levelScheduleIds?.length) {
              scheduleIds = levelScheduleIds;
              break;
            }
          }
          if (scheduleIds.length === 0) {
            resolution = { outcome: 'no-coverage', scheduleRef: '', current: null, next: null, query, at, detail: 'configured escalation policy has no schedule-backed level' };
          } else {
            const scheduleResults = await port.readSchedules({ scheduleIds });
            resolution = await this.mergeScheduleResults(slug, scheduleIds, scheduleResults, query, at);
          }
        }
      }
    } catch (e) {
      resolution = { outcome: 'lookup-failed', scheduleRef: '', current: null, next: null, query, at, detail: (e as Error).message };
    }

    const lookupSeq = await this.appendScheduleResolvedEvent(slug, incidentId, resolution);
    return { ...resolution, lookupSeq };
  }

  /**
   * Merge every schedule feeding one escalation level into a single
   * `ScheduleResolution` (spec.md Clarification — "one merged picture", the
   * same de-dupe-by-responder posture `readOnCall` already has for a
   * multi-level policy, applied here across a level's multiple schedules
   * instead). `current` is the union of every schedule's current responders;
   * `next` is the schedule whose next shift starts SOONEST — the single most
   * time-urgent boundary, since that's what a handoff warning needs.
   */
  private async mergeScheduleResults(
    slug: string,
    scheduleIds: string[],
    scheduleResults: PdScheduleResult[] | undefined,
    query: string,
    at: string,
  ): Promise<Omit<ScheduleResolution, 'lookupSeq'>> {
    const scheduleRef = scheduleIds.join(',');
    if (!scheduleResults) {
      return { outcome: 'lookup-failed', scheduleRef, current: null, next: null, query, at, detail: 'pagerduty not configured for tenant' };
    }

    // "current" is the DE-DUPED responder set across every schedule feeding this
    // level (spec.md Clarification) — who is on call right now, full stop.
    const seenIds = new Set<string>();
    const mergedCurrentRaw: PdScheduleShift['responders'] = [];
    for (const result of scheduleResults) {
      for (const r of result.current?.responders ?? []) {
        if (seenIds.has(r.id)) continue;
        seenIds.add(r.id);
        mergedCurrentRaw.push(r);
      }
    }

    // The handoff boundary (and who it hands off TO) has to come from ONE
    // schedule, not a blend — pairing an endsAt from one schedule with a
    // responder from another would report a fabricated handoff. Pick the
    // schedule whose CURRENT shift ends soonest: the single most time-urgent
    // boundary across whichever schedules feed this level (spec.md
    // Clarification), and use THAT schedule's own next shift, which is the one
    // actually starting at that boundary.
    let urgent: PdScheduleResult | undefined;
    for (const result of scheduleResults) {
      if (!result.current) continue;
      if (!urgent?.current || Date.parse(result.current.endsAt) < Date.parse(urgent.current.endsAt)) {
        urgent = result;
      }
    }

    const anyResolved = scheduleResults.some((r) => r.outcome === 'resolved');
    const current = urgent?.current && mergedCurrentRaw.length
      ? { responders: await this.mapResponders(slug, mergedCurrentRaw, query), startsAt: urgent.current.startsAt, endsAt: urgent.current.endsAt }
      : null;
    const next = urgent?.next
      ? { responders: await this.mapResponders(slug, urgent.next.responders, query), startsAt: urgent.next.startsAt, endsAt: urgent.next.endsAt }
      : null;

    return {
      outcome: anyResolved ? 'resolved' : 'no-coverage',
      scheduleRef,
      current,
      next,
      query,
      at,
    };
  }

  /** OCC append of `oncall.schedule.resolved`; lookupSeq is set to the landing seq
   * (mirrors `appendResolvedEvent`). */
  private async appendScheduleResolvedEvent(slug: string, incidentId: string, resolution: Omit<ScheduleResolution, 'lookupSeq'>): Promise<number> {
    // 2026-09-28: append only when the answer CHANGED. Every viewer's on-call
    // panel mount (and the handoff sweep) re-resolves, so an unchanged schedule
    // used to add one identical row every few minutes to an open room (room 160
    // gathered seven in an afternoon), each one waking every agent's hooks.
    // The latest resolution stands until the picture itself moves; `at` and
    // `query` are when and how we asked, not what we learned.
    const existing = await this.timeline(slug, incidentId);
    if (existing.some((e) => e.type === ONCALL_EVENT_TYPES.scheduleResolved)) {
      const latest = projectScheduleResolution(existing);
      if (sameScheduleAnswer(latest, resolution)) return latest.lookupSeq;
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const full: ScheduleResolution = { ...resolution, lookupSeq: expectedSeq };
      const ev = scheduleResolvedEvent(full);
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, ONCALL_ACTOR);
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append oncall.schedule.resolved after retries');
  }

  /**
   * The current schedule-resolution projection (read-only), plus the live
   * handoff warning (if any) computed from it — never persisted, always derived
   * at read time from the org's configured window (FR-005). The client never
   * receives the raw org config value, only this already-derived warning.
   */
  async getScheduleResolution(slug: string, incidentId: string): Promise<{ resolution: ScheduleResolution; handoffWarning: HandoffWarning | null }> {
    const tl = await this.timeline(slug, incidentId);
    const resolution = projectScheduleResolution(tl);
    const warningMinutes = await this.handoffWarningMinutes(slug);
    const handoffWarning = dueHandoffWarning(resolution, warningMinutes, new Date().toISOString());
    return { resolution, handoffWarning };
  }

  // ---- epic #640 (classification-aware routing), story #645 ----

  /**
   * Resolve the escalation policy, if any, the tenant has mapped `category`
   * onto, into ready-to-page levels — per contracts/category-escalation-
   * routing-contract.md §2 (senior design review M2, research.md R0).
   *
   * Contract:
   *  - Returns `undefined` (never throws for this expected case) when: the
   *    tenant's on-call provider has no entry for `category`; or the mapped
   *    policy resolves to zero usable levels.
   *  - Throws for a genuine unexpected failure (secrets-backend outage,
   *    transport error, an unavailable provider) — `EscalationSweepService`
   *    (the only real caller) catches this the same way it already catches
   *    any per-incident sweep failure, treating it identically to `undefined`
   *    for that tick (research.md R5).
   *  - Never fabricates a responder or a level: every returned
   *    `EscalationLevel` traces to a real, live-resolved PagerDuty
   *    escalation-policy level, widened through the same `mapResponders`
   *    every other PagerDuty-sourced chain in this service already uses.
   *  - `providerId` is whichever provider actually answered (`port.
   *    providerId`) — never a `'pagerduty'` literal type (senior review nit).
   */
  async resolveCategoryEscalationPolicy(
    slug: string,
    category: string,
  ): Promise<{ policyRef: string; providerId: string; levels: EscalationLevel[] } | undefined> {
    const port = await this.integrations.onCallReadPort(slug);
    const policyId = await port.categoryEscalationPolicyId(category);
    if (!policyId) return undefined;

    const [result] = await port.readEscalationPolicy({ policyIds: [policyId] });
    const rawLevels = (result?.levels ?? []).filter((l) => l.responders.length > 0);
    if (rawLevels.length === 0) return undefined;

    const query = `GET /escalation_policies/${policyId}`;
    const levels: EscalationLevel[] = await Promise.all(
      rawLevels.map(async (l) => ({ level: l.level, responders: await this.mapResponders(slug, l.responders, query) })),
    );
    return { policyRef: policyId, providerId: port.providerId, levels };
  }

  // ---- specs/20261017-130858-native-oncall (review #1, #12) ----

  /**
   * The org's default NATIVE escalation policy as an escalation chain's levels,
   * or `undefined` when the org is not on native on-call or has no default.
   * Only native: a PagerDuty org's sweep never calls through here, so its
   * chains are unchanged (SC-004).
   *
   * Levels keep the provider's stable numbers, each step's wait, and skipped
   * steps (review #3). Responders are widened WITHOUT a Slack lookup: the sweep
   * builds this chain once per tenant per tick, before it knows whether
   * anything will be paged, so the reachability lookup is left to
   * `withReachability` for the one level actually paged (review #12's budget:
   * database reads only per tick).
   */
  async resolveDefaultEscalationPolicy(
    slug: string,
    nowMs?: number,
  ): Promise<{ policyRef: string; providerId: string; levels: EscalationLevel[]; stableLevels: true } | undefined> {
    const port = await this.integrations.onCallReadPort(slug, nowMs);
    if (port.providerId !== NATIVE_ONCALL_PROVIDER_ID) return undefined;
    const ids = await port.defaultEscalationPolicyIds();
    const policyId = ids?.[0];
    if (!policyId) return undefined;
    const [result] = await port.readEscalationPolicy({ policyIds: [policyId] });
    if (!result || result.levels.length === 0) return undefined;
    const query = `native:escalation_policies/${policyId}`;
    const levels: EscalationLevel[] = result.levels.map((l) => ({
      level: l.level,
      responders: l.responders.map((r) => nativeResponder(r, query)),
      ...(l.waitMinutes !== undefined ? { waitMinutes: l.waitMinutes } : {}),
      ...(l.skipped ? { skipped: l.skipped } : {}),
    }));
    return { policyRef: policyId, providerId: port.providerId, levels, stableLevels: true };
  }

  // ---- specs/20261017-oncall-routing-autopage (review 2, 9) ----

  /**
   * A routed policy as an escalation chain's levels, or `undefined` when the
   * organization's on-call source cannot read it (a native policy in an org
   * that is not on native on-call, a PagerDuty policy in one that is not on
   * PagerDuty, or a policy with no levels). A native policy keeps stable level
   * numbers, waits and skipped steps, widened without a Slack lookup (the
   * native-default shape); a PagerDuty policy keeps its usable levels, widened
   * through `mapResponders`, the category-policy shape. Read-only: nothing is
   * ever written to PagerDuty.
   */
  async resolveRoutedEscalationPolicy(
    slug: string,
    policy: { provider: 'native' | 'pagerduty'; id: string },
    nowMs?: number,
  ): Promise<{ policyRef: string; providerId: string; levels: EscalationLevel[]; stableLevels: boolean } | undefined> {
    const port = await this.integrations.onCallReadPort(slug, nowMs);
    const native = policy.provider === 'native';
    if (native !== (port.providerId === NATIVE_ONCALL_PROVIDER_ID)) return undefined;
    const [result] = await port.readEscalationPolicy({ policyIds: [policy.id] });
    if (!result || result.levels.length === 0) return undefined;
    if (native) {
      const query = `native:escalation_policies/${policy.id}`;
      const levels: EscalationLevel[] = result.levels.map((l) => ({
        level: l.level,
        responders: l.responders.map((r) => nativeResponder(r, query)),
        ...(l.waitMinutes !== undefined ? { waitMinutes: l.waitMinutes } : {}),
        ...(l.skipped ? { skipped: l.skipped } : {}),
      }));
      return { policyRef: policy.id, providerId: port.providerId, levels, stableLevels: true };
    }
    const rawLevels = result.levels.filter((l) => l.responders.length > 0);
    if (rawLevels.length === 0) return undefined;
    const query = `GET /escalation_policies/${policy.id}`;
    const levels: EscalationLevel[] = await Promise.all(
      rawLevels.map(async (l) => ({ level: l.level, responders: await this.mapResponders(slug, l.responders, query) })),
    );
    return { policyRef: policy.id, providerId: port.providerId, levels, stableLevels: false };
  }

  /**
   * Append the routed round's `oncall.resolved` once (review 2): the people the
   * automatic page goes to, so the roster, join states and in-room ack work.
   * `query` names the routing decision and is what makes it at-most-once: the
   * check is re-run inside the conflict loop, so a reactor and a backstop racing
   * append exactly one and both read back its seq.
   */
  async appendRoutedRoundOnce(
    slug: string,
    incidentId: string,
    round: { query: string; serviceRef: string; responders: OnCallResponder[] },
  ): Promise<number> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const existing = tl.find(
        (e) => e.type === ONCALL_EVENT_TYPES.resolved && ((e.payload ?? {}) as Record<string, unknown>)['query'] === round.query,
      );
      if (existing) return Number(((existing.payload ?? {}) as Record<string, unknown>)['lookupSeq'] ?? existing.seq);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const full: OnCallResolution = {
        outcome: 'resolved',
        serviceRef: round.serviceRef,
        query: round.query,
        at: new Date().toISOString(),
        lookupSeq: expectedSeq,
        responders: round.responders.map((r) => ({ ...r, provenance: { ...r.provenance, lookupSeq: expectedSeq } })),
      };
      const ev = resolvedEvent(full);
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, ONCALL_ACTOR);
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append the routed oncall.resolved after retries');
  }

  /** Resolve Slack reachability for responders about to be paged, the same way
   * every PagerDuty-sourced responder is (`mapResponders`). */
  async withReachability(slug: string, responders: OnCallResponder[]): Promise<OnCallResponder[]> {
    const mapped = await this.mapResponders(
      slug,
      responders.map((r) => ({ id: r.responderId, name: r.displayName, email: r.email, role: r.role, escalationPolicyRef: r.escalationPolicyRef })),
      responders[0]?.provenance.query ?? '',
    );
    return mapped.map((m, i) => ({ ...m, provenance: responders[i].provenance }));
  }

  /** `Organization.onCallHandoffWarningMinutes ?? 30` (research.md R7) — never a
   * bare `organization.findUnique`, since RLS is enforced on `dev`. */
  private async handoffWarningMinutes(slug: string): Promise<number> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) return DEFAULT_HANDOFF_WARNING_MINUTES;
    const org = await orgByTenantId(this.prisma, tenantId, { onCallHandoffWarningMinutes: true });
    return org?.onCallHandoffWarningMinutes ?? DEFAULT_HANDOFF_WARNING_MINUTES;
  }

  /**
   * Append `oncall.handoff.occurred` for this idempotency key unless the timeline
   * already has one (story #213, FR-006/FR-007). Mirrors `appendAckIfAbsent`'s
   * re-check-inside-the-OCC-retry-loop shape (research.md R5): two sweep ticks
   * racing across replicas collide on `expectedSeq`, and the loser re-reads,
   * finds the winner's event, and returns without appending a duplicate.
   * PUBLIC so `OnCallHandoffSweepService` (story #213, a separate provider) can
   * call it directly rather than duplicating the OCC-retry shape.
   */
  async appendHandoffIfAbsent(slug: string, incidentId: string, record: Omit<HandoffRecord, 'seq'>): Promise<{ recorded: boolean }> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.timeline(slug, incidentId);
      const alreadyRecorded = tl.some(
        (e) => e.type === ONCALL_EVENT_TYPES.handoffOccurred && (e.payload as Record<string, unknown>)?.idempotencyKey === record.idempotencyKey,
      );
      if (alreadyRecorded) return { recorded: false };
      const ev = handoffOccurredEvent(record);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, ONCALL_ACTOR);
        return { recorded: true };
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read + re-check
        throw e;
      }
    }
    throw new ConflictException('could not record handoff after retries');
  }

  /**
   * Per-responder acknowledged / joined-present / joined-left / not-joined for the
   * live status page (feature 055, T015).
   *
   * Acknowledgements are filtered to the CURRENT paging round — the `lookupSeq` of
   * the roster this same read just projected, so the round and the responders it
   * is matched against always come from one consistent view of the timeline. A
   * previous round's ack stays on the timeline as real history but stops counting
   * (FR-005/SC-004): reporting a responder who answered the *first* page as having
   * answered the re-page would show the room a resolved-looking state for a page
   * nobody has actually picked up.
   */
  async getJoinStates(slug: string, incidentId: string) {
    const tl = await this.timeline(slug, incidentId);
    const resolution = projectRoster(tl);
    const presence = presenceFromTimeline(tl);
    const acked = new Set(
      this.ackEvents(tl)
        .filter((a) => a.resolutionSeq === resolution.lookupSeq)
        .map((a) => a.responderId),
    );
    return { items: joinStates(resolution.responders, presence, acked) };
  }

  /**
   * The full assembly `EscalationSweepService` needs (feature 056, research.md
   * R11) — a superset of {@link getJoinStates}: the roster+round (`resolution`),
   * the same `JoinState[]` `getJoinStates` returns, AND, per responder, the
   * timestamp their CURRENT round's page was actually SENT (never merely
   * drafted — FR-007a: a drafted-but-unsent page must not start the
   * escalation countdown). Correlates each responder's most recent `kind:
   * 'page'` draft to its `comms.message.sent` event by `messageId`; a
   * responder with no send correlated (still drafted, never sent, or never
   * paged at all) is simply absent from `sentAtByResponder` — the caller
   * treats that as "not outstanding" (never claims a countdown that never
   * started).
   */
  async assembleJoinState(
    slug: string,
    incidentId: string,
  ): Promise<{ resolution: OnCallResolution; joinStates: JoinState[]; sentAtByResponder: Map<string, string> }> {
    const tl = await this.timeline(slug, incidentId);
    const resolution = projectRoster(tl);
    const presence = presenceFromTimeline(tl);
    const acked = new Set(
      this.ackEvents(tl)
        .filter((a) => a.resolutionSeq === resolution.lookupSeq)
        .map((a) => a.responderId),
    );
    const states = joinStates(resolution.responders, presence, acked);

    const sentAtByMessageId = new Map<string, string>();
    for (const e of tl) {
      if (e.type !== COMMS_EVENT_TYPES.sent) continue;
      const p = e.payload as Record<string, unknown>;
      const messageId = String(p.messageId ?? '');
      const at = String(p.at ?? e.occurredAt ?? '');
      if (messageId && at) sentAtByMessageId.set(messageId, at);
    }
    const sentAtByResponder = new Map<string, string>();
    for (const e of tl) {
      if (e.type !== COMMS_EVENT_TYPES.drafted) continue;
      const p = e.payload as Record<string, unknown>;
      if (p.kind !== 'page') continue;
      const responderId = String(p.responderId ?? '');
      const messageId = String(p.messageId ?? '');
      if (!responderId) continue;
      const sentAt = sentAtByMessageId.get(messageId);
      // Timeline is append-ordered, so the LAST match per responder wins —
      // the most recent page is the one that matters for "is it outstanding".
      if (sentAt) sentAtByResponder.set(responderId, sentAt);
      else sentAtByResponder.delete(responderId); // a newer, still-unsent draft supersedes an older sent one
    }

    return { resolution, joinStates: states, sentAtByResponder };
  }

  /**
   * Acknowledge the current page from INSIDE the room (feature 055, US2/T012).
   *
   * The responder is derived from the authenticated session and nowhere else —
   * there is deliberately no request field naming who is acknowledging, because
   * one would let any room member answer a page on a colleague's behalf and make
   * the timeline say the on-call engineer responded when they did not (FR-006).
   *
   * Correlation uses `matchesResponderIdentity`, the SAME predicate that decides
   * whether a responder counts as present in the room — so "Landfall shows me as
   * joined" and "Landfall lets me acknowledge" can never disagree.
   *
   * Refuses when the caller is not on the current roster. That refusal is a real
   * 403 rather than a silent success: an acknowledgement that appears to work but
   * records nothing is the worst outcome here, since the responder stops worrying
   * about the page while escalation still fires.
   */
  async ack(
    slug: string,
    incidentId: string,
    caller: { sub: string; email: string; displayName?: string },
  ): Promise<AckResult> {
    const tl = await this.timeline(slug, incidentId);
    const resolution = projectRoster(tl);
    const responder = resolution.responders.find((r) =>
      matchesResponderIdentity(r, { id: caller.sub, email: caller.email, displayName: caller.displayName }),
    );
    if (!responder) {
      throw new ForbiddenException('not a paged responder for this incident');
    }
    // The round is fixed by the read that just authorized this acknowledgement.
    // If a new paging round lands mid-call, this ack belongs to the round the
    // responder was actually answering — not the one that overtook it.
    return this.appendAckIfAbsent(slug, incidentId, responder.responderId, resolution.lookupSeq, 'room', caller.sub);
  }

  /**
   * Acknowledge the current page from the SLACK LINK (feature 055, US1/T009).
   *
   * The caller has no session — that is the whole point, since a paged responder
   * is holding a phone and a Slack notification. The ticket is therefore the
   * credential, and it is checked cost-ascending, cheapest first (the contract's
   * verification order): signature/audience/expiry (no I/O), then the incident it
   * names, then the roster, then idempotency, then the append.
   *
   * The ticket's `incidentId` must equal the one in the path. A signed ticket
   * proves Landfall minted it for SOME incident; without this equality check a
   * ticket for incident A, replayed against incident B's URL, would acknowledge
   * a page in B that its responder never answered — the same "the envelope's own
   * scope is authoritative" discipline the MCP consent decision point uses.
   *
   * Round matching is historical on purpose: the ticket names the round it was
   * minted for, and this appends an acknowledgement for THAT round. A responder
   * who answers late, after a re-page advanced the round, records the true fact
   * that they answered the earlier page — and `resolveAckState`'s round-scoping
   * means it does not suppress the escalation the newer page exists to trigger
   * (FR-005/SC-004). What it must never do is let a ticket acknowledge for a
   * responder who was not paged in that round (FR-006).
   */
  async ackFromTicket(slug: string, incidentId: string, ticket: string): Promise<AckResult> {
    const claims = await this.ackTickets.verifyAckTicket(ticket);
    if (claims.incidentId !== incidentId) {
      // Same fixed message as every other ticket-level rejection: this route is
      // unauthenticated and enumerable, so "valid ticket, wrong incident" must
      // not be distinguishable from "bad signature".
      throw new UnauthorizedException('Acknowledgement link is invalid or expired');
    }
    const tl = await this.timeline(slug, incidentId);
    const round = rosterHistory(tl).history.find((r) => r.lookupSeq === claims.resolutionSeq);
    const wasPaged = round?.responders.some((r) => r.responderId === claims.responderId) ?? false;
    if (!wasPaged) {
      throw new ForbiddenException('not a paged responder for this incident');
    }
    // Actor is the responder the ticket names — the honest answer, since a Slack
    // click carries no Landfall session to attribute this to. The event payload
    // records `channel: 'slack'` alongside it, so a postmortem can tell the two
    // acknowledgement surfaces apart.
    return this.appendAckIfAbsent(slug, incidentId, claims.responderId, claims.resolutionSeq, 'slack', claims.responderId);
  }

  /** `oncall.page.acknowledged` events on the timeline, as the fold reads them. */
  private ackEvents(tl: Array<{ type: string; payload: Record<string, unknown> }>): AckEventRef[] {
    return tl
      .filter((e) => e.type === ONCALL_EVENT_TYPES.pageAcknowledged)
      .map((e) => ({
        responderId: String(e.payload?.['responderId'] ?? ''),
        resolutionSeq: Number(e.payload?.['resolutionSeq']),
      }))
      .filter((a) => a.responderId !== '' && Number.isInteger(a.resolutionSeq));
  }

  /**
   * Append `oncall.page.acknowledged` for `(responderId, resolutionSeq)` unless the
   * timeline already has one — the whole at-most-once guarantee, with no ack table
   * and no in-memory flag (research.md R2). Both acknowledgement surfaces funnel
   * through here, which is what makes them agree (FR-009/FR-010).
   *
   * The re-check lives INSIDE the retry loop on purpose: two acknowledgements
   * racing (the Slack link on one replica, the room button on another) collide on
   * `expectedSeq`, and the loser re-reads, finds the winner's event, and reports
   * `alreadyAcknowledged` rather than appending a second one.
   */
  private async appendAckIfAbsent(
    slug: string,
    incidentId: string,
    responderId: string,
    resolutionSeq: number,
    channel: AckChannel,
    actorId: string,
  ): Promise<AckResult> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.timeline(slug, incidentId);
      if (resolveAckState(this.ackEvents(tl), responderId, resolutionSeq)) {
        return { responderId, resolutionSeq, channel, alreadyAcknowledged: true };
      }
      const ev = acknowledgedEvent(responderId, resolutionSeq, channel, new Date().toISOString());
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, actorId);
        return { responderId, resolutionSeq, channel, alreadyAcknowledged: false };
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read + re-check
        throw e;
      }
    }
    throw new ConflictException('could not record acknowledgement after retries');
  }

  /**
   * Draft a targeted, idempotent paging notification per still-unpaged responder
   * (FR-013/SC-007). Each draft carries the incident notice + a dashboard link + the
   * fixed edge-agent onboarding snippet (SC-003) and goes through the 009 gate
   * (simulation by default). Returns the drafts created this round.
   */
  async pageResponders(
    slug: string,
    incidentId: string,
    caller: { sub: string; email: string },
    responderId?: string,
  ): Promise<{ drafted: Array<{ messageId: string; responderId: string; idempotencyKey: string }> }> {
    const tl = await this.timeline(slug, incidentId);
    const resolution = projectRoster(tl);
    const targets = responderId ? resolution.responders.filter((r) => r.responderId === responderId) : resolution.responders;

    // Existing paging idempotency keys already on the timeline (multi-instance safe).
    const existingKeys = new Set(
      tl.filter((e) => e.type === COMMS_EVENT_TYPES.drafted).map((e) => String((e.payload as Record<string, unknown>).idempotencyKey ?? '')).filter(Boolean),
    );

    // Incident notice from current state (severity/entity), best-effort.
    const state = (await this.incidents.getState(slug, incidentId).catch(() => ({}))) as { state?: { severity?: string | null; entity?: string | null; impact?: string | null } };
    const notice = { severity: state?.state?.severity ?? undefined, entity: state?.state?.entity ?? undefined, impact: state?.state?.impact ?? undefined };

    // One incident-scoped share (dashboard link + onboarding snippet), injection-safe.
    const share = await this.edgeShare.mint(slug, incidentId, caller);
    const dashboardUrl = share.shareUrl;
    const onboardingSnippet = share.instructions;

    const drafted: Array<{ messageId: string; responderId: string; idempotencyKey: string }> = [];
    for (const responder of targets) {
      const key = pagingIdempotencyKey(incidentId, responder.responderId, resolution.lookupSeq);
      if (existingKeys.has(key)) continue; // at-most-once per responder per round
      // One ack link per (responder, round) — minted after the idempotency check
      // so a skipped responder costs nothing, and per responder because the
      // ticket names exactly who it can acknowledge for (FR-006). A minting
      // failure degrades to a pre-055 page rather than failing the page: an
      // un-acknowledgeable page still wakes someone up, and the room button
      // (US2) remains a way to answer it.
      const ackUrl = await this.ackTickets
        .mintAckLink(slug, incidentId, responder.responderId, resolution.lookupSeq)
        .catch(() => undefined);
      const contact = await this.contactFor(slug, responder);
      const page = buildPagingNotification({ incidentId, responder, resolutionSeq: resolution.lookupSeq, notice, dashboardUrl, onboardingSnippet, ackUrl, contact });
      const res = await this.comms.draft(slug, incidentId, caller.sub, { channel: page.channel, body: page.body, kind: 'page' }, {
        idempotencyKey: page.idempotencyKey,
        responderId: page.responderId,
        dashboardUrl: page.dashboardUrl,
        onboardingSnippet: page.onboardingSnippet,
        slackReachable: responder.slackReachable,
        // specs/20261017-oncall-contact-details (M4): kinds only.
        ...(page.contactChoice ? { contactChoice: page.contactChoice } : {}),
      });
      existingKeys.add(key);
      drafted.push({ messageId: res.messageId, responderId: responder.responderId, idempotencyKey: key });
    }
    return { drafted };
  }

  /**
   * Draft, APPROVE, and SEND one escalation-level page (feature 056,
   * research.md R9/FR-011a). Unlike {@link pageResponders} (which only DRAFTS
   * the initial page for a human to click approve on), this walks the FULL
   * feature-009 comms path — draft → approve → send — because the standing
   * approval (`EscalationApprovalService`) is precisely what authorizes
   * skipping the per-message human click for THIS narrow class of message
   * (Constitution Principle V — see plan.md's Constitution Check /
   * research.md R12). The caller (`EscalationSweepService`) MUST have already
   * verified a valid standing approval exists before calling this.
   *
   * Uses `escalationIdempotencyKey`, NOT `buildPagingNotification`'s own
   * default (plain `pagingIdempotencyKey`) — passing the default through
   * would collide a level-1 escalation page with the ORIGINAL page to the
   * same responder in the same round and get silently suppressed as a
   * duplicate (research.md R9).
   */
  async sendEscalationPage(
    slug: string,
    incidentId: string,
    args: {
      responder: OnCallResponder;
      level: number;
      resolutionSeq: number;
      chainSource: EscalationChainSource;
      policyRef: string;
      /** pluggable-core US4: which on-call provider owns `policyRef` (absent for a fallback chain). */
      providerId?: string;
      approvedByUserId: string;
      standingApprovalVersion: string;
      /**
       * specs/20261017-oncall-routing-autopage (review 3, 7, 8): set for a page
       * of a ROUTED chain. The authority is then the auto-page approval, not the
       * 056 standing approval: the draft is written by the system actor
       * `routing-auto-page`, approved under that named rule (kind `page`, one
       * person, never a human-only channel), and carries the approval's
       * `rulesVersion` and approver. `approvedByUserId` is that approver, whose
       * id mints the share link (the 056 precedent). The unreachable sentinel is
       * refused before anything is drafted.
       */
      routing?: { rulesVersion: string };
    },
  ): Promise<{ status: 'drafted-only' | 'sent' | 'rejected' | 'failed'; messageId: string; reason?: string }> {
    // Epic #640, senior design review M1: the idempotency key gains a chain
    // identity suffix ONLY for a `provider-policy` page — never for
    // `org-fallback`, the only chain source any incident has ever actually
    // used before this feature (research.md R2), so this fix cannot change
    // the key format of an already-in-flight incident's escalation at deploy
    // time. Without this, a responder at level 1 of BOTH the default chain
    // and a category-mapped chain would collide on the same key.
    const chainId =
      args.chainSource === 'provider-policy'
        ? chainIdentity({ source: args.chainSource, policyRef: args.policyRef, providerId: args.providerId })
        : undefined;
    const idempotencyKey = escalationIdempotencyKey(incidentId, args.responder.responderId, args.resolutionSeq, args.level, chainId);

    const state = (await this.incidents.getState(slug, incidentId).catch(() => ({}))) as {
      state?: { severity?: string | null; entity?: string | null; impact?: string | null; category?: string | null; categoryConfirmed?: boolean };
    };
    const notice = {
      severity: state?.state?.severity ?? undefined,
      entity: state?.state?.entity ?? undefined,
      impact: state?.state?.impact ?? undefined,
    };
    const share = await this.edgeShare.mint(slug, incidentId, { sub: args.approvedByUserId, email: '' });
    const dashboardUrl = share.shareUrl;
    const onboardingSnippet = share.instructions;
    const ackUrl = await this.ackTickets
      .mintAckLink(slug, incidentId, args.responder.responderId, args.resolutionSeq)
      .catch(() => undefined);

    // Epic #640, FR-009/research.md R6: state which policy/team this page
    // targeted and why, but ONLY when it was actually resolved via a
    // human-confirmed category mapping — no new plumbing (reuses the
    // `getState()` call above, already made for `notice`).
    const routedPolicy =
      args.chainSource === 'provider-policy' && state?.state?.categoryConfirmed && state?.state?.category
        ? { chainSource: args.chainSource, policyRef: args.policyRef, category: state.state.category }
        : undefined;

    const contact = await this.contactFor(slug, args.responder);
    const page = buildPagingNotification({
      incidentId,
      responder: args.responder,
      resolutionSeq: args.resolutionSeq,
      notice,
      routedPolicy,
      dashboardUrl,
      onboardingSnippet,
      ackUrl,
      contact,
    });

    // At-most-once (FR-008/SC-002), SAFE under true concurrency — unlike
    // `pageResponders()`'s single pre-check, this re-reads the timeline and
    // re-checks the idempotency key on EVERY retry attempt (the exact shape
    // `appendAckIfAbsent` already uses), so two sweep ticks racing on the
    // SAME (incident, responder, round, level) cannot both win: the loser's
    // `expectedSeq` OCC append fails, it re-reads, and now SEES the winner's
    // draft and returns `drafted-only` instead of appending a duplicate.
    // `CommsService.draft()` itself would NOT be safe here — its own retry
    // loop only re-checks `expectedSeq`, never the idempotency key, so two
    // concurrent callers that both passed an OUTER, one-time pre-check would
    // otherwise both succeed in drafting a duplicate (found by
    // oncall-escalation.integration-spec.ts's overlapping-tick test).
    // `draftMessageOnce` (comms/draft-once.ts) is this loop, extracted: it
    // re-reads and re-checks the key on every attempt. No in-flight grace here:
    // an existing draft is `drafted-only`, whatever it came to, as before.
    // FR-009: the extra payload fields an escalation page carries beyond a
    // regular page — level, chain provenance, and the standing-approval
    // version that authorized the automated send. Same convention feature
    // 028's paging already uses (extra fields merged onto the drafted
    // event's payload, never a parallel event family).
    // A routed page to nobody reachable is refused before it is drafted (review
    // 7): the rule never approves the `slack:unmatched:` sentinel, and a draft
    // that could never be sent would only sit on the timeline.
    if (args.routing && page.channel.startsWith('slack:unmatched:')) {
      return { status: 'rejected', messageId: '', reason: 'unreachable' };
    }
    const drafted = await draftMessageOnce(this.incidents, slug, incidentId, {
      idempotencyKey,
      channel: page.channel,
      body: page.body,
      kind: 'page',
      extra: {
        responderId: page.responderId,
        dashboardUrl: page.dashboardUrl,
        onboardingSnippet: page.onboardingSnippet,
        slackReachable: args.responder.slackReachable,
        escalationLevel: args.level,
        chainRef: { source: args.chainSource, policyRef: args.policyRef || undefined, ...(args.providerId ? { providerId: args.providerId } : {}) },
        ...(args.routing
          ? { rulesVersion: args.routing.rulesVersion, approvedByUserId: args.approvedByUserId, rule: ROUTING_AUTO_PAGE_RULE }
          : { standingApprovalVersion: args.standingApprovalVersion }),
        // specs/20261017-oncall-contact-details (M4): kinds only.
        ...(page.contactChoice ? { contactChoice: page.contactChoice } : {}),
      },
      actor: args.routing ? { type: 'system', id: ROUTING_AUTO_PAGE_RULE } : { type: 'human', id: args.approvedByUserId },
      ...(args.routing ? { inFlightGraceMs: ROUTED_PAGE_GRACE_MS } : {}),
    });
    if (drafted.status === 'existing') return { status: 'drafted-only', messageId: drafted.messageId };
    const { messageId, version } = drafted;

    const sender = args.routing ? ROUTING_AUTO_PAGE_RULE : args.approvedByUserId;
    try {
      const approveResult = args.routing
        ? await this.comms.approveByRule(slug, incidentId, messageId, version, ROUTING_AUTO_PAGE_RULE)
        : await this.comms.approve(slug, incidentId, args.approvedByUserId, messageId, version);
      if (approveResult.status !== 'approved') {
        return { status: 'rejected', messageId, reason: 'approve-failed' };
      }
    } catch (e) {
      if (!args.routing) throw e;
      return { status: 'rejected', messageId, reason: (e as Error).message || 'approve-failed' };
    }
    const sendResult = await this.comms.send(slug, incidentId, sender, messageId);
    if (sendResult.status !== 'sent') {
      // A canSend refusal (or adapter failure) is recorded on the timeline by
      // CommsService.send() itself (a `comms.message.failed` event, or the
      // rejection reason is simply not a `sent` status) — this is defensive,
      // not the expected path given steps above already checked the approval
      // gate, but it must never be silently swallowed.
      return { status: sendResult.status === 'failed' ? 'failed' : 'rejected', messageId, reason: sendResult.reason };
    }

    const pagedEvent = escalationPagedEvent(
      args.resolutionSeq,
      args.level,
      [args.responder.responderId],
      args.chainSource,
      args.policyRef,
      new Date().toISOString(),
      args.providerId,
    );
    await this.appendOcc(slug, incidentId, pagedEvent.type, pagedEvent.payload);

    return { status: 'sent', messageId };
  }

  /**
   * Ensure the dedicated Slack channel is bound to the incident. Uses the real
   * Slack adapter only when real egress is enabled; otherwise binds a clearly-
   * simulated channel ref. Idempotent — returns the existing binding if present.
   */
  async ensureChannel(slug: string, incidentId: string): Promise<{ channelRef: string; created: boolean }> {
    const timeline = await this.timeline(slug, incidentId);
    const existing = projectChannelMirror(timeline, await this.isOpen(slug, incidentId));
    if (existing) return { channelRef: existing.channelRef, created: existing.created };

    let channelRef: string;
    let created: boolean;
    // A demo room (specs/20261002-124029-practice-rooms, FR-026) never creates a
    // real channel in the organization's workspace: it binds the same simulated
    // ref an organization without real egress gets, so the flow can still be
    // walked through and nothing leaves the product.
    const real = isSyntheticTimeline(timeline) ? false : await this.integrations.isRealEgress(slug).catch(() => false);
    if (real) {
      // pluggable-core US4: the tenant's Slack chat port. "Not configured" binds a
      // simulated ref as before; any other failure (a real Slack API error) still
      // propagates, exactly as `ensureSlackChannel` did.
      let ensured: { channelRef: string; created: boolean } | undefined;
      try {
        ensured = await (await this.integrations.chatPort(slug, 'slack')).ensureChannel({ incidentId });
      } catch (e) {
        if (!(e instanceof ProviderNotConfiguredError)) throw e;
      }
      if (ensured) ({ channelRef, created } = ensured);
      else { channelRef = `sim-inc-${incidentId}`; created = true; }
    } else {
      channelRef = `sim-inc-${incidentId}`;
      created = true;
    }
    await this.appendOcc(slug, incidentId, channelBoundEvent(channelRef, created, new Date().toISOString()).type, { channelRef, created, at: new Date().toISOString() });
    return { channelRef, created };
  }

  // ---- Landfall Edge US8: the chat bridge's configuration surface ----

  /**
   * Bind this incident's chat channel as a BRIDGE (Landfall Edge US8, T195/T200).
   *
   * ⚠️ THIS IS A SEPARATE, EXPLICIT DECISION FROM {@link ensureChannel}, and the
   * separation is deliberate. Ensuring a channel is Landfall creating a place to
   * post a status; bridging is an organization deciding that INDIVIDUAL
   * incident entries — and, optionally, VOTES from that channel — flow between
   * the room and a customer workspace. Auto-bridging whatever channel happened
   * to be ensured would opt every existing feature-028 customer into a
   * behaviour they never asked for, silently, on their next incident.
   *
   * The channel DEFAULTS to the one `oncall.channel.bound` already names, so the
   * common path is one decision rather than a channel id to copy — this is the
   * "generalize the binding lookup so it is not exclusively `oncall.channel.
   * bound`" half of T195: the event still seeds the binding, and the index is
   * what an inbound delivery resolves by.
   *
   * ⚠️ `workspaceRef` IS REQUIRED AND IS NOT GUESSED. Chat channel ids are
   * issued per workspace, so a binding without one cannot be matched against an
   * inbound payload that carries the real workspace id — the vote would resolve
   * to nothing, on every click, with nothing failing. The setup guide tells the
   * admin where to find it.
   */
  async bindChatBridge(
    slug: string,
    incidentId: string,
    args: { workspaceRef: string; channelRef?: string; inboundVotesEnabled?: boolean },
  ): Promise<ChatBridgeBinding> {
    const workspaceRef = (args.workspaceRef ?? '').trim();
    if (!workspaceRef) {
      throw new ForbiddenException(
        'a chat bridge needs the workspace id its channel belongs to — without it an inbound vote resolves to nothing',
      );
    }
    const tenantId = await this.tenantId(slug);
    const bound = projectChannelMirror(await this.timeline(slug, incidentId), await this.isOpen(slug, incidentId));
    const channelRef = (args.channelRef ?? '').trim() || bound?.channelRef || '';
    if (!channelRef) {
      throw new ForbiddenException(
        'no channel is bound to this incident yet — ensure the channel first, or name one explicitly',
      );
    }
    return this.chatBridge.bind(tenantId, incidentId, {
      channelRef,
      workspaceRef,
      inboundVotesEnabled: args.inboundVotesEnabled ?? false,
      provider: 'slack',
    });
  }

  /** The binding and whether its standing approval is currently valid. Member-readable:
   * "will entries post by themselves, or wait for someone?" is a fact about the room. */
  async chatBridgeStatus(
    slug: string,
    incidentId: string,
  ): Promise<{ binding: ChatBridgeBinding | null; approval: BridgeApprovalStatus }> {
    const tenantId = await this.tenantId(slug);
    const binding = await this.chatBridge.findForIncident(tenantId, incidentId);
    return {
      binding,
      approval: binding ? this.chatBridge.approvalStatus(binding) : { valid: false, reason: 'no-approval' },
    };
  }

  /**
   * Grant the standing approval that lets bridged entries post without a
   * per-message click (Principle V; feature 056's mechanism).
   *
   * The version is computed SERVER-SIDE from the stored binding at request time
   * and never accepted from the caller — the same stale-body TOCTOU
   * `EscalationApprovalService.grant` refuses.
   */
  async grantChatBridgeApproval(slug: string, incidentId: string, actorUserId: string): Promise<ChatBridgeBinding> {
    const tenantId = await this.tenantId(slug);
    const binding = await this.chatBridge.findForIncident(tenantId, incidentId);
    if (!binding) throw new ForbiddenException('no chat bridge is bound to this incident');
    const displayName = await this.resolveActorName(actorUserId);
    return this.chatBridge.grantApproval(tenantId, binding.externalId, { userId: actorUserId, displayName });
  }

  /** Revoke it. Idempotent; the BINDING survives, and entries go back to being
   * drafted for a human — which is the safe state, not an outage. */
  async revokeChatBridgeApproval(slug: string, incidentId: string): Promise<ChatBridgeBinding | null> {
    const tenantId = await this.tenantId(slug);
    const binding = await this.chatBridge.findForIncident(tenantId, incidentId);
    if (!binding) return null;
    return this.chatBridge.revokeApproval(tenantId, binding.externalId);
  }

  /** Resolved server-side against `User.displayName ?? User.email` — never a
   * client's claim about itself. `EscalationApprovalService.resolveActorName`'s
   * shape; a standing approval that could not name its approver would be a
   * standing approval nobody granted. */
  private async resolveActorName(actorUserId: string): Promise<string> {
    const user = await this.prisma.user
      .findUnique({ where: { id: actorUserId }, select: { displayName: true, email: true } })
      .catch(() => null);
    return user?.displayName?.trim() || user?.email?.split('@')[0] || actorUserId;
  }

  private async tenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new ForbiddenException(`unknown organization "${slug}"`);
    return tenantId;
  }

  // ---- appends (optimistic-concurrency, system actor) ----

  private async appendOcc(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, ONCALL_ACTOR);
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append oncall event after retries');
  }
}

/** A native responder before any Slack lookup: honest `unmatched`, email kept,
 * the same widening a fallback-list entry gets. */
function nativeResponder(r: { id: string; name: string; email?: string; role: OnCallResponder['role']; escalationPolicyRef: string }, query: string): OnCallResponder {
  return {
    responderId: r.id,
    displayName: r.name,
    email: r.email,
    slackHandle: undefined,
    slackReachable: 'unmatched',
    role: r.role,
    escalationPolicyRef: r.escalationPolicyRef,
    provenance: { lookupSeq: -1, query },
  };
}

/** Whether two schedule resolutions say the same thing: outcome, schedule,
 * detail and who is on call (current and next shift, responders and times).
 * When and how the lookup ran (`at`, `query`, `lookupSeq`) is ignored. */
export function sameScheduleAnswer(
  a: Omit<ScheduleResolution, 'lookupSeq'>,
  b: Omit<ScheduleResolution, 'lookupSeq'>,
): boolean {
  const shift = (s: ScheduleResolution['current']) =>
    s ? { startsAt: s.startsAt, endsAt: s.endsAt, responders: s.responders.map((r) => r.responderId).sort() } : null;
  return (
    a.outcome === b.outcome &&
    a.scheduleRef === b.scheduleRef &&
    (a.detail ?? '') === (b.detail ?? '') &&
    JSON.stringify(shift(a.current)) === JSON.stringify(shift(b.current)) &&
    JSON.stringify(shift(a.next)) === JSON.stringify(shift(b.next))
  );
}
