// vetting.service.ts — the flag/vote/appeal/override write surface + read
// projections for confidence & context vetting (feature 029). All decision logic
// lives in the pure @landfall/vetting lib; this service only (a) resolves the
// actor's name/kind SERVER-SIDE (never trusting the client) so every event is
// attributed, (b) appends the immutable vetting events to the incident timeline
// (event-sourced, tenant-isolated via IncidentsService/RLS), and (c) when a
// flag/vote makes the corroborated policy cross, appends the derived
// `context.quarantined` event so quarantine is itself an auditable event.
//
// Safety: quarantine is HIDE-NOT-DELETE (we never mutate/delete the referenced
// timeline event — the enforcement filter simply excludes quarantinedSeqs). A
// vote only changes visibility/ingestion; it never turns context into an agent
// instruction. Humans can always restore/override (human-gated at the controller).
import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import {
  DEFAULT_POLICY,
  buildWrongContextSummary,
  computeDivergence,
  flaggedEvent,
  overrideEvent,
  pathConfidenceEvent,
  projectAttention,
  projectPathConfidence,
  projectVetting,
  quarantinedEvent,
  restoredEvent,
  votedEvent,
  type ActorRef,
  type ContextItemKind,
  type OverrideDecision,
  type QuarantinePolicy,
  type VettingEvent,
  type VoteStance,
} from '@landfall/vetting';
import { sanitizeDisplayName } from '@landfall/edge-consolidation';
import { AppConfigService } from '@landfall/config';
import { IncidentsService } from '../incidents/incidents.service';
import { AdmissionGateService } from './admission-gate.service';
import { ParticipantActorService } from './participant-actor.service';

/** Timeline event types that may be flagged (chat messages, findings, and
 * hypotheses — telemetry/metric query RESULTS are re-derivable data and are
 * NOT flaggable). #1033: a hypothesis used to be excluded here even though
 * ProvenanceRef.sourceType already recognizes 'hypothesis' as a claim kind —
 * so a wrong root-cause hypothesis had no way to ever BE quarantined, and any
 * widget echoing it (w-status, w-remediation) kept rendering it as current
 * indefinitely. Bucketed as the existing 'finding' ContextItemKind below,
 * same as every other agent-produced claim — this does not need a new kind.
 *
 * Main-Context Governance (research R2): `claim.staged` and `proposal.decided`
 * are the anchors of the two item kinds that can actually be IN the main
 * context — an admitted claim and an accepted verdict — and neither could be
 * flagged before, so "voted out after entering" was unreachable for exactly the
 * items it was specified for. Both now ride 029's unchanged path
 * (`context.flagged → voted → quarantined → restored`); quarantine is applied
 * before admission at the chokepoint, so a quarantined anchor leaves agent
 * context immediately, and `projectClaims` stays sticky and untouched. */
const FLAGGABLE_TYPES: ReadonlySet<string> = new Set([
  'chat.message',
  'agent.message',
  'agent.finding',
  'edge.finding',
  'agent.hypothesis.raised',
  'claim.staged',
  'proposal.decided',
]);

/** The anchors of items that live in the MAIN context. A `concur` vote on one
 * of these is a vote to remove it from what every agent reads, and the spec
 * (FR-006, research R3) requires that removal to carry a reason. Votes on chat
 * messages, findings and hypotheses keep 029's optional-reason behavior. */
const MAIN_CONTEXT_TYPES: ReadonlySet<string> = new Set(['claim.staged', 'proposal.decided']);

/** Bucket a flaggable event type into the vetting projection's item kind. */
function kindFor(type: string): ContextItemKind {
  if (type === 'chat.message' || type === 'agent.message') return 'chat.message';
  if (type === 'proposal.decided') return 'verdict';
  return 'finding';
}

const VETTING_ACTOR = 'vetting-service';

@Injectable()
export class VettingService {
  private readonly logger = new Logger(VettingService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly config: AppConfigService,
    private readonly participants: ParticipantActorService,
    // #250's attention read resolves the tenant's REAL admission gate, so a
    // claim is never reported as awaiting a vote it does not actually need.
    private readonly gate: AdmissionGateService,
  ) {}

  private policy(): QuarantinePolicy {
    return {
      threshold: this.config.vetting.threshold ?? DEFAULT_POLICY.threshold,
      minVoters: this.config.vetting.minVoters ?? DEFAULT_POLICY.minVoters,
    };
  }

  /**
   * Resolve the acting participant at write time (feature 024 + #249): a name
   * and a trustworthy kind, never a raw id and never the client's claim about
   * itself. An `agentInstanceId` proven against this incident's edge grant
   * resolves to `kind: 'agent'`, which is what keeps an agent's vote keyed
   * separately from its owner's and out of the human side of the quorum.
   */
  private actorFor(slug: string, incidentId: string, humanActorId: string, agentInstanceId?: string): Promise<ActorRef> {
    return this.participants.resolve(slug, incidentId, humanActorId, agentInstanceId);
  }

  private async timeline(slug: string, incidentId: string): Promise<VettingEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({
      seq: e.seq,
      type: e.type ?? '',
      actorType: (e.actorType as 'human' | 'system' | undefined) ?? undefined,
      actorId: e.actorId ?? undefined,
      occurredAt: e.occurredAt ?? undefined,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    }));
  }

  /** FLAG a context item as wrong/misleading (FR-001). Any participant. */
  async flag(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: { targetSeq: number; targetKind?: string; reason?: string; agentInstanceId?: string },
  ): Promise<{ ok: true; state: string }> {
    this.assertOpen(await this.timeline(slug, incidentId));
    const targetSeq = Number(body.targetSeq);
    if (!Number.isFinite(targetSeq)) throw new BadRequestException('targetSeq required');
    const tl = await this.timeline(slug, incidentId);
    const target = tl.find((e) => e.seq === targetSeq);
    if (!target) throw new BadRequestException('unknown targetSeq');
    if (!FLAGGABLE_TYPES.has(target.type)) {
      throw new BadRequestException(`only chat messages, findings, staged claims and verdicts can be flagged (not "${target.type}")`);
    }
    const targetKind: ContextItemKind = kindFor(target.type);
    const actor = await this.actorFor(slug, incidentId, humanActorId, body.agentInstanceId);
    // self-retraction (FR-014): the flagger IS the original poster of the target.
    const posterId = String((target.payload['humanActorId'] as string) ?? (target.actorType === 'human' ? target.actorId ?? '' : '') ?? '');
    const selfRetraction = !!posterId && posterId === humanActorId;

    const ev = flaggedEvent({ targetSeq, targetKind, reason: sanitizeReason(body.reason), selfRetraction, actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    const state = await this.reconcileQuarantine(slug, incidentId);
    return { ok: true, state: state.get(targetSeq) ?? 'flagged' };
  }

  /** VOTE concur/dissent on a flagged item (FR-002). One active vote per voter.
   *
   * Main-Context Governance: a `concur` on a main-context anchor (`claim.staged`,
   * `proposal.decided`) is a vote to REMOVE the item from every agent's
   * context, and it must say why — the reason is what the retraction delivery
   * and the post-incident record show a reader asking "why did this leave?".
   * The target is loaded the way `flag()` loads it, so an unknown seq is a 400
   * here too rather than a vote that dangles on nothing. */
  async vote(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: { targetSeq: number; stance?: string; reason?: string; agentInstanceId?: string },
  ): Promise<{ ok: true; state: string }> {
    this.assertOpen(await this.timeline(slug, incidentId));
    const targetSeq = Number(body.targetSeq);
    if (!Number.isFinite(targetSeq)) throw new BadRequestException('targetSeq required');
    const tl = await this.timeline(slug, incidentId);
    const target = tl.find((e) => e.seq === targetSeq);
    if (!target) throw new BadRequestException('unknown targetSeq');
    const stance: VoteStance = body.stance === 'dissent' ? 'dissent' : 'concur';
    const reason = sanitizeReason(body.reason);
    if (stance === 'concur' && MAIN_CONTEXT_TYPES.has(target.type) && !reason) {
      throw new BadRequestException('a reason is required to remove an item from the shared context');
    }
    const actor = await this.actorFor(slug, incidentId, humanActorId, body.agentInstanceId);
    const ev = votedEvent({ targetSeq, stance, reason, actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    const state = await this.reconcileQuarantine(slug, incidentId);
    return { ok: true, state: state.get(targetSeq) ?? 'flagged' };
  }

  /** RESTORE a quarantined item (human appeal, FR-008). Re-admits it. */
  async restore(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: { targetSeq: number; reason?: string; agentInstanceId?: string },
  ): Promise<{ ok: true; state: string }> {
    const targetSeq = Number(body.targetSeq);
    if (!Number.isFinite(targetSeq)) throw new BadRequestException('targetSeq required');
    const actor = await this.actorFor(slug, incidentId, humanActorId, body.agentInstanceId);
    // FR-008: an appeal RE-ADMITS quarantined context. An agent that could do it
    // could undo the room's decision alone, which is the mirror image of the
    // agent-alone quarantine the quorum forbids.
    this.participants.assertHumanDecision(actor, 'restoring quarantined context');
    const ev = restoredEvent({ targetSeq, reason: sanitizeReason(body.reason), actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { ok: true, state: 'restored' };
  }

  /** OVERRIDE the tally in either direction (human, beats tally, FR-009). */
  async override(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: { targetSeq: number; decision?: string; reason?: string; agentInstanceId?: string },
  ): Promise<{ ok: true; state: string }> {
    const targetSeq = Number(body.targetSeq);
    if (!Number.isFinite(targetSeq)) throw new BadRequestException('targetSeq required');
    const decision: OverrideDecision = body.decision === 'restore' ? 'restore' : body.decision === 'quarantine' ? 'quarantine' : (() => {
      throw new BadRequestException('decision must be "quarantine" or "restore"');
    })();
    const actor = await this.actorFor(slug, incidentId, humanActorId, body.agentInstanceId);
    // FR-009: an override BEATS the tally in either direction. The controller
    // header used to claim this was human-gated "by construction, because there
    // is no agent session" — untrue the moment edge sessions were admitted here.
    this.participants.assertHumanDecision(actor, 'overriding a vetting decision');
    const ev = overrideEvent({ targetSeq, decision, reason: sanitizeReason(body.reason), actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { ok: true, state: decision === 'restore' ? 'restored' : 'quarantined' };
  }

  /** Cast a confidence vote on a candidate path/hypothesis (US3, FR-011). Steering
   * signal only — this NEVER affects any item's quarantine state (FR-012). */
  async pathVote(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: { pathId?: string; label?: string; confidence?: number; agentInstanceId?: string },
  ): Promise<{ ok: true }> {
    this.assertOpen(await this.timeline(slug, incidentId));
    const pathId = sanitizeDisplayName(body.pathId, 120);
    if (!pathId) throw new BadRequestException('pathId required');
    const confidence = typeof body.confidence === 'number' ? body.confidence : 0;
    const actor = await this.actorFor(slug, incidentId, humanActorId, body.agentInstanceId);
    const ev = pathConfidenceEvent({ pathId, label: sanitizeDisplayName(body.label, 200) || pathId, confidence, actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { ok: true };
  }

  /** READ the current vetting state (items + quarantinedSeqs + open flag). */
  async getVetting(slug: string, incidentId: string) {
    const tl = await this.timeline(slug, incidentId);
    const projection = projectVetting(tl, { policy: this.policy() });
    return { items: projection.items, quarantinedSeqs: projection.quarantinedSeqs, incidentOpen: projection.incidentOpen };
  }

  /**
   * READ this participant's outstanding attention (story #203 / task #250):
   * staged claims awaiting their position, items they authored or cited that the
   * room has since flagged, and claims of theirs nearing the decay deadline.
   *
   * The participant is ALWAYS the verified session subject — passed down from
   * the controller, never taken from a query parameter, for the same reason
   * every write here resolves its actor server-side: an attention feed keyed on
   * a client-supplied identity is a read of somebody else's queue.
   *
   * It reads the tenant's REAL admission gate (`AdmissionGateService`) rather
   * than the pure lib's permissive default, so a claim can never be reported as
   * awaiting a vote it does not actually need — with the gate off everything is
   * admitted and `votesAwaited` is correctly empty.
   *
   * An AGENT reader (a verified `agentInstanceId`) is held to the admission
   * gate here exactly as it is on get_brief, get_updates and search: its vote
   * requests carry only claims it may already read (admitted, or staged by its
   * own human or by itself, or a staged plain observation while autonomous
   * mode is on, and not quarantined) and may count a vote on (never its own
   * person's, `onAuthorsSide`), and every other staged claim
   * awaiting a position arrives as a count in `waitingForPeople`, with no
   * statement, name or seq. The bridge prepends vote requests to the agent's
   * next tool result, so before this the channel handed every teammate's
   * staged statement straight into the agent's context. The narrowing lives in
   * `projectAttention` (keyed on the resolved actor's kind), so every other
   * caller of that projection gets it too. A human reader is unchanged.
   */
  async getAttention(slug: string, incidentId: string, humanActorId: string, agentInstanceId?: string) {
    const tl = await this.timeline(slug, incidentId);
    const gate = await this.gate.effectiveGate(slug);
    // #252 gives the deferred `agentInstanceId` its consumer: the bridge reads
    // this route for the piggyback and Stop-hook channels, and an agent asking
    // "what still needs MY vote?" must not be answered with its human's queue —
    // `quorum.ts` counts the two as distinct voters, so conflating them would
    // both hide a vote the agent still owes and show it one it cannot cast.
    //
    // The id is checked against the timeline grant by `ParticipantActorService`
    // exactly as the writes are (#249): an id that was never issued, or was
    // issued to another human or on another incident, is refused. Omitted, this
    // resolves to the human and behaves exactly as it did before.
    const actor = await this.actorFor(slug, incidentId, humanActorId, agentInstanceId);
    return projectAttention(tl, actor, {
      policy: this.policy(),
      admission: {
        policy: gate.policy,
        gateEnabled: gate.gateEnabled,
        ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      },
      now: new Date().toISOString(),
    });
  }

  /**
   * READ this edge investigator's divergence state (feature 20260812-010632,
   * US4/T039-T042): is `agentInstanceId`'s recent, consecutive `edge.query`
   * history drifting away from the room's currently-admitted causal claim(s)?
   *
   * Stateless by construction — see `libs/vetting/src/divergence.ts`'s file
   * header for why this needs no session-tracking object anywhere. Reads the
   * tenant's REAL admission gate, same as `getAttention` above (NOT
   * `RemediationService.approve()`'s deliberate `gateEnabled:true` override —
   * that decision is specific to a hard write-safety invariant; this is a
   * soft UX read, so it correctly follows the same real gate every other read
   * projection in this service already does).
   *
   * `agentInstanceId` absent (a plain web session, not an edge investigator)
   * ⇒ silently `{diverging: false}` — there is no per-investigator read
   * history to score without one, and the built-in diagnosis agent's own
   * `agent.query` events are never scored for divergence in the first place
   * (`divergence.ts`'s own doc comment; that is assertion A6's territory).
   *
   * `agentInstanceId` is verified against this incident's `edge.participant.
   * joined` grant via `actorFor` — the same #249/#252 discipline `getAttention`
   * applies — before it is trusted as a scope for "whose read history". An id
   * that was never issued, or was issued to another human or another
   * incident, is refused (`ParticipantActorService` throws), not silently
   * believed.
   */
  async getDivergence(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string | undefined) {
    if (!agentInstanceId) return { diverging: false as const };
    await this.actorFor(slug, incidentId, humanActorId, agentInstanceId);
    const tl = await this.timeline(slug, incidentId);
    const gate = await this.gate.effectiveGate(slug);
    return computeDivergence(tl, agentInstanceId, {
      admission: {
        policy: gate.policy,
        gateEnabled: gate.gateEnabled,
        ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      },
    });
  }

  /** READ the per-path confidence tallies (US3). */
  async getPaths(slug: string, incidentId: string) {
    const tl = await this.timeline(slug, incidentId);
    return projectPathConfidence(tl);
  }

  /**
   * READ the main room feed with quarantined items HIDDEN (moved to a labeled
   * "under review" area, NOT deleted — FR-005/FR-018). This is the server-side
   * feed projection the web renders; the raw timeline endpoint still returns every
   * event, so audit/replay stay intact (hide-not-delete). Quarantine reaches the
   * feed within the realtime window (SC-002); a restore re-admits it (SC-007).
   */
  async getFeed(slug: string, incidentId: string) {
    const tl = await this.timeline(slug, incidentId);
    const projection = projectVetting(tl, { policy: this.policy() });
    const quarantined = new Set(projection.quarantinedSeqs);
    const feed = tl.filter((e) => !quarantined.has(e.seq ?? -1));
    const underReview = tl.filter((e) => quarantined.has(e.seq ?? -1));
    return { feed, underReview, quarantinedSeqs: projection.quarantinedSeqs };
  }

  /** READ the end-of-incident wrong-context summary (also folded into the postmortem). */
  async getSummary(slug: string, incidentId: string) {
    const tl = await this.timeline(slug, incidentId);
    return buildWrongContextSummary(projectVetting(tl, { policy: this.policy(), incidentOpen: false }));
  }

  // ---- internals ----

  /**
   * After a flag/vote, recompute the projection and, for any item the corroborated
   * policy now quarantines by TALLY/self-retraction (not human override — which is
   * already its own event), append the derived `context.quarantined` event unless
   * one already covers the current transition. Returns targetSeq → current state.
   */
  private async reconcileQuarantine(slug: string, incidentId: string): Promise<Map<number, string>> {
    const tl = await this.timeline(slug, incidentId);
    const projection = projectVetting(tl, { policy: this.policy() });
    const states = new Map<number, string>();
    for (const item of projection.items) {
      states.set(item.targetSeq, item.state);
      if (item.state !== 'quarantined') continue;
      const lastQ = [...item.history].reverse().find((h) => h.state === 'quarantined');
      if (!lastQ || lastQ.trigger === 'human-override') continue; // override already emits its own event
      // Is there already a context.quarantined AFTER the latest restore/override for this item?
      const latestDecisionSeq = this.latestDecisionSeq(tl, item.targetSeq, ['context.restored', 'context.override']);
      const already = tl.some(
        (e) => e.type === 'context.quarantined' && Number((e.payload ?? {})['targetSeq']) === item.targetSeq && (e.seq ?? -1) > latestDecisionSeq,
      );
      if (already) continue;
      const ev = quarantinedEvent(
        { targetSeq: item.targetSeq, trigger: lastQ.trigger === 'self-retraction' ? 'self-retraction' : 'tally', rejectionReason: item.rejectionReason ?? '', tallySnapshot: item.tally },
        new Date().toISOString(),
      );
      await this.appendSystem(slug, incidentId, ev.type, ev.payload);
    }
    return states;
  }

  private latestDecisionSeq(tl: VettingEvent[], targetSeq: number, types: string[]): number {
    let max = -1;
    for (const e of tl) {
      if (types.includes(e.type) && Number((e.payload ?? {})['targetSeq']) === targetSeq) max = Math.max(max, e.seq ?? -1);
    }
    return max;
  }

  private assertOpen(tl: VettingEvent[]): void {
    const open = projectVetting(tl, { policy: this.policy() }).incidentOpen;
    if (!open) throw new ConflictException('incident is closed; vetting is frozen');
  }

  /** Append a HUMAN vetting event with optimistic-concurrency retry. */
  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append vetting event after retries');
  }

  /** Append a derived SYSTEM vetting event (the quarantine decision). */
  private async appendSystem(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, VETTING_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    this.logger.warn(`could not append derived ${type} after retries`);
  }
}

/** Sanitize a free-text reason: strip control chars, collapse whitespace, cap
 * length. Untrusted data — rendering still escapes; this only bounds it. */
function sanitizeReason(raw: unknown, max = 500): string {
  return String(raw ?? '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
