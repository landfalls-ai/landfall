// admission.service.ts — the claim write surface + read projections for the
// context-confidence fabric (feature 034).
//
// All decision logic lives in the pure @landfall/vetting lib. This service only:
//   (a) resolves the acting participant's name/kind SERVER-SIDE — a client-supplied
//       displayName or kind is never trusted, because "who corroborated this" is
//       load-bearing for the admission decision;
//   (b) appends the immutable, attributed claim events to the incident timeline
//       (event-sourced, tenant-isolated via IncidentsService/RLS); and
//   (c) recomputes `projectClaims(timeline)` after every write and appends the
//       DERIVED `claim.admitted` / `claim.demoted` events when the bar crosses —
//       so admission and demotion are auditable events, never side effects. This
//       mirrors exactly how the shipped VettingService appends
//       `context.quarantined`.
//
// It deliberately has no access to the approval/remediation surfaces. Admission
// is a membership decision about shared context; it is NOT approval (FR-020),
// and the cleanest way to keep that true is for this service to be structurally
// incapable of touching approval state.
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  admittedEvent,
  autonomousModeDisabledEvent,
  autonomousModeEnabledEvent,
  buildConsideredNotAdmitted,
  CLAIM_EVENT_TYPES,
  demotedEvent,
  KIND_POLICIES,
  onAuthorsSide,
  policyTightenedEvent,
  positionEvent,
  projectClaims,
  splitStatement,
  stagedEvent,
  voterKey,
  withdrawnEvent,
  type ActorRef,
  type ClaimClass,
  type ClaimsProjection,
  type EngagementKind,
  type Position,
  type ProvenanceRef,
  type VettingEvent,
} from '@landfall/vetting';
import { AUTHORIZER, orgObject, userSubject, type Authorizer } from '@landfall/auth';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import {
  AdmissionGateService,
  type EffectiveGate,
  type StoredAdmissionPolicy,
} from './admission-gate.service';
import { ParticipantActorService } from './participant-actor.service';

const ADMISSION_ACTOR = 'admission-service';

/** The refusal an admin sees when direct admission is off for their
 * organization (feature 20260904-095747, D2 / FR-009, `contracts/admin-admit.md`).
 * Names the setting so the reader knows where to turn it back on. */
export const ADMIN_ADMIT_OFF_MESSAGE = 'Direct admission by admins is off for this organization (Settings → Governance)';

/** The refusal a non-admin sees on an admit decision, through EITHER route
 * (feature 20260904-095747, D2: "non-admins never see it"). */
export const ADMIN_ADMIT_FORBIDDEN_MESSAGE = 'admitting an item directly is reserved for an organization admin';
// Feature 20260920-132909 (US2): enabling is the bar-WEAKENING direction (the
// same tier as override({decision:'admit'})); disabling only ever restores
// the stricter default and needs no admin check, mirroring tighten()'s own
// loosen-vs-tighten asymmetry.
export const AUTONOMOUS_MODE_ENABLE_FORBIDDEN_MESSAGE = 'turning on autonomous mode is reserved for an organization admin';

/** The refusal a person sees voting on a claim their own agent posted.
 * Posting a finding already counts as its author's vote (2026-09-28 rule,
 * `libs/vetting/src/governance.ts`); a second vote from the same side is
 * never counted by `decideAdmission`, so the server says so instead of
 * recording it and answering 2xx. */
export const OWN_AGENT_VOTE_MESSAGE = 'Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.';

/** The same refusal, worded for the author voting on its own claim: the
 * authoring agent instance, or a person on a claim they staged by hand. */
export const AUTHOR_VOTE_MESSAGE = 'Posting this already counted as your vote. It needs a vote from someone other than you.';
/** @deprecated kept for existing importers; the same text as `AUTHOR_VOTE_MESSAGE`. */
export const AUTHOR_AGENT_VOTE_MESSAGE = AUTHOR_VOTE_MESSAGE;

/** The refusal an agent sees voting on a claim the person it acts for staged
 * by hand (2026-09-29). The agent votes for that person, whose post already
 * counted, so the claim still needs someone else. */
export const OWN_PERSON_VOTE_MESSAGE = 'The person you act for posted this, so it already counts as their vote. It needs a vote from someone other than them.';

/**
 * Whether `voter`'s position on a claim by `author` is a second vote from the
 * author's side, which `decideAdmission` never counts (FR-007: any second vote
 * by the author is refused). The side is `onAuthorsSide`, the one rule the
 * bar, the tally, the brief and the record all count by:
 *   - the author itself: the same voter key, whether the author is the
 *     authoring agent instance or a person who staged it by hand;
 *   - a person (non-agent) voting on a claim the agent acting for them posted;
 *   - an agent voting on a claim the person it acts for staged by hand
 *     (2026-09-29).
 * A sibling agent of the same person (another instance) is NOT the author of
 * an agent's claim and stays allowed, as does anyone else.
 */
export function isAuthorsOwnVote(voter: ActorRef, author: ActorRef | undefined): boolean {
  return onAuthorsSide(voter, author);
}

/** The refusal text for a vote `isAuthorsOwnVote` refuses. */
export function authorsOwnVoteMessage(voter: ActorRef, author: ActorRef): string {
  if (voterKey(voter) === voterKey(author)) return AUTHOR_VOTE_MESSAGE;
  if (author.kind === 'agent' && voter.kind !== 'agent') return OWN_AGENT_VOTE_MESSAGE;
  if (author.kind !== 'agent' && voter.kind === 'agent') return OWN_PERSON_VOTE_MESSAGE;
  return AUTHOR_VOTE_MESSAGE;
}

// The gate resolution itself moved to AdmissionGateService — see that file's
// header for why. Re-exported here so existing importers are unaffected.
export type { EffectiveGate, StoredAdmissionPolicy };

@Injectable()
export class AdmissionService {
  private readonly logger = new Logger(AdmissionService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly gate: AdmissionGateService,
    private readonly participants: ParticipantActorService,
    // Both from GLOBAL modules (AuthModule, PersistenceModule), so no module
    // import is added and the EdgeModule ring `edge.module.ts` documents is
    // untouched. Used only by `assertOrgAdmin` below.
    @Inject(AUTHORIZER) private readonly authz: Authorizer,
    private readonly prisma: PrismaService,
  ) {}

  // ---- effective policy -------------------------------------------------

  /** The EFFECTIVE gate for a tenant (delegated — see AdmissionGateService). */
  async effectiveGate(slug: string, kind: EngagementKind = 'incident'): Promise<EffectiveGate> {
    return this.gate.effectiveGate(slug, kind);
  }

  // ---- writes -----------------------------------------------------------

  /** STAGE a claim (FR-001). It does NOT enter the feed or any other
   * participant's agent context until it earns admission. */
  async stage(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: {
      claimClass?: string;
      statement?: string;
      provenance?: ProvenanceRef[];
      descriptorRef?: string;
      contradicts?: number[];
      confidence?: number;
      agentInstanceId?: string;
      /** Feature 20260904-095747 (FR-006): reuse a still-staged claim by the
       * same author with the identical statement instead of staging twice. */
      reuseIfStaged?: boolean;
    },
  ): Promise<{ ok: true; claimSeq: number; state: string; reused?: true }> {
    const tl = await this.timeline(slug, incidentId);
    this.assertOpen(tl, slug);
    // Spec 20260929-230000: the one-line statement (checks, reuse, class) and,
    // in the event, the as-written text beside it (`splitStatement`, applied by
    // `stagedEvent` from the raw input so its line breaks survive).
    const raw = String(body.statement ?? '');
    const { statement } = splitStatement(raw);
    if (!statement) throw new BadRequestException('statement required');

    const actor = await this.actorFor(slug, incidentId, humanActorId, body?.agentInstanceId);
    if (body.reuseIfStaged) {
      const sameAuthor = (a: { humanActorId?: string; agentInstanceId?: string; kind?: string }): boolean =>
        a.kind === actor.kind && a.humanActorId === actor.humanActorId && (a.agentInstanceId ?? '') === (actor.agentInstanceId ?? '');
      const existing = projectClaims(tl as unknown as VettingEvent[], { gateEnabled: true }).claims.find(
        (c) => c.state === 'staged' && c.statement === statement && sameAuthor(c.author),
      );
      if (existing) return { ok: true, claimSeq: existing.seq, state: 'staged', reused: true };
    }
    const provenance = sanitizeProvenance(body.provenance);
    const ev = stagedEvent(
      {
        // FR-018 / research.md D11: an ABSENT class is inferred CONSERVATIVELY —
        // never lower than the text supports — so an agent cannot obtain an
        // observation's cheap bar simply by omitting the field.
        claimClass: inferClass(body.claimClass, statement),
        statement: raw,
        provenance,
        // Feature 20260920-132909 (US1): computed ONCE, here, against the full
        // raw timeline this method already fetched — never re-derived on a
        // later read (a downstream, possibly-filtered events array would give
        // a different answer; see data-model.md's "Tool-error taint" section).
        taintedByToolError: computeToolErrorTaint(provenance, tl as unknown as VettingEvent[]),
        ...(body.descriptorRef ? { descriptorRef: sanitizeText(body.descriptorRef, 200) } : {}),
        contradicts: (body.contradicts ?? []).map(Number).filter((n) => Number.isFinite(n)),
        // Main-Context Governance FR-004: the proposer's stated confidence rides
        // the staged payload (clamped to [0,1] by `stagedEvent`) and is never
        // read by `decideAdmission` — the evidence lattice stays the room's
        // derived answer, and the two are shown as separate labeled values.
        ...(typeof body.confidence === 'number' && Number.isFinite(body.confidence) ? { confidence: body.confidence } : {}),
        actor,
      },
      new Date().toISOString(),
    );
    const claimSeq = await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    const projection = await this.reconcile(slug, incidentId);
    return { ok: true, claimSeq, state: projection.claims.find((c) => c.seq === claimSeq)?.state ?? 'staged' };
  }

  /** CORROBORATE or CONTEST a staged claim (FR-006/FR-006a). One active position
   * per participant — a re-submission replaces, never accumulates, so a flooder
   * cannot admit anything alone (invariant 9). */
  async position(
    slug: string,
    incidentId: string,
    humanActorId: string,
    claimSeq: number,
    body: { position?: string; reason?: string; agentInstanceId?: string },
  ): Promise<{ ok: true; state: string }> {
    const tl = await this.timeline(slug, incidentId);
    this.assertOpen(tl, slug);
    const staged = this.assertClaim(tl, claimSeq);
    const position: Position = body.position === 'contest' ? 'contest' : 'corroborate';
    const actor = await this.actorFor(slug, incidentId, humanActorId, body?.agentInstanceId);
    // `decideAdmission` excludes a vote by the claim's author and by the human
    // an agent-authored claim's agent acts for. Recording such a vote and
    // answering 2xx told the voter it counted when it never could, so the
    // same two cases are refused here, before anything is appended. The
    // counting rule itself is unchanged; this only stops the silent no-op.
    const author = this.claimAuthor(tl, staged);
    if (isAuthorsOwnVote(actor, author)) throw new ConflictException(authorsOwnVoteMessage(actor, author));
    const ev = positionEvent({ claimSeq, position, reason: sanitizeText(body.reason, 500), actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    const projection = await this.reconcile(slug, incidentId);
    return { ok: true, state: projection.claims.find((c) => c.seq === claimSeq)?.state ?? 'staged' };
  }

  /** WITHDRAW a claim — author only. Hides content, never deletes the event. */
  async withdraw(slug: string, incidentId: string, humanActorId: string, claimSeq: number, agentInstanceId?: string): Promise<{ ok: true; state: string }> {
    const tl = await this.timeline(slug, incidentId);
    this.assertOpen(tl, slug);
    const staged = this.assertClaim(tl, claimSeq);
    const authorId = String((staged.payload ?? {})['humanActorId'] ?? '');
    if (!authorId || authorId !== humanActorId) throw new ForbiddenException('only the claim’s author may withdraw it');
    // Deliberately NOT gated to humans: withdrawing is retracting your OWN
    // claim, not deciding anyone else's, and an agent that staged something it
    // has since disproved should be able to take it back. The author check
    // above is the real constraint.
    const actor = await this.actorFor(slug, incidentId, humanActorId, agentInstanceId);
    const ev = withdrawnEvent({ claimSeq, actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    await this.reconcile(slug, incidentId);
    return { ok: true, state: 'withdrawn' };
  }

  /** HUMAN OVERRIDE in either direction (FR-009, invariant 2). Beats the computed
   * decision, and is not undone by decay or by a failed verification. Only a
   * human reaches this path — there is no agent session on the controller. */
  async override(
    slug: string,
    incidentId: string,
    humanActorId: string,
    claimSeq: number,
    body: { decision?: string; reason?: string; agentInstanceId?: string },
  ): Promise<{ ok: true; state: string }> {
    const tl = await this.timeline(slug, incidentId);
    this.assertClaim(tl, claimSeq);
    if (body.decision !== 'admit' && body.decision !== 'demote') {
      throw new BadRequestException('decision must be "admit" or "demote"');
    }
    const actor = await this.actorFor(slug, incidentId, humanActorId, body?.agentInstanceId);
    // Invariant 2: an override BEATS the computed decision. The header above
    // said "only a human reaches this path — there is no agent session on the
    // controller"; an incident-scoped edge session is exactly that, so the
    // assumption is now an assertion.
    this.participants.assertHumanDecision(actor, 'overriding an admission decision');
    const reason = sanitizeText(body.reason, 500);
    if (body.decision === 'admit') {
      // Feature 20260904-095747 (D2): an admit is an ADMIN decision, through
      // either route. The dedicated `/admit` route declares it
      // (`@RequirePermission('admin')`); the legacy `/override {admit}` route
      // carries only the class-level `member` requirement, so the same
      // relation is asserted HERE, where both routes meet, and a plain member
      // is refused with the 403 the guard would have given. Role first, then
      // the setting: a member learns nothing about the org's configuration.
      await this.assertOrgAdmin(slug, humanActorId);
      // Feature 20260904-095747 (D2, FR-009): direct admission is an ORG
      // SETTING, default on. The check lives HERE, not only on the dedicated
      // `/admit` route, so the legacy `/override {admit}` path cannot bypass
      // it. Read through the gate service (Prisma + RLS) rather than
      // OrganizationsService, which would close a module cycle (research R2).
      if (!(await this.gate.adminAdmitEnabled(slug))) {
        throw new ConflictException(ADMIN_ADMIT_OFF_MESSAGE);
      }
      // Spec edge case: an admit racing a corroboration that already met the
      // bar enters ONCE, with whichever write landed first. A claim whose
      // latest decision is already `claim.admitted` is left as it is — no
      // second entry, no second reason.
      if (this.latestDecisionType(tl, claimSeq) === CLAIM_EVENT_TYPES.admitted) {
        return { ok: true, state: 'admitted' };
      }
    }
    const at = new Date().toISOString();
    const ev =
      body.decision === 'admit'
        ? admittedEvent({ claimSeq, trigger: 'human-override', actor, ...(reason ? { reason } : {}) }, at)
        : demotedEvent({ claimSeq, trigger: 'human-override', shortfall: { text: reason || 'Demoted by a human override.', missing: {} }, actor }, at);
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { ok: true, state: body.decision === 'admit' ? 'admitted' : 'staged' };
  }

  /**
   * ENABLE autonomous mode (feature 20260920-132909, US2, FR-005/FR-007): a
   * human explicitly, durably turns on agent-only admission of plain
   * `observation` claims for this room. Never inferred from activity, timing,
   * or presence — this is the only way it turns on. Bar-WEAKENING, so it
   * gets the SAME guard tier as `override({decision:'admit'})` above
   * (`assertHumanDecision` + `assertOrgAdmin`) — an edge session that omits
   * `agentInstanceId` resolves to `kind: 'member'` and would pass a bare
   * human check, but can never satisfy `admin`, closing the residual
   * `ParticipantActorService` documents. Reconciling immediately after the
   * toggle (rather than leaving it for the next unrelated write) makes any
   * ALREADY-qualifying staged claim admit durably and attributedly in this
   * same call — the deliberate, honest effect of the toggle, not a silent
   * side effect discovered on a later read.
   */
  async enableAutonomousMode(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: { reason?: string; agentInstanceId?: string },
  ): Promise<{ ok: true }> {
    const tl = await this.timeline(slug, incidentId);
    this.assertOpen(tl, slug);
    const actor = await this.actorFor(slug, incidentId, humanActorId, body?.agentInstanceId);
    this.participants.assertHumanDecision(actor, 'turning on autonomous mode');
    await this.assertOrgAdmin(slug, humanActorId, AUTONOMOUS_MODE_ENABLE_FORBIDDEN_MESSAGE);
    const reason = sanitizeText(body.reason, 500);
    const ev = autonomousModeEnabledEvent({ actor, ...(reason ? { reason } : {}) }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    await this.reconcile(slug, incidentId);
    return { ok: true };
  }

  /**
   * DISABLE autonomous mode. Any human/member may do this regardless of admin
   * status — disabling only ever restores the stricter default, the same
   * loosen-vs-tighten asymmetry `tighten()` already establishes. Gated on
   * `assertOpen` like `tighten()` (an engagement-wide policy toggle, not a
   * per-claim correction like `override()`, which deliberately isn't).
   * Reconciling here is a no-op for anything already durably admitted (the
   * sticky mechanism — `liveAdmitEvent` never re-derives from a live
   * recomputation once a `claim.admitted` event exists) and correctly drops
   * anything that was only ever a live, not-yet-reconciled computation.
   */
  async disableAutonomousMode(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: { agentInstanceId?: string },
  ): Promise<{ ok: true }> {
    const tl = await this.timeline(slug, incidentId);
    this.assertOpen(tl, slug);
    const actor = await this.actorFor(slug, incidentId, humanActorId, body?.agentInstanceId);
    this.participants.assertHumanDecision(actor, 'turning off autonomous mode');
    const ev = autonomousModeDisabledEvent({ actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    await this.reconcile(slug, incidentId);
    return { ok: true };
  }

  /** Per-engagement policy tightening (FR-030). STRICTER ONLY — a loosening
   * payload is accepted and then ignored by the projection, so there is no way
   * to weaken this engagement's bar by writing an event. */
  async tighten(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: { bars?: Record<string, unknown>; reason?: string; agentInstanceId?: string },
  ): Promise<{ ok: true }> {
    const tl = await this.timeline(slug, incidentId);
    this.assertOpen(tl, slug);
    const actor = await this.actorFor(slug, incidentId, humanActorId, body?.agentInstanceId);
    // Tightening only ever raises the bar, so an agent doing it is not unsafe —
    // but it is still a policy decision about the engagement rather than a
    // position on a claim, and every other such decision here is a human's.
    this.participants.assertHumanDecision(actor, 'tightening the admission policy');
    const ev = policyTightenedEvent({ bars: (body.bars ?? {}) as never, reason: sanitizeText(body.reason, 500), actor }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { ok: true };
  }

  // ---- reads ------------------------------------------------------------

  /** The claims projection for this engagement (FR-022). Every participant in the
   * response is a displayName/kind — never a raw id (FR-024). */
  async getClaims(slug: string, incidentId: string) {
    const tl = await this.timeline(slug, incidentId);
    const projection = await this.projectFrom(tl, slug);
    // Main-Context Governance FR-004/FR-005: the STATED confidence lives on the
    // `claim.staged` payload and is deliberately not part of the lib's `Claim`
    // (admission never reads it). Surface it next to — never merged into — the
    // derived evidence level, under the same `statedConfidence` name the
    // governance projection uses for the same value.
    const stated = new Map<number, number>();
    for (const e of tl) {
      if (e.type !== CLAIM_EVENT_TYPES.staged || typeof e.seq !== 'number') continue;
      const c = e.payload['confidence'];
      if (typeof c === 'number' && Number.isFinite(c)) stated.set(e.seq, c);
    }
    return {
      claims: projection.claims.map((c) => (stated.has(c.seq) ? { ...c, statedConfidence: stated.get(c.seq) } : c)),
      admittedSeqs: projection.admittedSeqs,
      staleSeqs: projection.staleSeqs,
      pendingStagedCount: projection.claims.filter((c) => c.state === 'staged').length,
      engagementOpen: projection.engagementOpen,
      gateEnabled: projection.gateEnabled,
      // #253 — in shadow the two above are exactly their gate-OFF values, so the
      // staging area stays hidden and nothing moves; these two are what let the
      // feed badge a row "would be held in staging" without changing where it is.
      mode: projection.mode,
      wouldExcludeSeqs: projection.wouldExcludeSeqs,
      policy: projection.policy,
      // Feature 20260920-132909 (US2/FR-011): always visible, never hidden.
      isAutonomousModeOn: projection.isAutonomousModeOn,
    };
  }

  /** The "why is this here?" payload (FR-022) / the author's shortfall (FR-023). */
  async getExplanation(slug: string, incidentId: string, claimSeq: number) {
    const projection = await this.project(slug, incidentId);
    const claim = projection.claims.find((c) => c.seq === claimSeq);
    if (!claim) throw new NotFoundException(`no claim at seq ${claimSeq}`);
    return {
      claimSeq,
      class: claim.class,
      state: claim.state,
      author: claim.author,
      stale: claim.stale ?? false,
      evidenceAgeMs: claim.evidenceAgeMs,
      outcome: claim.outcome,
      history: claim.history,
    };
  }

  /** The segregated close-out appendix (FR-033). NEVER fed to any agent (FR-036). */
  async getConsideredNotAdmitted(slug: string, incidentId: string) {
    return buildConsideredNotAdmitted(await this.project(slug, incidentId, { engagementOpen: false }));
  }

  // ---- internals --------------------------------------------------------

  private async project(slug: string, incidentId: string, over?: { engagementOpen?: boolean }): Promise<ClaimsProjection> {
    return this.projectFrom(await this.timeline(slug, incidentId), slug, over);
  }

  /** `project()` over an already-loaded timeline, for a read that also needs
   * the raw events (so it is one timeline read, not two that could disagree). */
  private async projectFrom(tl: VettingEvent[], slug: string, over?: { engagementOpen?: boolean }): Promise<ClaimsProjection> {
    const gate = await this.effectiveGate(slug);
    return projectClaims(tl, {
      policy: gate.policy,
      gateEnabled: gate.gateEnabled,
      // #253 — shadow computes the real-bars decision alongside the pass-through
      // one. `reconcile()` below still returns early on `!gateEnabled`, which is
      // false in shadow, so a report-only run appends NO `claim.admitted` and no
      // `claim.demoted`: it observes the timeline without writing to it.
      shadow: gate.mode === 'shadow',
      ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
      ...(over ?? {}),
    });
  }

  /**
   * After any write, recompute the projection and materialize its derived
   * transitions as events:
   *   • a claim that now clears the bar gets a `claim.admitted`;
   *   • a claim the projection has DEMOTED (decay / failed verification) gets a
   *     `claim.demoted` — this is what makes invariant 14 real: a time-triggered
   *     transition is never a silent disappearance from shared context.
   * Idempotent: an event is only appended when it is not already the claim's
   * latest admission-affecting event.
   */
  private async reconcile(slug: string, incidentId: string): Promise<ClaimsProjection> {
    const projection = await this.project(slug, incidentId);
    if (!projection.gateEnabled) return projection;

    const tl = await this.timeline(slug, incidentId);
    for (const claim of projection.claims) {
      if (claim.state !== 'admitted') continue;
      if (this.latestDecisionType(tl, claim.seq) === CLAIM_EVENT_TYPES.admitted) continue;
      const ev = admittedEvent({ claimSeq: claim.seq, trigger: claim.outcome?.trigger ?? 'bar-met', outcomeSnapshot: claim.outcome }, new Date().toISOString());
      await this.appendSystem(slug, incidentId, ev.type, ev.payload);
    }
    for (const pending of projection.pendingDemotions) {
      if (this.latestDecisionType(tl, pending.claimSeq) === CLAIM_EVENT_TYPES.demoted) continue;
      const ev = demotedEvent({ claimSeq: pending.claimSeq, trigger: pending.trigger, shortfall: pending.shortfall }, new Date().toISOString());
      await this.appendSystem(slug, incidentId, ev.type, ev.payload);
    }
    return projection;
  }

  /** The type of the newest admission-affecting event for a claim, if any. */
  private latestDecisionType(tl: VettingEvent[], claimSeq: number): string | undefined {
    let best: { seq: number; type: string } | undefined;
    for (const e of tl) {
      if (e.type !== CLAIM_EVENT_TYPES.admitted && e.type !== CLAIM_EVENT_TYPES.demoted && e.type !== CLAIM_EVENT_TYPES.withdrawn) continue;
      if (Number((e.payload ?? {})['claimSeq']) !== claimSeq) continue;
      const seq = e.seq ?? -1;
      if (!best || seq > best.seq) best = { seq, type: e.type };
    }
    return best?.type;
  }

  /** A claim's author, derived exactly as the projection (and so the
   * admission decision) derives it, with the staged payload as a fallback. */
  private claimAuthor(tl: VettingEvent[], staged: VettingEvent): ActorRef {
    const projected = projectClaims(tl, { gateEnabled: true }).claims.find((c) => c.seq === staged.seq)?.author;
    if (projected) return projected;
    const p = staged.payload ?? {};
    return {
      humanActorId: String(p['humanActorId'] ?? ''),
      agentInstanceId: String(p['agentInstanceId'] ?? ''),
      displayName: String(p['displayName'] ?? ''),
      kind: p['kind'] as ActorRef['kind'],
    };
  }

  private assertClaim(tl: VettingEvent[], claimSeq: number): VettingEvent {
    if (!Number.isFinite(claimSeq)) throw new BadRequestException('claimSeq required');
    const staged = tl.find((e) => e.seq === claimSeq && e.type === CLAIM_EVENT_TYPES.staged);
    if (!staged) throw new NotFoundException(`no claim at seq ${claimSeq}`);
    return staged;
  }

  private assertOpen(tl: VettingEvent[], _slug: string): void {
    if (!projectClaims(tl, { gateEnabled: true }).engagementOpen) {
      throw new ConflictException('engagement is closed; admission is frozen');
    }
  }

  /**
   * The SAME check `PoliciesGuard` runs for `@RequirePermission('admin',
   * { objectType: 'organization' })`: the caller's `user:<id>` subject must
   * hold the `admin` relation on `organization:<tenantId>` in OpenFGA. The org
   * owner is written as FGA `admin` at creation, so "owner or admin" is this
   * one relation, and an invited `responder`/member is not. Default-deny: an
   * unknown slug, a guest subject (no tuple) or an FGA error all refuse.
   */
  private async assertOrgAdmin(slug: string, humanActorId: string, message: string = ADMIN_ADMIT_FORBIDDEN_MESSAGE): Promise<void> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    const allowed = tenantId
      ? await this.authz.check(userSubject(humanActorId), 'admin', orgObject(tenantId))
      : false;
    if (!allowed) throw new ForbiddenException(message);
  }

  /**
   * Resolve the acting participant at WRITE time (feature 024 + #249), so the
   * payload — and every downstream reader and every admission decision —
   * carries a name and a trustworthy kind, never a raw id and never a client's
   * claim about itself. An `agentInstanceId` proven against this incident's
   * edge grant resolves to `kind: 'agent'`; without that, an edge agent's
   * corroboration would count as a human one and satisfy the bar's
   * human-in-the-chain requirement on its own.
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

  /** Append a HUMAN claim event with optimistic-concurrency retry. Returns the
   * seq it landed on — which IS the claim's identity for a `claim.staged`. */
  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<number> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append claim event after retries');
  }

  /** Append a DERIVED system event (the admission/demotion decision). */
  private async appendSystem(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, ADMISSION_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    this.logger.warn(`could not append derived ${type} after retries`);
  }
}

/** The shipped default policy table, re-exported for the admin surface. */
export const DEFAULT_KIND_POLICIES = KIND_POLICIES;

/**
 * Conservative class inference (research.md D11). An ABSENT or unrecognized
 * class must never resolve to the cheapest bar — a claim that reads causal or
 * directive gets the causal/directive bar even if the caller said nothing.
 */
function inferClass(declared: string | undefined, statement: string): ClaimClass {
  if (declared === 'observation' || declared === 'correlation' || declared === 'causal' || declared === 'directive') return declared;
  const s = statement.toLowerCase();
  if (/\b(roll ?back|restart|scale|deploy|disable|delete|revert|failover|apply|run|execute)\b/.test(s)) return 'directive';
  return 'causal'; // the conservative default — never `observation`
}

/** Untrusted free text: strip control chars, collapse whitespace, bound length. */
function sanitizeText(raw: unknown, max: number): string {
  return String(raw ?? '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function sanitizeProvenance(raw: unknown): ProvenanceRef[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 20).map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    return {
      sourceType: (['finding', 'hypothesis', 'telemetry', 'chat', 'artifact', 'claim'].includes(String(o['sourceType'])) ? o['sourceType'] : 'finding') as ProvenanceRef['sourceType'],
      ...(Number.isFinite(Number(o['sourceSeq'])) ? { sourceSeq: Number(o['sourceSeq']) } : {}),
      quote: sanitizeText(o['quote'], 300),
    };
  });
}

/**
 * Feature 20260920-132909 (US1): does any provenance entry cite a timeline
 * event whose payload is marked `toolError: true`? Called ONCE, at
 * claim-staging time, against the full raw timeline this method already
 * fetched — the result is stamped onto the claim's own `claim.staged`
 * payload (`stagedEvent`'s `taintedByToolError` input) and never re-derived
 * later. Producer-agnostic by construction: it doesn't care whether the
 * cited event is Beacon's own `agent.hypothesis.raised` or an external
 * harness agent's self-reported `edge.finding`/`edge.hypothesis` — both set
 * the identical `toolError` field name.
 */
function computeToolErrorTaint(provenance: readonly ProvenanceRef[], timelineEvents: readonly VettingEvent[]): boolean {
  return provenance.some((p) => {
    if (p.sourceSeq === undefined) return false;
    const event = timelineEvents.find((e) => e.seq === p.sourceSeq);
    return (event?.payload as Record<string, unknown> | undefined)?.['toolError'] === true;
  });
}

/** Stable key for a participant, shared with the projection. */
export const participantKey = voterKey;
