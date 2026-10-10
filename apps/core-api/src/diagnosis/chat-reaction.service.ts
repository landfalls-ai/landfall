// chat-reaction.service.ts — the system agent as a continuous chat participant
// (feature 026). Subscribes to the incident event stream (already published to
// NATS by the outbox relay), and on a HUMAN chat message in an OPEN incident
// that the addressing policy admits (specs/20260921-101054-war-room-chat-context
// FR-021: a directed address now; a bare question once no human has answered
// it within the grace; never plain human-to-human talk, never while the room's
// "Beacon is listening" is off unless addressed), posts a grounded
// `agent.message` reply and refreshes the w-status widget. Loop-safe (reacts
// only to human chat.message), at-most-once per message (event-sourced
// `agent.reaction {sourceSeq}` marker), rate-limited.
import { ConflictException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
// specs/20261010-cost-guardrails: the guard asked before this turn's model call.
import { AiGuardrailsService, type Reservation } from '../ai-guardrails/ai-guardrails.service';
import { AiGuardrailException } from '../ai-guardrails/ai-guardrail.exception';
import { isAgentBudgetStopped } from '../ai-guardrails/agent-budget-stopped';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { IncidentsService } from '../incidents/incidents.service';
import { ROOM_ACTIVITY_TYPES, agentStepPayload } from './diagnosis.service';
import { SignalsService } from '../signals/signals.service';
import { reactionVerdict, threadPausedRoots, threadRootResolver } from './reaction-policy';
import { projectListening, type FrameEvent } from '@landfall/context-frame';
import { buildLiveDataPorts, buildLiveScope, capabilitySources } from './live-data';
import { loadDiagnosisEngine } from './esm-loader';
import type { AgentContext, AgentPorts } from './agent-ports';
import { MODEL_PROVIDER, type ModelProviderPort } from './model-provider.token';
import { deriveOpeningNarrative, deriveLiveResources } from './opening-context';
import { withDeadline } from './run-deadline';
import { SharedRateWindow } from './shared-rate-window';
import {
  AGENT_MESSAGE_EVENT,
  AGENT_REACTION_EVENT,
} from './reaction-events';
import { STATUS_WIDGET_ID, STATUS_WIDGET_TITLE, STATUS_WIDGET_TYPE, statusWidgetLines, statusWidgetSourceSeqs, type InvestigationStatus } from './status-widget';
import { planRemediationRefresh } from './remediation-widget';
import { latestBeaconSuggestion, listableProposal } from './beacon-suggestions';
import { hypothesisClaimEvent } from './hypothesis-claim';
import { sanitizeHypothesisEvidence } from './hypothesis-evidence';
import { projectClaims, type VettingEvent } from '@landfall/vetting';
import { agentVisible, shadowExclusions, type SeqRow, type ViewerRef } from '../vetting/context-filter';
import { logShadowExclusions } from '../vetting/shadow-report';
import { AdmissionService } from '../vetting/admission.service';
import { OrgMemoryReadService } from '../org-memory/org-memory-read.service';
import { toIncidentDisplayIds } from '../org-memory/display-ids';
import { buildCodeFindingWidgetEvents } from './code-finding-widget-events';
import { WidgetBuildService } from '../dashboards/widget-build.service';
import type { AgentWidgetSpec } from '../dashboards/widget-request';
import { catalogForAgents } from '@landfall/widget-catalog';
import { withTimeout } from '../common/with-timeout';

const AGENT_ACTOR = 'diagnosis-agent';

/** `{ openedAt }` from the timeline's `incident.opened`, as ISO UTC; `{}` when it has none. */
export function openedAtOf(timeline: ReadonlyArray<{ type?: string; occurredAt?: unknown }>): { openedAt?: string } {
  const at = timeline.find((e) => e.type === 'incident.opened')?.occurredAt;
  const ms = at instanceof Date ? at.getTime() : typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? { openedAt: new Date(ms).toISOString() } : {};
}


/** A loose "has this happened before"-style question (FR-009) — deliberately
 * generous rather than a narrow keyword match, since a missed match just means
 * a normal reply with no memory reference, never a wrong answer. */
const HISTORY_QUESTION_RE = /\b(happened|seen|occurred?)\b.*\b(before|previously|again|prior)\b|\bhistory\b/i;

/** Wildcard subject for every tenant's incident events (streamKey `incident:{id}`). */
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

@Injectable()
export class ChatReactionService implements OnModuleInit {
  private readonly logger = new Logger(ChatReactionService.name);
  /** Incidents with a reaction currently in flight (one at a time each). */
  private readonly inFlight = new Set<string>();
  /**
   * specs/20260921-101054-war-room-chat-context (PR review finding, FR-021
   * fix): resolvers waiting for the CURRENT in-flight turn on an incident to
   * finish. A deferred (bare-question) wake that finds `inFlight` held by an
   * UNRELATED turn (e.g. a directed message claimed the incident after the
   * question's own grace started) must not be dropped for that reason alone —
   * see `waitForInFlight`/the `finally` block below, which is what populates
   * and drains this map.
   */
  private readonly inFlightWaiters = new Map<string, Array<() => void>>();

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly signals: SignalsService,
    private readonly admission: AdmissionService,
    private readonly orgMemory: OrgMemoryReadService,
    // Feature 20260904-130050: the one widget build path shared with the full run.
    private readonly widgetBuild: WidgetBuildService,
    // Feature 20260818-202035 (T002/T007): the cross-instance-safe replacement
    // for the in-process `recent` Map this file used to keep — see
    // shared-rate-window.ts's own docblock for why that was a real
    // Constitution Principle III gap once a "reaction" became a real, costed
    // LLM call instead of a free template render.
    private readonly rateWindow: SharedRateWindow,
    // pluggable-core T021: the resolved model provider whose `config` the ESM
    // engine's buildModel(config) takes (it reads no environment of its own).
    @Inject(MODEL_PROVIDER) private readonly modelProvider: ModelProviderPort,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the service without it;
    // `ai-guardrails-wiring.spec.ts` proves it resolves in the real module graphs.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 20260825-service-extraction-roadmap (design-review F14): this is a NATS
    // live reactor on an EPHEMERAL deliver-new consumer — every process that
    // subscribes reacts to every event, so the background worker importing
    // DiagnosisModule would produce DUPLICATE chat reactions without this
    // role gate. Unset BACKGROUND_ROLES = legacy (subscribe, exactly as
    // before); 'none' = this process leaves reactors to the worker.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('chat-reactive agent left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    if (!this.config.chatReaction.enabled) {
      this.logger.log('chat-reactive agent disabled (CHAT_REACTION_ENABLED=false)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`chat-reactive agent listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`chat-reaction subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  /** Handle one incident event; best-effort (throwing would nack + redeliver). */
  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== 'chat.message' || event.actorType !== 'human') return; // fast loop guard
      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      const status = await this.incidentStatus(slug, incidentId);
      const verdict = await this.verdictFor(slug, incidentId, event, status);
      if (verdict.kind === 'skip') return;
      if (verdict.kind === 'deferred') {
        // FR-021 / research R7: a bare question waits for a human answer. The
        // wait holds NO state — not `inFlight` (a directed message on the same
        // incident must still react meanwhile), nothing durable. After it, the
        // timeline is re-read: a human `chat.message` with a higher seq means
        // the room answered (or moved on), and Beacon stays quiet. The
        // at-most-once claim below remains the only correctness gate, so two
        // replicas waiting on the same message still produce one reply.
        await this.sleep(verdict.afterMs);
        if (await this.humanSpokeAfter(slug, incidentId, event.seq)) return;
        if (this.inFlight.has(incidentId)) {
          // PR review finding: an UNRELATED turn (e.g. a directed message
          // claimed after this question's grace started) can still be holding
          // `inFlight` at the exact moment the grace ends — dropping the
          // question here (the old behavior) silently loses it forever,
          // breaking FR-021's "a question nobody answers gets a reply" in
          // exactly the concurrent room this feature targets. Wait, bounded by
          // the same deadline a turn itself is held to
          // (`diagnosisRunTimeoutMs`, so this can never wait longer than the
          // OTHER turn is already allowed to run), for it to finish, then
          // RE-EVALUATE: a human may have answered while we waited
          // (supersession, checked again below), and the at-most-once claim()
          // below remains the only correctness gate against a double reply —
          // this wait only ever affects whether a genuinely unanswered
          // question gets its turn, never who is allowed to answer twice.
          const finished = await this.waitForInFlight(incidentId, this.config.diagnosisRunTimeoutMs);
          if (!finished) {
            this.logger.debug(
              `chat-reaction: deferred question on incident ${incidentId} (source seq ${event.seq}) abandoned — ` +
                'an unrelated turn was still in flight after the wait budget',
            );
            return;
          }
          if (await this.humanSpokeAfter(slug, incidentId, event.seq)) return;
        }
      }
      if (this.inFlight.has(incidentId)) {
        // Reached for a 'now' (directed) verdict racing another turn on the
        // same incident (pre-existing behavior, unchanged), OR for a
        // 'deferred' verdict in the rare window where a THIRD turn claimed
        // `inFlight` again between the wait above resolving and this check —
        // logged here too so a deferred question is never dropped silently.
        if (verdict.kind === 'deferred') {
          this.logger.debug(
            `chat-reaction: deferred question on incident ${incidentId} (source seq ${event.seq}) abandoned — ` +
              'another turn claimed inFlight again immediately after the wait',
          );
        }
        return;
      }

      this.inFlight.add(incidentId);
      try {
        // at-most-once: claim this source message via an event-sourced marker.
        const claimed = await this.claim(slug, incidentId, event.seq, String((event.payload as Record<string, unknown>)?.humanActorId ?? ''));
        if (!claimed) return; // another replica/delivery already handled it

        // FR-003: the rate check happens AFTER claim() succeeds, not before —
        // so budget is only spent on a message this instance actually commits
        // to handling (a message another replica already claimed never
        // touches the shared budget at all). Over budget is a real, honest
        // outcome the room is told about (analysis finding, spec.md FR-003:
        // "visibly deferred... never silently dropped"), not a silent no-op.
        // FR-009: a SECOND, independent budget keyed to this specific asker
        // (incidentId + humanActorId — the same key a sub-investigation is
        // itself keyed by, since a sub-investigation's questions are exactly
        // the questions that one investigator asks). Both gates must admit —
        // this bounds one person's own volume without weakening the shared
        // incident-wide cap (FR-003), and gives every investigator, sub or
        // not, an independent budget the rest of the room can't exhaust for
        // them and vice versa.
        // event.actorId is authoritative for a plain human chat.message (this
        // handler only ever reaches here for actorType==='human', per the
        // shouldReact gate above) — payload.humanActorId is never actually
        // set for this event type in practice (confirmed by direct re-read of
        // incidents.service.ts's appendEvent(): only edge-authored events set
        // it), kept only as a harmless fallback, not the primary source.
        const humanActorId = String(event.actorId ?? (event.payload as Record<string, unknown>)?.humanActorId ?? '');
        const admitted =
          (await this.rateWindow.tryAcquire(incidentId, this.config.chatReaction.maxPerMin)) &&
          (!humanActorId || (await this.rateWindow.tryAcquire(`${incidentId}:${humanActorId}`, this.config.chatReaction.maxPerMin)));
        if (!admitted) {
          await this.appendOcc(slug, incidentId, AGENT_MESSAGE_EVENT, {
            text: "I'm getting a lot of directed questions on this incident right now — I'll get to this one shortly. Feel free to ask again in a moment if it's urgent.",
            provenance: ['incident timeline'],
            inReplyToSeq: event.seq,
            at: new Date().toISOString(),
            synthesized: false,
            disclosedAsTemplated: true, // a genuine system notice, not an investigative answer
          }).catch(() => undefined);
          return;
        }

        try {
          // Feature 20260818-202035 (US3, T019/T020): the asking human's own
          // identity, threaded through for sub-investigation scoping — the
          // event's top-level actorId, NOT payload.humanActorId (only
          // edge-authored events carry that field; see ChatStream.tsx's
          // chatMessageHumanActorId docblock for the same real distinction,
          // caught once on each side of this feature independently).
          await this.react(slug, incidentId, String((event.payload as Record<string, unknown>)?.text ?? ''), event.seq, event.tenantId, event.actorId);
        } catch (err) {
          // #1303: once the message is claimed, silence must not be the failure
          // mode — the human asked the room a question and is watching for an
          // answer. Post an honest miss (an agent.message can never re-trigger
          // a reaction, so this cannot loop) and keep the error visible in logs.
          this.logger.warn(`chat reaction failed for ${incidentId}: ${(err as Error).message}`);
          await this.appendOcc(slug, incidentId, AGENT_MESSAGE_EVENT, {
            text: 'I hit an error answering that — try asking again in a moment.',
            provenance: ['incident timeline'],
            inReplyToSeq: event.seq,
            at: new Date().toISOString(),
            // Feature 20260812-010632 (US1/US3, T004): a canned miss, not a
            // model-generated answer — additive field, data-model.md §9.
            synthesized: false,
            // T034/FR-014: the disclosure marker libs/incident-sim's A7
            // assertion requires — `synthesized:false` alone records the
            // FACT for downstream consumers (canvas, terminal digest) to
            // read; this additionally confirms THIS event's own disclosure
            // obligation is discharged at its origin, so a consumer can
            // trust the marker's presence rather than re-deriving it.
            disclosedAsTemplated: true,
          }).catch(() => undefined);
          // 2026-09-29: no remediation refresh here. A failed turn suggested
          // nothing, and the lanes now carry only fixes Beacon suggested on
          // evidence (remediation-widget.ts), so a finding posted before the
          // question has nothing to change in them. This used to refresh
          // anyway, which is how a finding's keywords alone became a posted
          // "fast fix".
        }
      } finally {
        this.inFlight.delete(incidentId);
        // Wake anything waiting on THIS turn (waitForInFlight, above) — must
        // run after the delete above so a waiter that re-checks `inFlight`
        // the moment it wakes sees it already cleared.
        this.resolveInFlightWaiters(incidentId);
      }
    } catch (err) {
      this.logger.warn(`chat reaction error: ${(err as Error).message}`);
    }
  }

  /**
   * specs/20260921-101054-war-room-chat-context (PR review finding, FR-021
   * fix): wait, bounded by `ms`, for the incident's CURRENT in-flight turn (if
   * any) to finish. Resolves `true` once it finishes within the budget,
   * `false` if the budget runs out first (that turn may still be running —
   * the caller decides what to do, this never throws and never waits past
   * `ms`). Resolves `true` immediately when nothing is in flight for this
   * incident right now (nothing to wait for).
   */
  private waitForInFlight(incidentId: string, ms: number): Promise<boolean> {
    if (!this.inFlight.has(incidentId)) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (result: boolean) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      const timer = setTimeout(() => finish(false), ms);
      const waiters = this.inFlightWaiters.get(incidentId) ?? [];
      waiters.push(() => {
        clearTimeout(timer);
        finish(true);
      });
      this.inFlightWaiters.set(incidentId, waiters);
    });
  }

  /** Wake every `waitForInFlight` caller for `incidentId` — called from the
   * `finally` block once that incident's in-flight turn actually clears. */
  private resolveInFlightWaiters(incidentId: string): void {
    const waiters = this.inFlightWaiters.get(incidentId);
    if (!waiters?.length) return;
    this.inFlightWaiters.delete(incidentId);
    for (const wake of waiters) wake();
  }

  /**
   * specs/20260921-101054-war-room-chat-context (T035, FR-021): the pure
   * verdict, fed from the timeline this service already reads — the room's
   * listening state (`beacon.listening.changed`, human-only), the threads a
   * human has taken back since Beacon last spoke in them (rows BEFORE this
   * message, which is itself a human reply), and the organization's question
   * grace, falling back to `CHAT_REACTION_QUESTION_GRACE_MS`.
   */
  private async verdictFor(slug: string, incidentId: string, event: DomainEvent, status: string | null) {
    const mention = this.config.chatReaction.mention;
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const rows = tl as unknown as Array<{ seq?: number; type: string; actorType: string; payload?: Record<string, unknown> | null }>;
    const prior = rows.filter((e) => (e.seq ?? -1) < event.seq);
    return reactionVerdict(event, status, {
      mention,
      alwaysReply: this.config.chatReaction.alwaysReply,
      listening: projectListening(rows as unknown as FrameEvent[]),
      threadPausedRoots: threadPausedRoots(prior, mention),
      threadRootOf: threadRootResolver(rows),
      questionGraceMs: await this.questionGraceMs(event.tenantId),
    });
  }

  /**
   * The organization's `chatQuestionGraceMs` (governance setting), else the
   * environment default. PR review finding (non-blocking): this reads the
   * column directly via `orgByTenantId` — the same tenant-scoped helper the
   * slug lookup already uses — rather than calling
   * `OrganizationsService.getChatQuestionGraceMs(tenantId)`, which this same
   * feature added and which wraps the identical read. This is a DELIBERATE
   * module-boundary choice, not an oversight left over from before that
   * method existed: `DiagnosisModule` does not import `OrganizationsModule`
   * (and should not, to avoid a cross-module DI cycle — `OrganizationsModule`
   * has no reason to depend on diagnosis internals, so the dependency would
   * only ever run one way, but this file's existing convention throughout
   * — see `slugForTenant`/`orgNameForTenant` just below, which read
   * `orgByTenantId` directly for the exact same reason — is to reach the
   * `organization` row through this shared, dependency-free helper rather
   * than importing the owning module's service). If `OrganizationsModule`
   * is ever made importable here for another reason, switching this one
   * call to the named method is a pure simplification, not a correctness
   * fix — both paths read the same column with the same fallback.
   */
  private async questionGraceMs(tenantId: string): Promise<number> {
    const org = await orgByTenantId(this.prisma, tenantId, { chatQuestionGraceMs: true });
    const v = org?.chatQuestionGraceMs;
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : this.config.chatReaction.questionGraceMs;
  }

  /** True when a human `chat.message` landed after `seq` — the room answered
   * (or moved on), so a deferred question is left to the humans. */
  private async humanSpokeAfter(slug: string, incidentId: string, seq: number): Promise<boolean> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.some((e) => e.type === 'chat.message' && (e as { actorType?: string }).actorType === 'human' && (e.seq ?? -1) > seq);
  }

  /** Overridable in tests; a plain timer in production. */
  protected sleep(ms: number): Promise<void> {
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
  }

  /** Append the at-most-once marker; false if this sourceSeq was already claimed. */
  private async claim(slug: string, incidentId: string, sourceSeq: number, humanActorId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const already = tl.some(
        (e) => e.type === AGENT_REACTION_EVENT && (e.payload as Record<string, unknown> | null)?.['sourceSeq'] === sourceSeq,
      );
      if (already) return false;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: AGENT_REACTION_EVENT, expectedSeq, payload: { sourceSeq, humanActorId, at: new Date().toISOString() } },
          AGENT_ACTOR,
        );
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read + retry (may find the marker)
        throw e;
      }
    }
    return false;
  }

  /**
   * Feature 20260818-202035 (US1, T006): a genuine, tool-using LLM turn
   * answering the directed question — replacing the fixed-slot string
   * template feature 026 originally built here. Reuses this method's own
   * long-established evidence-assembly pipeline (admission/quarantine
   * filtering, findings/hypothesis/proposal extraction) to build a concise
   * `knownSoFar` summary the model starts from, then calls the diagnosis
   * engine's bounded single-turn entry point (`answerDirectedMessage`,
   * libs/diagnosis-agent/src/answer.mjs) with real, capability-scoped tools —
   * so a question requiring genuinely new evidence gets a genuinely new look,
   * not a recombination of what was already known (the exact gap this
   * feature exists to close).
   */
  private async react(slug: string, incidentId: string, question: string, inReplyToSeq: number, tenantId: string, humanActorId: string): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const p = (e: { payload?: unknown }) => (e.payload ?? {}) as Record<string, unknown>;
    // The SECOND agent-context assembly boundary — same composition, same order,
    // same viewer resolution as diagnosis.service.ts `ports.room.updates`:
    //
    //   feature 029 (SC-001) — drop QUARANTINED (voted-wrong) context first, so
    //     admission can never weaken it;
    //   feature 034 (SC-001) — then drop every claim that has not earned
    //     ADMISSION. The chat reactor is the SHARED agent: it has no owning
    //     human, so it sees NOBODY's staged claims.
    //
    // Applied BEFORE gathering findings/hypothesis/proposal, so nothing excluded
    // can be ingested or cited. Hide-not-delete; whatever passes is still
    // untrusted data (FR-007/SC-004, FR-017/SC-006).
    const gate = await this.admission.effectiveGate(slug).catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean });
    const viewer: ViewerRef = { agentInstanceId: AGENT_ACTOR, kind: 'agent' };
    const filterOpts = {
      ...('policy' in gate ? { policy: gate.policy } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
    };
    const timeline = tl as unknown as SeqRow[];
    const visible = agentVisible(timeline, viewer, filterOpts);
    // #253 — shadow mode REPORTS what an enforcing gate would have taken out of
    // this exact turn's context, and takes nothing out. `gate.mode` is 'shadow'
    // only when the tenant asked for it; every other mode makes this a no-op.
    logShadowExclusions(this.logger, { slug, incidentId, boundary: 'chat-reaction', viewerKind: 'agent' }, shadowExclusions(timeline, viewer, { ...filterOpts, shadow: 'mode' in gate && gate.mode === 'shadow' }));
    const findings = visible.filter((e) => e.type === 'agent.finding' || e.type === 'edge.finding');
    const hyp = [...visible].reverse().find((e) => e.type === 'agent.hypothesis.raised');
    // 2026-09-29: a suggested fix the model starts from is another
    // investigator's own `edge.action.proposed`, or one of Beacon's that rests
    // on evidence it read (beacon-suggestions.ts). A Beacon suggestion that
    // rests on nothing is not restated to the model as the room's suggested fix.
    const listable = listableProposal(timeline, visible, AGENT_ACTOR);
    const prop = [...visible].reverse().find((e) => (e.type === 'agent.remediation.proposed' || e.type === 'edge.action.proposed') && listable(e));

    const hypothesis = hyp ? String(p(hyp).statement ?? '') : '';
    const confidence = hyp && typeof p(hyp).confidence === 'number' ? ` (${Math.round(Number(p(hyp).confidence) * 100)}%)` : '';
    const proposal = prop ? String(p(prop).description ?? '') : '';
    const provenance = [
      ...new Set(findings.map((f) => String(p(f).resource ?? '')).filter(Boolean)),
    ];

    // Feature 054 (Story 3, FR-009): "has this happened before?" grounded in
    // this organization's own memory — a cited answer, or an honest "nothing
    // on record", never a fabricated one. Best-effort, same as ports.orgMemory
    // (FR-008's contract): a failure here degrades to "nothing on record"
    // exactly like a genuine empty result, never a blocking error.
    let orgHistoryLine = '';
    if (HISTORY_QUESTION_RE.test(question)) {
      const relevant = await withTimeout(this.orgMemory.findRelevant(tenantId, question), 1500, []);
      if (relevant.length) {
        // PR #464 review finding: raw incident UUIDs must never render into
        // human-facing chat text (feature 031/024) — `formatIncidentDisplayId`
        // via this shared helper, same as incident-reader.ts.
        const rawIds = [...new Set(relevant.flatMap((e) => e.sourceIncidentIds))];
        const orgName = await this.orgNameForTenant(tenantId);
        const displayIds = await toIncidentDisplayIds(this.prisma, tenantId, orgName, rawIds).catch(() => rawIds);
        orgHistoryLine = `We've seen this before: ${relevant.map((e) => e.title).join('; ')} (see ${displayIds.join(', ')}).`;
      } else {
        orgHistoryLine = 'Nothing like this is on record for this organization yet.';
      }
    }

    // Feature 20260818-202035 (US3, T019, FR-008): when the asker is a known
    // edge-joined investigator (has their OWN edge.* contributions on this
    // incident — a "sub-investigation" is exactly that investigator's own
    // trail, per investigators.ts's roster), surface a short summary of
    // THEIR OWN recent contributions specifically — so a question asked in
    // that context gets an answer genuinely scoped to what they've been
    // working on, not just generic room-wide grounding. This is additive
    // (never removes the shared incident context below, which remains
    // legitimately relevant to any question) and leaks nothing new: every
    // row it draws from already passed the SAME admission/quarantine filter
    // (`visible`) every other line in this method already uses.
    const ownContributions = humanActorId
      ? visible.filter((e) => (e.type ?? '').startsWith('edge.') && String(p(e).humanActorId ?? '') === humanActorId)
      : [];
    const ownContributionsLine = ownContributions.length
      ? `This investigator's own contributions so far: ${ownContributions
          .slice(-5)
          .map((e) => String(p(e).text ?? p(e).statement ?? p(e).description ?? e.type))
          .join('; ')}.`
      : '';

    // Feature 20260818-202035 (US1, T006): a concise, TRUSTED (server-computed
    // from the already admission/quarantine-filtered timeline, not typed by a
    // person this turn) summary the model starts from — saves it a mandatory
    // first read_room_activity round trip for context this method already has.
    const knownSoFar = [
      hypothesis ? `current hypothesis${confidence}: ${hypothesis}` : 'no confirmed hypothesis yet',
      `${findings.length} finding(s) so far`,
      proposal ? `suggested fix (apply outside Landfall): ${proposal}` : '',
      orgHistoryLine,
      ownContributionsLine,
    ]
      .filter(Boolean)
      .join('; ');

    const tenant = { tenantId, actorId: AGENT_ACTOR };
    const live = buildLiveDataPorts(this.signals, tenant, incidentId);
    const liveScope = await buildLiveScope(this.signals, tenant, incidentId);
    const openingNarrative = deriveOpeningNarrative(visible as unknown as { type?: string; actorType?: string; payload?: Record<string, unknown> | null }[]);
    const engine = await loadDiagnosisEngine();
    // pluggable-core T063 (research.md R14): typed against the CJS mirror of the
    // engine's ports.d.mts, same as the full run's construction in
    // diagnosis.service.ts.
    const ctx: AgentContext = {
      tenantId,
      incidentId,
      entityHint: openingNarrative.entityHint,
      scope: {
        capabilities: liveScope.capabilities,
        resources: deriveLiveResources(capabilitySources(liveScope.capabilities), engine.SCENARIO.ctx.scope.resources),
      },
      // Feature 20260904-130050: same catalog as the full investigation's ctx.
      widgetCatalog: catalogForAgents(),
      // The date as well as the time of day: without it Beacon wrote widget windows in 2024.
      now: new Date().toISOString(),
      ...openedAtOf(timeline),
    };

    // Every tool call the model makes narrates to the SAME agent.query timeline
    // shape diagnosis.service.ts's own full-investigation ports use, so a
    // directed reply's evidence trail looks identical on the timeline whether
    // it came from a full run or a single directed question.
    const toolProvenance: string[] = [...provenance];
    // Feature 20260920-132909 (US1): this run's own failed-tool-call resources,
    // the SAME #1103 mechanism diagnosis.service.ts's full-investigation ports
    // already track — this file never had it (corrected scope, research.md
    // Decision 2: the first design draft wrongly assumed it already did).
    // "Most recent, not monotonic" — a resource that fails then later
    // succeeds in the SAME run is no longer tainted.
    const erroredResources = new Set<string>();
    // #1032 parity with the full run: a resource this turn was refused can
    // never stand as a hypothesis's evidence (hypothesis-evidence.ts). Whether
    // a hypothesis is evidence-backed decides whether a fix resting on it is
    // ever suggested to the room (remediation-widget.ts).
    const deniedResources = new Set<string>();
    // 2026-09-29: this turn's own writes. A hypothesis and a suggestion land
    // in the order the engine made them (a suggestion rests on the hypothesis
    // raised before it), and every write has landed before the reply, the
    // status widget and the remediation refresh below read the timeline back.
    // They used to be fire-and-forget, so a refresh could run before the
    // suggestion it was meant to show had been appended.
    let ordered: Promise<unknown> = Promise.resolve();
    const inOrder = (write: () => Promise<unknown>): Promise<unknown> => (ordered = ordered.then(write, write));
    const pending: Array<Promise<unknown>> = [];
    // Whether the engine suggested a fix this turn (its propose_remediation
    // tool). Only such a turn may refresh the remediation lanes.
    let suggested = false;
    const ports: AgentPorts = {
      data: { query: live.query },
      ...(live.discover ? { discover: live.discover } : {}),
      // 20260906-204144-data-source-sdk (T034): the kind-based discovery ports.
      metrics: live.metrics,
      logs: live.logs,
      room: {
        updates: async (_c: unknown, sinceSeq: number) =>
          visible
            .filter((e) => (e.seq ?? -1) > sinceSeq && ROOM_ACTIVITY_TYPES.has(e.type ?? ''))
            .slice(-50)
            .map((e) => {
              const ep = p(e);
              return {
                seq: e.seq,
                type: e.type,
                who: [ep['humanActorId'], ep['edgeAgentLabel']].filter(Boolean).join(' · ') || undefined,
                text: String(ep['text'] ?? ep['statement'] ?? ep['description'] ?? ep['title'] ?? ep['resource'] ?? ''),
                ...((e as { staged?: boolean }).staged ? { staged: true } : {}),
              };
            }),
      },
      narrate: (e: { kind: string; source?: string; operation?: string; resource?: string; error?: string; text?: string }) => {
        // specs/20260921-101054-war-room-chat-context (research.md R5): a step
        // is progress narration, not a read. A directed chat turn has no
        // `agent.run.started` of its own, so its steps carry the reaction's
        // source message seq (the human message being answered) as `runSeq` —
        // the same identity the at-most-once `agent.reaction` claim uses.
        if (e.kind === 'step') {
          this.appendOcc(slug, incidentId, 'agent.step', agentStepPayload(e.text, inReplyToSeq))
            .catch((err: Error) => this.logger.warn(`agent.step append failed: ${err.message}`));
          return;
        }
        if (e.kind === 'query' && e.resource && !toolProvenance.includes(e.resource)) toolProvenance.push(e.resource);
        if (e.kind === 'query' && e.resource) erroredResources.delete(e.resource);
        if (e.kind === 'query-failed' && e.resource) erroredResources.add(e.resource);
        if (e.kind === 'denied' && e.resource) deniedResources.add(e.resource);
        // In order with the hypothesis and suggestion writes below: whether a
        // hypothesis cites evidence Beacon read is judged from the reads that
        // landed before it (beacon-suggestions.ts), so a read must not land
        // after the hypothesis that cites it.
        inOrder(() =>
          this.appendOcc(slug, incidentId, 'agent.query', {
            source: e.source,
            operation: e.operation,
            resource: e.resource,
            ...(e.kind === 'denied' ? { denied: true } : {}),
            ...(e.kind === 'query-failed' ? { failed: true, error: e.error } : {}),
          }),
        ).catch((err: Error) => this.logger.warn(`agent.query append failed: ${err.message}`));
      },
      finding: (f: Record<string, unknown>) => {
        const resource = typeof f.resource === 'string' ? f.resource : undefined;
        if (resource && !toolProvenance.includes(resource)) toolProvenance.push(resource);
        // Feature 20260920-132909 (US1): parity with diagnosis.service.ts's
        // own finding port, which this file never had — a finding citing a
        // resource whose last query in THIS run failed is flagged, never
        // discarded, so it can never stand in as evidence for a staged claim.
        const payload = resource && erroredResources.has(resource) ? { ...f, toolError: true } : f;
        // Feature 20260819 follow-up (closes research.md D4's documented
        // gap): a codeRef+snippet finding — now producible from a directed
        // chat reply's own post_finding tool call, not just a full
        // investigation — also gets a dedicated codeFinding canvas widget,
        // the SAME shortcut (no codegen pipeline) diagnosis.service.ts's
        // own finding port and edge.service.ts's contribute() both use.
        const write = this.appendOcc(slug, incidentId, 'agent.finding', payload)
          .then((findingSeq) => {
            const codeRef = payload['codeRef'] as Record<string, unknown> | undefined;
            const snippet = payload['snippet'] as Record<string, unknown> | undefined;
            if (!codeRef || !snippet) return undefined;
            const evs = buildCodeFindingWidgetEvents(findingSeq, codeRef, snippet);
            if (!evs) return undefined;
            return this.appendOcc(slug, incidentId, 'agent.widget.requested', evs.requested).then(() =>
              this.appendOcc(slug, incidentId, 'agent.widget.executed', evs.executed),
            );
          })
          .catch((err: Error) => this.logger.warn(`agent.finding/codeFinding-widget append failed: ${err.message}`));
        pending.push(write);
      },
      // A directed chat turn intentionally does NOT run the full codegen →
      // validate → sign → sandbox-execute pipeline `DiagnosisService.
      // buildAndRenderWidget` uses for a full investigation's widgets — that
      // pipeline is a Nest-DI-graph-scoped private method on that other
      // service, not something this lighter-weight turn should duplicate or
      // half-reimplement. If the model calls add_widget anyway, it gets an
      // honest 'no-data' widget (the SAME status WidgetCard.tsx already
      // renders as "No data for the incident window.") rather than either a
      // fabricated result or a silently swallowed request — never claim data
      // that was never actually fetched.
      // Feature 20260904-130050: a directed chat turn builds widgets through the
      // SAME shared pipeline as a full investigation (`WidgetBuildService`:
      // codegen → validate → sign → sandbox-execute against credential-proxied
      // data). Until now this port appended an honest but empty `no-data` card,
      // so "show me X" in chat could never put data on the canvas (senior
      // design review, finding 2). Fire-and-forget like the full run's port; the
      // real outcome threads back to add_widget/check_widget_status.
      widget: (w: AgentWidgetSpec) =>
        this.widgetBuild
          .buildAndRender(tenantId, ctx.scope, w, (type, payload) => this.appendOcc(slug, incidentId, type, payload), AGENT_ACTOR, incidentId)
          .catch((err: Error) => {
            this.logger.warn(`chat widget build failed: ${err.message}`);
            return { ok: false, stage: 'build' as const, error: err.message };
          }),
      hypothesis: (h: Record<string, unknown>) => {
        // #1032: a refused read is stripped from the cited evidence (and the
        // hypothesis marked `unsupported` if nothing is left), as in the full run.
        const sanitized = sanitizeHypothesisEvidence(h, deniedResources);
        // Feature 20260920-132909 (US1): same flag as the finding port above,
        // applied to a hypothesis's own cited evidence resources.
        const evidenceHadToolError =
          Array.isArray(sanitized.evidence) && (sanitized.evidence as unknown[]).some((e) => typeof e === 'string' && erroredResources.has(e));
        const payload = evidenceHadToolError ? { ...sanitized, toolError: true } : sanitized;
        inOrder(() => this.appendOcc(slug, incidentId, 'agent.hypothesis.raised', payload)).catch((err: Error) =>
          this.logger.warn(`agent.hypothesis.raised append failed: ${err.message}`),
        );
      },
      proposal: (pr: Record<string, unknown>) => {
        suggested = true;
        inOrder(() => this.appendOcc(slug, incidentId, 'agent.remediation.proposed', pr)).catch((err: Error) =>
          this.logger.warn(`agent.remediation.proposed append failed: ${err.message}`),
        );
      },
    };

    // specs/20261010-cost-guardrails: ask the guard here, and NOT at the top of this method (finding 4). A
    // reservation writes a ledger row that counts against the cap, so it must be made only when the very
    // next statement is the `try` that settles or fails it. It used to be made before the timeline load,
    // the admission filter and the port construction above, any of which can throw, and a throw there left
    // a `reserved` row that no one would ever settle, counting against the organization's cap for 24 hours.
    // A refusal is answered in the room with the specific reason, the same way the rate-limit notice above
    // is: a person asked a question and is watching for an answer, so silence is never the failure mode.
    // Not a model answer, so it is marked as a template notice.
    let reservation: Reservation | undefined;
    try {
      reservation = await this.guardrails?.reserve({
        tenantId,
        kind: 'chat',
        incidentId,
        actorId: humanActorId,
        modelId: this.modelProvider.config.modelId,
      });
    } catch (e) {
      if (!(e instanceof AiGuardrailException)) throw e;
      await this.appendOcc(slug, incidentId, AGENT_MESSAGE_EVENT, {
        text: e.refusal.message,
        provenance: ['incident timeline'],
        inReplyToSeq,
        at: new Date().toISOString(),
        synthesized: false,
        disclosedAsTemplated: true,
      }).catch(() => undefined);
      return;
    }
    const deadline = new AbortController();
    let answered: Awaited<ReturnType<typeof engine.answerDirectedMessage>>;
    try {
      answered = await withDeadline(
        engine.answerDirectedMessage(ctx, ports, {
          model: engine.buildModel(this.modelProvider.config),
          cancelSignal: deadline.signal,
          question,
          knownSoFar,
          // specs/20261010-cost-guardrails: the turn's ceiling, the fair share of the Bedrock quota,
          // and the ledger settle when it ends.
          ...(reservation && this.guardrails ? { budget: this.guardrails.buildBudget(reservation, tenantId, this.config.diagnosisRunTimeoutMs) } : {}),
        }),
        this.config.diagnosisRunTimeoutMs,
        deadline,
      );
    } catch (err) {
      if (isAgentBudgetStopped(err)) {
        // The budget cut the turn short (finding 10). The engine THROWS this rather than returning text,
        // so the stop message can never be posted as if the model had said it. Say why, as a template
        // notice, and stop: the ledger row was already settled as `stopped` by the engine.
        await this.appendOcc(slug, incidentId, AGENT_MESSAGE_EVENT, {
          text: err.stopped.message,
          provenance: ['incident timeline'],
          inReplyToSeq,
          at: new Date().toISOString(),
          synthesized: false,
          disclosedAsTemplated: true,
        }).catch(() => undefined);
        return;
      }
      // The engine's own `finally` settled the row as ok or stopped; a failed turn overrides that.
      await reservation?.markFailed();
      throw err;
    }
    const { text } = answered;
    // Every write this turn made has landed (or failed and been logged)
    // before anything below reads the timeline back.
    await Promise.all([...pending, ordered.catch(() => undefined)]);

    if (text) {
      // FR-001/FR-006: a genuine, model-synthesized reply — synthesized:true
      // is the corrected polarity (a7-templated-disclosure.ts filters on
      // synthesized===false as the TEMPLATE case; this is the opposite).
      await this.appendOcc(slug, incidentId, AGENT_MESSAGE_EVENT, {
        text,
        provenance: toolProvenance.length ? toolProvenance : ['incident timeline'],
        inReplyToSeq,
        at: new Date().toISOString(),
        synthesized: true,
        disclosedAsTemplated: false,
      });
    } else {
      // FR-007: the model produced no final text (cancelled, tool-only turn,
      // or a genuine dead end) — an honest miss, not silence. This IS the
      // template-shaped notice case (synthesized:false), same contract as
      // the pre-existing honest-miss path in onEvent's catch block.
      await this.appendOcc(slug, incidentId, AGENT_MESSAGE_EVENT, {
        text: "I looked into that but couldn't put together a clear answer — try rephrasing, or ask me to check a specific signal.",
        provenance: ['incident timeline'],
        inReplyToSeq,
        at: new Date().toISOString(),
        synthesized: false,
        disclosedAsTemplated: true,
      });
    }

    // The status card as the room stands after this turn. 2026-09-29: its
    // suggested fix (and the "fix suggested" phase) is Beacon's latest
    // suggestion resting on evidence it read, the same source as the
    // remediation lanes (beacon-suggestions.ts). It used to be the latest
    // `agent.remediation.proposed` or `edge.action.proposed` of any author, so
    // a fix the lanes refused, or another investigator's, read as Beacon's.
    // The hypothesis is read after the turn too, through the same admission
    // filter as above, so the card does not pair this turn's fix with the
    // previous turn's hypothesis.
    const after = await this.incidents.getTimeline(slug, incidentId);
    const hypAfter = [...agentVisible(after as unknown as SeqRow[], viewer, filterOpts)].reverse().find((e) => e.type === 'agent.hypothesis.raised');
    const hypothesisAfter = hypAfter ? String(p(hypAfter).statement ?? '') : '';
    const suggestion = latestBeaconSuggestion(after, AGENT_ACTOR);
    await this.upsertStatus(slug, incidentId, {
      phase: suggestion ? 'fix suggested' : hypothesisAfter ? 'hypothesis formed' : 'investigating',
      findings: after.filter((e) => e.type === 'agent.finding' || e.type === 'edge.finding').length,
      hypothesis: hypothesisAfter,
      // #1033: same widget, same quarantine-awareness as the initial run.
      hypothesisSeq: hypAfter?.seq,
      proposal: suggestion?.description ?? '',
      proposalHypothesisSeq: suggestion?.hypothesis.seq,
    });

    // feature 027, narrowed 2026-09-29: the remediation lanes change only when
    // Beacon suggested a fix THIS turn, and then only to carry that fix when it
    // rests on an evidence-backed hypothesis (remediation-widget.ts). A turn
    // that answered a question, posted a finding or raised a hypothesis without
    // suggesting anything posts no suggestion and leaves the widget as it was.
    // Every turn used to run this, and a keyword in any finding was enough to
    // post a canned rollback. This path runs ONLY for a human question in an
    // OPEN incident (shouldReact gate), so tracks freeze once it's closed.
    if (suggested) await this.refreshRemediation(slug, incidentId);
  }

  /**
   * feature 027: put a fix Beacon just suggested on evidence into its lane and
   * refresh the w-remediation widget. Called only after a turn in which the
   * engine suggested something. Suggest-only: Landfall never approves or runs a
   * remediation (constitution v2.0.0, Principle V).
   */
  private async refreshRemediation(slug: string, incidentId: string): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    // Only a NEW evidence-backed suggestion is planned; nothing new, nothing
    // appended (no "nothing to suggest yet" line, no widget re-render).
    const plan = planRemediationRefresh(tl, incidentId, AGENT_ACTOR, { suggestionsOnly: true });
    if (!plan.widgetExecuted) return;

    // Feature 20260812-010632 (US2, T023): the SAME structural claim-staging
    // this feature adds to diagnosis.service.ts's own refreshRemediation() —
    // duplicated here rather than shared, matching this pair of files'
    // existing convention of each keeping its own copy of this method. A
    // chat-triggered remediation refresh must not be a second call site the
    // gate's evidence requirement can be forgotten at (research.md D5).
    for (const p of plan.proposals) {
      if (p.payload['track'] !== 'production-mitigation' || p.payload['kind'] !== 'action') continue;
      const provenance = (p.payload['provenance'] as Array<{ sourceType?: string; sourceSeq?: number; quote?: string }> | undefined) ?? [];
      const hypRef = provenance.find((r) => r.sourceType === 'hypothesis' && typeof r.sourceSeq === 'number');
      if (!hypRef?.sourceSeq) continue;
      const claimSeq = await this.stageClaimForHypothesis(slug, incidentId, hypRef.sourceSeq, hypRef.quote ?? '');
      p.payload['provenance'] = [{ sourceType: 'hypothesis', sourceSeq: claimSeq, quote: hypRef.quote ?? '' }];
    }

    for (const ev of plan.proposals) await this.appendOcc(slug, incidentId, ev.type, ev.payload);
    if (plan.widgetRequested) await this.appendOcc(slug, incidentId, plan.widgetRequested.type, plan.widgetRequested.payload);
    await this.appendOcc(slug, incidentId, plan.widgetExecuted.type, plan.widgetExecuted.payload);
  }

  /** See diagnosis.service.ts's identical method for the full rationale (why
   * this bypasses AdmissionService.stage()'s edge-grant verification). */
  private async stageClaimForHypothesis(slug: string, incidentId: string, hypothesisSeq: number, quote: string): Promise<number> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const events = tl as unknown as VettingEvent[];
    const existing = projectClaims(events, { gateEnabled: true }).claims.find((c) =>
      c.provenance.some((r) => r.sourceType === 'hypothesis' && r.sourceSeq === hypothesisSeq),
    );
    if (existing) return existing.seq;

    // The hypothesis in its own words; the link to it is the provenance ref
    // (hypothesis-claim.ts has why the old `Hypothesis (seq N):` prefix went).
    const ev = hypothesisClaimEvent(tl, hypothesisSeq, quote, new Date().toISOString());
    // appendOcc() (unlike diagnosis.service.ts's append()) returns void, not
    // the landed seq — retry the same OCC loop locally so the caller gets the
    // claim's actual seq to redirect the proposal's provenance at.
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl2 = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl2.length ? Math.max(...tl2.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, AGENT_ACTOR);
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException(`could not stage claim for hypothesis seq ${hypothesisSeq} after retries`);
  }

  /** Upsert the single w-status widget to the latest state (feature 024/026). */
  private async upsertStatus(
    slug: string,
    incidentId: string,
    s: InvestigationStatus,
  ): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const hasWidget = tl.some(
      (e) => e.type === 'agent.widget.requested' && (e.payload as Record<string, unknown> | null)?.['widgetId'] === STATUS_WIDGET_ID,
    );
    if (!hasWidget) {
      await this.appendOcc(slug, incidentId, 'agent.widget.requested', { widgetId: STATUS_WIDGET_ID, widgetType: STATUS_WIDGET_TYPE, title: STATUS_WIDGET_TITLE });
    }
    await this.appendOcc(slug, incidentId, 'agent.widget.executed', { widgetId: STATUS_WIDGET_ID, type: STATUS_WIDGET_TYPE, status: 'rendered', data: { lines: statusWidgetLines(s) }, sourceSeqs: statusWidgetSourceSeqs(s) });
  }

  // ---- helpers ----

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303: this was a bare read that matched ZERO rows under FORCE RLS on
    // dev, so every reaction died silently at `if (!slug) return`.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }

  /** Feature 054: org name for `formatIncidentDisplayId` — falls back to an
   * empty string (which that function itself renders as "Incident N"). */
  private async orgNameForTenant(tenantId: string): Promise<string> {
    const org = await orgByTenantId(this.prisma, tenantId, { name: true });
    return org?.name ?? '';
  }

  private async incidentStatus(slug: string, incidentId: string): Promise<string | null> {
    try {
      const res = (await this.incidents.getState(slug, incidentId)) as { state?: { status?: string | null } };
      return res?.state?.status ?? 'open';
    } catch {
      return null; // unknown incident → don't react
    }
  }

  /** Append with optimistic-concurrency retry (system actor = the agent).
   * Returns the seq the event landed at — feature 20260819 follow-up needs
   * it (a codeRef+snippet finding's own landed seq feeds the codeFinding
   * widget's data.findingSeq + a stable widgetId), same reason
   * diagnosis.service.ts's own `append` returns it. Widened from `void`;
   * every pre-existing caller either `.catch()`s or discards the resolved
   * value, so this is additive. */
  private async appendOcc(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, AGENT_ACTOR);
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException(`could not append ${type} after retries`);
  }
}
