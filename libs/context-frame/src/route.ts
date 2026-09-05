// route.ts — the relevance router (Landfall Edge T084/T085; FR-016–FR-023,
// `data-model.md` §9, research.md R7).
//
// One pure function decides, for ONE event and ONE participant, at what
// interruption level that update should reach them. It is the difference
// between a shared incident log and a room six people can actually work in.
//
// ── EVALUATION ORDER IS THE SAFETY PROPERTY ────────────────────────────────
//
// Not an implementation detail. `data-model.md` §9 lists the order, and the
// discipline of writing the order down and defending each rung is copied from
// `libs/mcp-gateway/src/confidence.ts`, whose own header says the same thing
// about the same class of mistake:
//
//   0. AUTHOR SUPPRESSION, FIRST AND UNCONDITIONALLY (FR-017). Before any rule
//      can promote anything. Reuses `isOwnEvent` from `delta.ts` — the same
//      comparison, exported rather than copied, so an edge agent can never match
//      its owner's web session. ONE exemption, stated below as rung 0a: a
//      DERIVED vetting event (`context.quarantined`) is evaluated against the
//      `pulled-item-retracted` rule BEFORE suppression, because the row can
//      carry the deciding voter as its actor and a retraction is for that
//      voter's agent as much as for anybody else's (Main-Context Governance
//      FR-021, research R5, senior review S7).
//   1. THE CLOSED FIVE-MEMBER INTERRUPT ALLOW-LIST (FR-019 + FR-021). Structural,
//      like `PRODUCT_FLOOR.maxAgentOnlyClass` (`kinds.ts:130-131`):
//      {@link INTERRUPT_RULES} is frozen at exactly five members and nothing
//      outside it can produce `interrupt`. No weight, no config value and no
//      tenant setting promotes a sixth class. The fifth member is the only one
//      whose TIER a tenant setting can move — and only between `interrupt` and
//      `next-turn`, never onto a new trigger.
//   2. THE BUDGET CLAMP (FR-020). At the ceiling an item DEMOTES to `next-turn`;
//      it is never dropped — `decideAdmission`'s own invariant 4, *"staged is
//      never silently lost"*.
//   3. EXCLUSIONARY-FIRST, THEN `seq` (FR-023) — {@link byExclusionaryThenSeq},
//      mirroring `attention.ts:348`'s replay-stable `byUrgencyThenSeq`.
//
// ── THE GATE-OFF TRAP, AND WHY IT IS RUNG 1a ───────────────────────────────
//
// CORRECTED 2026-09-05: this used to say `ADMISSION_GATE_ENABLED=false` is its
// value in EVERY environment. That has not been true since PR #2156 — the schema
// default is now `'true'` (`config.schema.ts`) and `.env.example` sets it to
// `true`. The branch below is still required, and the reasoning below is still
// why: the EFFECTIVE gate is the product flag AND the per-organization mode
// (`claims.ts`), so any org running Report-only or Off reaches this code with the
// gate off, and with the gate off `projectClaims` admits EVERYTHING — a
// deliberate pass-through so the agent-context filter does not starve. What
// changed is that gate-off is now the exception rather than the universal case,
// which makes this branch EASIER to leave untested, not safer to remove.
// A "confirmed root cause" rule that read `admittedSeqs`
// naively would therefore fire on every unverified guess, and interruption is
// the loudest amplifier this product has. `confidence.ts:14-30` documents the
// identical trap and its fix, and the fix is copied here verbatim in shape: an
// explicit gate-off branch ABOVE the admission lookup that degrades toward
// caution. TURNING A SAFETY MECHANISM OFF MAKES THIS ROUTER QUIETER, NEVER
// LOUDER.
//
// ── WHAT THIS FUNCTION IS NOT ───────────────────────────────────────────────
//
// It does not decide VISIBILITY. Its input is expected to be the viewer's
// already-visible set — quarantine, then admission, in that order, applied by
// the caller exactly as `room-state.port.ts`'s `visible()` does. A router asked
// to filter would be a second implementation of a security check.
//
// It does not decide WHEN to surface an `interrupt`. That is the Edge daemon's
// half (`apps/edge/src/daemon/delivery/surface.ts`) — the truth/politeness split
// `libs/vetting/src/divergence.ts:31-42` already ships.
//
// It is not PERSISTED. `RoutingDecision` is recomputed per (event, participant)
// with `now` injected, so a deterministic scenario doubles as an eval
// (Principle VII). What IS persisted is the consequence: one
// `edge.interrupt.delivered` per spent interrupt, folded per request.
import type { ActorRef } from '@landfall/edge-consolidation';
import {
  LINE_EVENT_TYPES,
  type ParticipantKind,
} from '@landfall/edge-consolidation';
import type { DeliveryTier, DeliveryTrigger, InterruptTrigger, RoutingDecision } from '@landfall/contracts';
import { resolveRetractionDeliveryMode } from '@landfall/contracts';
import { VETTING_EVENT_TYPES, voterKey } from '@landfall/vetting';
import { classifyEvent, isOwnEvent, type ClassifyDeltaOptions } from './delta';
import { clampToCeiling, type InterruptPolicy } from './interrupt-policy';
import type { DeltaClass, FrameEvent } from './types';

// ---------------------------------------------------------------------------
// FR-016 ↔ DeltaClass — T085's REQUIRED explicit mapping
// ---------------------------------------------------------------------------

/**
 * ⚠️ FR-016's THREE URGENCIES AND `DeltaClass`'s THREE CLASSES ARE DIFFERENT
 * AXES THAT HAPPEN TO BOTH HAVE THREE VALUES (`contracts/control-plane.md` §9,
 * gap 4). This table is the decision that the coincidence of "three" is NOT
 * allowed to stand in for.
 *
 * The concrete trap: `classifyEvent` returns `addressed` for EVERY
 * `status.changed` and `severity.changed` (`delta.ts`'s
 * `ADDRESSED_INCIDENT_TYPES`), while FR-019 makes only a severity ESCALATION an
 * interruption. A pairwise mapping — addressed→interrupt, substantive→next-turn,
 * routine→available-on-read — would therefore interrupt every participant on
 * every de-escalation and every status flip, which is precisely the "updates
 * arrive at the wrong urgency" failure this story exists to fix.
 *
 * So the mapping is 3 → 2, deliberately:
 *
 *   • `addressed`   → `next-turn`. It concerns this participant, so it must not
 *                     wait for them to go looking; it is not on the closed
 *                     allow-list, so it must not interrupt.
 *   • `substantive` → `next-turn`. Somebody else's finding is exactly what the
 *                     next prompt should carry. Volume is bounded downstream —
 *                     `contracts/acp-extension.md` §2 caps entries per prompt and
 *                     leaves the remainder in the mirror.
 *   • `routine`     → `available-on-read`. In the mirror; reaches the agent only
 *                     if it reads (Appendix A6).
 *
 * `interrupt` is NOT reachable from this table at all. It is reachable ONLY
 * through {@link INTERRUPT_RULES}, which is what makes FR-019's allow-list
 * closed in the structural sense rather than the aspirational one.
 */
export const CLASS_TO_TIER: Readonly<Record<DeltaClass, Exclude<DeliveryTier, 'interrupt' | 'suppressed'>>> =
  Object.freeze({
    addressed: 'next-turn',
    substantive: 'next-turn',
    routine: 'available-on-read',
  });

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** Who the decision is being made FOR. */
export interface RouteParticipant {
  humanActorId: string;
  /**
   * ⚠️ ITS ABSENCE IS A MODE, NOT A MISSING FIELD, AND THE TWO MODES ARE BOTH
   * NEEDED (see {@link routeEvent} rung 0).
   *
   *   • UNDEFINED — the participant is THE HUMAN, addressed across every session
   *     they have. This is the production mode: FR-018 addresses a person, FR-020
   *     budgets a person, and SC-004 counts a person. Author suppression is
   *     human-level, so an investigator is never handed their OWN edge agent's
   *     capture back through their own panel.
   *   • PRESENT — the participant is ONE agent session. Suppression is then the
   *     strict pair comparison {@link isOwnEvent} makes, so a sibling agent's
   *     work still reaches them.
   *
   * A single field with one meaning cannot express both, and collapsing them
   * either budgets a two-harness investigator twice (eight interruptions where
   * SC-004 promises four) or echoes their own agent back at them.
   */
  agentInstanceId?: string;
  displayName?: string;
  edgeAgentLabel?: string;
  kind?: ParticipantKind;
  /**
   * The `lineKey`s this participant currently HOLDS (`heldLines`/`linesHeldBy`
   * from `@landfall/edge-consolidation`). FR-019's `own-line-ruled-out` trigger
   * is exactly this set intersected with a `line.ruled_out` event.
   *
   * ⚠️ HOLDING, NOT HAVING READ ABOUT. FR-019 records why: approximating "the
   * participant's own line" from read history would interrupt people for having
   * read around a topic, which is worse than not firing at all.
   */
  heldLineKeys: ReadonlySet<string>;
  /**
   * How many interrupts this participant has ALREADY been delivered on this
   * incident — folded by the caller from durable `edge.interrupt.delivered`
   * events, never a counter. `divergence.ts:24-42`'s discipline: *"recomputed
   * fresh, on every call, purely from the durable timeline."*
   */
  interruptsSpent: number;
  /**
   * Main-Context Governance FR-021: the highest `throughSeq` any of this
   * human's agent sessions has RECEIVED the main context at — folded by the
   * caller from durable `governance.pulled` rows, across all their agents,
   * never from a read log. `undefined` means no session of theirs ever pulled,
   * and a retraction then has nothing to retract from them.
   */
  pulledThroughSeq?: number;
}

/**
 * One main-context item as the retraction rule needs it (FR-021,
 * `data-model.md` §7). Projected by the caller from `projectGovernance`; the
 * ladder reads durable facts here and never a read history — the warning on
 * {@link RouteParticipant.heldLineKeys} applies verbatim.
 */
export interface MainContextEntry {
  /** The seq at which the item ENTERED the main context (`EntryTrail.atSeq`).
   * "Had pulled it" is `enteredAtSeq <= participant.pulledThroughSeq`. */
  enteredAtSeq: number;
  /** A proposal's subject line key, when it has one — matched against the
   * participant's HELD lines for "depends on". */
  subject?: string;
  /** Voter keys of everyone whose durable act contributed to the item —
   * author, corroborators, supporters (`ContextItem.contributorKeys`). */
  contributors: ReadonlySet<string>;
  kind: 'finding' | 'proposal';
  statement: string;
}

/** Everything about the room the ladder reads. All of it is projected by the
 * caller from the same already-visible timeline; nothing here is stored. */
export interface RoomRoutingContext {
  /** `projectAttention`'s vote-awaited / flagged-own seqs, the same set
   * `buildDelta` computes. Passed in so one read produces one answer. */
  addressedSeqs: ReadonlySet<number>;
  /** The tenant's REAL effective gate (`AdmissionGateService.effectiveGate`),
   * never a hardcoded `true`. Rung 1a's branch hangs off this. */
  gateEnabled: boolean;
  /**
   * Claim seqs `classifyClaims` called `established` — the ONLY basis on which
   * `root-cause-confirmed` may fire. Read off the vocabulary that already
   * exists rather than a second confidence judgment invented here.
   */
  establishedClaimSeqs: ReadonlySet<number>;
  /** `ruledOutLineKeys(timeline)` — what the room has actively disproven. */
  ruledOutLineKeys: ReadonlySet<string>;
  /** The incident's severity immediately BEFORE the event being routed. A
   * `severity.changed` payload carries only the new value, so an escalation
   * cannot be told from a de-escalation without this. `null` when the incident
   * had no severity yet, which is never an escalation. */
  priorSeverity: string | null;
  /**
   * ⚠️ FAIL CLOSED (T089). Set when the timeline read backing
   * `interruptsSpent` failed or is stale. The router then DEMOTES rather than
   * interrupts — deliberately the opposite of `RedisThrottlerStorage`'s
   * documented fail-open, which is why that mechanism was rejected for this
   * budget (`data-model.md` §9).
   */
  budgetUnknown?: boolean;
  /**
   * Main-Context Governance FR-021: the room's main-context items keyed by
   * `anchorSeq` (the seq a `context.quarantined` names in `targetSeq`).
   * Optional, defaulting to empty, so a caller that has no governance
   * projection routes exactly as before — the retraction rule simply never
   * matches.
   */
  mainContextEntries?: ReadonlyMap<number, MainContextEntry>;
}

export interface RouteOptions extends ClassifyDeltaOptions {
  /** Milliseconds since the epoch. INJECTED, never read from the wall clock
   * here — see {@link routeEvent}'s own note on what it is and is not used for. */
  now: number;
}

// ---------------------------------------------------------------------------
// Rung 1 — the closed five-member interrupt allow-list (FR-019, FR-021)
// ---------------------------------------------------------------------------

/** The two tiers a rung-1 rule may deliver at. `interrupt` is the default and
 * goes through the budget clamp; `next-turn` spends nothing. */
export type RuleTier = 'interrupt' | 'next-turn';

/** One rung-1 rule. `applies` is pure and total. */
export interface InterruptRule {
  trigger: InterruptTrigger;
  /** The NAMED rule, end to end into `edge.interrupt.delivered` and the
   * `incident.delivery` envelope (T094). Without it SC-005's *"which rule caused
   * the interruptions people rated as not worth it"* is unanswerable and the
   * FR-020 ceiling cannot be tuned at all. Versioned, so a changed rule is a new
   * id rather than a silently different meaning behind an old one. */
  ruleId: string;
  applies(
    event: FrameEvent,
    participant: RouteParticipant,
    room: RoomRoutingContext,
    policy: InterruptPolicy,
  ): boolean;
  /** Why it fired, for the panel's "why did this interrupt me?" affordance. */
  why(event: FrameEvent, participant: RouteParticipant, room: RoomRoutingContext): string;
  /**
   * At what tier this rule delivers, and why — OPTIONAL, and only the
   * retraction rule defines it. Absent means `interrupt`, which is what the
   * other four have always meant. Present, it lets a tenant setting choose
   * BETWEEN the two loud tiers for one closed-list member; it cannot invent a
   * trigger, and `interrupt` from here still goes through the budget clamp.
   * `because` is explanation only, appended to the decision's contributions.
   */
  deliverAs?(
    event: FrameEvent,
    participant: RouteParticipant,
    room: RoomRoutingContext,
    policy: InterruptPolicy,
  ): { tier: RuleTier; because: string[] };
}

function payloadString(e: FrameEvent, key: string): string {
  const v = (e.payload ?? {})[key];
  return typeof v === 'string' ? v : '';
}

/**
 * The claim an event is ABOUT.
 *
 * A `claim.staged` row is the claim itself, so its own `seq` is the claim seq; a
 * later `claim.admitted`/`claim.verified` names one in `claimSeq`. Reading only
 * the payload would make a staged claim that reached `established` invisible to
 * rung 1a; reading only `seq` would make an admission event look like a
 * different, unknown claim.
 */
function claimSeqOf(e: FrameEvent): number | undefined {
  const raw = (e.payload ?? {})['claimSeq'];
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (e.type === 'claim.staged' && typeof e.seq === 'number') return e.seq;
  return undefined;
}

/**
 * Severity rank. LOWER IS MORE SEVERE, matching the `sev1…sev4` vocabulary the
 * trigger DTOs already use (`libs/contracts/src/trigger-events.ts:208`).
 *
 * An unrecognized value ranks as `undefined` and can never produce an
 * escalation. That is the cautious direction and it is deliberate: a severity
 * string this function does not understand is not evidence that things got
 * worse, and guessing would interrupt six people over a typo.
 */
const SEVERITY_RANK: Readonly<Record<string, number>> = Object.freeze({
  sev1: 1,
  sev2: 2,
  sev3: 3,
  sev4: 4,
  critical: 1,
  high: 2,
  medium: 3,
  low: 4,
});

function severityRank(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  return SEVERITY_RANK[value.trim().toLowerCase()];
}

/** True only for a strict INCREASE in severity. A de-escalation is not an
 * interruption — FR-019 says "severity escalation", and reading the current
 * value instead of the transition would interrupt everyone when an incident
 * gets BETTER. */
export function isEscalation(before: string | null | undefined, after: string | null | undefined): boolean {
  const a = severityRank(before);
  const b = severityRank(after);
  if (a === undefined || b === undefined) return false;
  return b < a;
}

/** The seq a derived vetting event is ABOUT (`payload.targetSeq`). */
function targetSeqOf(e: FrameEvent): number | undefined {
  const raw = (e.payload ?? {})['targetSeq'];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
}

/**
 * The main-context item a `context.quarantined` retracts FROM THIS PARTICIPANT,
 * or `undefined` when there is nothing to retract: the event is not a
 * quarantine, names no main-context item, or the participant's agents never
 * pulled a main context that contained it (`enteredAtSeq > pulledThroughSeq`).
 * Durable facts only — the item's entry seq and the pull record — never a
 * read history.
 */
function retractedEntryFor(
  event: FrameEvent,
  participant: RouteParticipant,
  room: RoomRoutingContext,
): MainContextEntry | undefined {
  if (event.type !== VETTING_EVENT_TYPES.quarantined) return undefined;
  const targetSeq = targetSeqOf(event);
  if (targetSeq === undefined) return undefined;
  const entry = room.mainContextEntries?.get(targetSeq);
  if (!entry) return undefined;
  const pulled = participant.pulledThroughSeq;
  if (typeof pulled !== 'number' || !Number.isFinite(pulled)) return undefined;
  return entry.enteredAtSeq <= pulled ? entry : undefined;
}

/**
 * The voter keys under which THIS participant's durable acts appear in a
 * `ContextItem.contributorKeys` list. Computed with `@landfall/vetting`'s own
 * `voterKey` rather than a local string so the two can never drift: a human
 * contributes as `human:<id>`, and a supporter recorded from a display actor
 * with the participant's id and `kind: 'agent'` keys as `agent:<id>`
 * (`governance.ts`'s `findingItem` builds supporters exactly that way).
 */
function participantVoterKeys(participant: RouteParticipant): string[] {
  return [
    voterKey({ humanActorId: participant.humanActorId, agentInstanceId: '', kind: 'member' }),
    voterKey({ humanActorId: participant.humanActorId, agentInstanceId: '', kind: 'agent' }),
  ];
}

/** FR-021's "depends on": the participant HOLDS a line whose key is the item's
 * subject, or contributed to the item (authored / corroborated / supported). */
function dependencyOn(entry: MainContextEntry, participant: RouteParticipant): string | undefined {
  if (entry.subject && participant.heldLineKeys.has(entry.subject)) {
    return `your held line "${entry.subject}" depends on it`;
  }
  if (participantVoterKeys(participant).some((k) => entry.contributors.has(k))) {
    return 'you contributed to it';
  }
  return undefined;
}

/**
 * ⚠️ EXACTLY FIVE MEMBERS, FROZEN, AND THE COUNT IS ASSERTED IN THIS LIBRARY'S
 * OWN SPEC. FR-019 reserves immediate interruption for four things and
 * Main-Context Governance FR-021 adds one, and this is where "reserves" is
 * made structural rather than aspirational — the same job `PRODUCT_FLOOR` does
 * at `libs/vetting/src/kinds.ts:130-131`. Nothing outside this array can return
 * `interrupt` from {@link routeEvent}: the tier is not reachable from
 * {@link CLASS_TO_TIER}, and no weight, threshold or tenant setting exists that
 * could promote a sixth kind of event. The one tenant setting that reaches
 * this list (`InterruptPolicy.retractionMode`) picks the TIER of the fifth
 * member; it adds nothing.
 */
export const INTERRUPT_RULES: readonly InterruptRule[] = Object.freeze([
  {
    trigger: 'root-cause-confirmed' as const,
    ruleId: 'route.interrupt.root-cause-confirmed.v1',
    applies(event, _participant, room): boolean {
      // ⚠️ THE GATE-OFF BRANCH, ABOVE THE ADMISSION LOOKUP. See the file header.
      // With the gate off `projectClaims` admits everything, so the lookup below
      // would be true for every unverified guess in the room.
      if (!room.gateEnabled) return false;
      const claimSeq = claimSeqOf(event);
      return claimSeq !== undefined && room.establishedClaimSeqs.has(claimSeq);
    },
    why(event): string {
      const statement = payloadString(event, 'statement');
      return statement ? `a root cause was confirmed: ${statement}` : 'a root cause was confirmed';
    },
  },
  {
    trigger: 'own-line-ruled-out' as const,
    ruleId: 'route.interrupt.own-line-ruled-out.v1',
    applies(event, participant): boolean {
      if (event.type !== LINE_EVENT_TYPES.ruledOut) return false;
      const lineKey = payloadString(event, 'lineKey');
      return lineKey !== '' && participant.heldLineKeys.has(lineKey);
    },
    why(event): string {
      const statement = payloadString(event, 'statement') || payloadString(event, 'lineKey');
      return `the line you are working was ruled out: ${statement}`;
    },
  },
  {
    trigger: 'action-prohibited' as const,
    ruleId: 'route.interrupt.action-prohibited.v1',
    applies(event, participant): boolean {
      // `edge.action.refused` is `data-model.md` §2's room-visible mirror of the
      // guardrail audit record. The PDP that EMITS it lands in Phase 7 (FR-037),
      // so this rung is currently inert in production — inert because nothing
      // writes its input, NOT because it is disabled or approximated. The moment
      // the PDP appends one, this fires with no change here, which is the whole
      // reason it is written now rather than left as a gap.
      if (event.type !== 'edge.action.refused') return false;
      const human = payloadString(event, 'humanActorId');
      if (human !== participant.humanActorId) return false;
      const agent = payloadString(event, 'agentInstanceId');
      // An event naming no instance concerns every one of this human's sessions;
      // an event naming one concerns only that session.
      return agent === '' || agent === (participant.agentInstanceId ?? '');
    },
    why(event): string {
      const action = payloadString(event, 'action') || 'an action';
      return `${action} is now prohibited for your session`;
    },
  },
  {
    trigger: 'severity-escalated' as const,
    ruleId: 'route.interrupt.severity-escalated.v1',
    applies(event, _participant, room): boolean {
      if (event.type !== 'severity.changed') return false;
      return isEscalation(room.priorSeverity, payloadString(event, 'severity'));
    },
    why(event): string {
      return `severity escalated to ${payloadString(event, 'severity') || 'a higher level'}`;
    },
  },
  {
    // Main-Context Governance FR-021 (research R5, `data-model.md` §7): a
    // main-context item THIS participant's agent had PULLED was voted out. The
    // agent must be told, and told why — the removal trail rides the delivery.
    // Whether that is an interruption or a next-turn note is the organization's
    // `retractionDeliveryMode`, read from the policy in `deliverAs` below.
    //
    // ⚠️ EVALUATED BEFORE RUNG-0 AUTHOR SUPPRESSION for a `context.quarantined`
    // row — see {@link routeEvent}'s rung 0a. The row can carry the deciding
    // voter as its actor, and suppressing the retraction for that voter's own
    // agent would leave exactly one agent in the room still relying on the
    // item: the one whose human just voted it out.
    trigger: 'pulled-item-retracted' as const,
    ruleId: 'route.interrupt.pulled-item-retracted.v1',
    applies(event, participant, room): boolean {
      return retractedEntryFor(event, participant, room) !== undefined;
    },
    why(event, participant, room): string {
      const entry = retractedEntryFor(event, participant, room);
      const statement = entry?.statement || payloadString(event, 'statement');
      const noun = entry?.kind === 'proposal' ? 'proposal' : 'finding';
      return statement
        ? `a ${noun} your agent had pulled was retracted: ${statement}`
        : `a ${noun} your agent had pulled was retracted`;
    },
    deliverAs(event, participant, room, policy): { tier: RuleTier; because: string[] } {
      // Total: a garbage or absent mode resolves to the shipped default, so a
      // column value that skipped validation still yields a legal tier.
      const mode = resolveRetractionDeliveryMode(policy?.retractionMode);
      const entry = retractedEntryFor(event, participant, room);
      const dependency = entry ? dependencyOn(entry, participant) : undefined;
      switch (mode) {
        case 'always-interrupt':
          return { tier: 'interrupt', because: [`retraction delivery mode: ${mode}`] };
        case 'next-interaction':
          return { tier: 'next-turn', because: [`retraction delivery mode: ${mode}`] };
        default:
          // `urgency-routing`: interrupt only the investigator whose line or own
          // contribution depends on it; everybody else who pulled it learns on
          // their next turn. Never from read history — FR-019's own warning.
          return dependency
            ? { tier: 'interrupt', because: [`retraction delivery mode: ${mode}`, dependency] }
            : {
                tier: 'next-turn',
                because: [`retraction delivery mode: ${mode}`, 'nothing you hold or contributed depends on it'],
              };
      }
    },
  },
]);

/** The fifth member, named so rung 0a can evaluate it ahead of author
 * suppression. Looked up from the frozen list rather than declared beside it,
 * so there is exactly one declaration of the rule. */
const RETRACTION_RULE: InterruptRule = INTERRUPT_RULES.find((r) => r.trigger === 'pulled-item-retracted')!;

// ---------------------------------------------------------------------------
// Rung 3 — FR-023's exclusionary-vs-speculative axis
// ---------------------------------------------------------------------------

/**
 * Is this update EXCLUSIONARY (it closes a question) rather than SPECULATIVE (it
 * opens one)? FR-023 prefers the former when both are eligible, because
 * "somebody already owns this" and "we checked, it is not that" are what stop an
 * investigator duplicating forty minutes of work — a suspicion never does.
 *
 * Read off the vocabulary that ALREADY EXISTS rather than a new judgment: an
 * `established` claim (`classifyClaims`), a ruled-out line, an owned line, and a
 * resolved incident. A `working-theory` claim is speculative by the same
 * vocabulary's own definition.
 */
export function isExclusionary(event: FrameEvent, room: RoomRoutingContext): boolean {
  if (event.type === LINE_EVENT_TYPES.ruledOut) return true;
  if (event.type === LINE_EVENT_TYPES.claimed) return true;
  if (event.type === LINE_EVENT_TYPES.transferred) return true;
  if (event.type === 'status.changed') {
    const status = payloadString(event, 'status');
    return status === 'resolved' || status === 'closed';
  }
  const claimSeq = claimSeqOf(event);
  // ⚠️ THE GATE-OFF BRANCH AGAIN, AND FOR THE SAME REASON. With the gate off
  // every claim is "admitted", so treating an admitted claim as exclusionary
  // would make every guess in the room outrank every genuine ruled-out line.
  if (!room.gateEnabled) return false;
  return claimSeq !== undefined && room.establishedClaimSeqs.has(claimSeq);
}

/**
 * Exclusionary first, then `seq`. A TOTAL order, and replay-stable — the exact
 * shape `attention.ts:348`'s `byUrgencyThenSeq` has, and for the same reason:
 * `seq` is the only ordering authority (Appendix A7), so two updates that landed
 * in the same second resolve by sequence and never by a wall clock.
 */
export function byExclusionaryThenSeq<T extends { rank: number; seq: number }>(a: T, b: T): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  return a.seq - b.seq;
}

/**
 * `rank` — EXPLANATION ONLY, and the phrase is `deriveLevel()`'s at
 * `libs/vetting/src/admission.ts:224`: *"EXPLANATION ONLY. It never decides
 * anything above."* It orders items WITHIN a tier and decides nothing. A reader
 * tempted to threshold on it wants `tier`.
 */
export const RANK_EXCLUSIONARY = 0;
export const RANK_SPECULATIVE = 1;

// ---------------------------------------------------------------------------
// The ladder
// ---------------------------------------------------------------------------

function decision(
  tier: DeliveryTier,
  trigger: DeliveryTrigger,
  ruleId: string,
  contributions: string[],
  rank: number,
): RoutingDecision {
  return { tier, trigger, ruleId, contributions: contributions.slice(0, 10), rank };
}

/**
 * Route ONE event to ONE participant.
 *
 * PURE AND TOTAL. Same inputs ⇒ same outputs, always — which is what lets
 * `apps/edge/test/scenarios/six-investigators.spec.ts` double as a deterministic
 * eval (Principle VII) rather than only as a test.
 *
 * ⚠️ WHAT `now` IS FOR, STATED SO IT IS NOT MISREAD AS DEAD WEIGHT. NO RUNG
 * BRANCHES ON IT. Today's ladder has no time-dependent rule, so `tier`,
 * `trigger`, `ruleId` and `rank` are all INVARIANT under the clock — this
 * library's spec asserts exactly that, by routing the same event at two wildly
 * different clocks and comparing those four fields. The only thing that moves is
 * the human-readable `contributions` note the panel renders ("observed 3m ago"),
 * which is explanation and decides nothing.
 *
 * It is a parameter because `data-model.md` §9 requires the clock to be
 * INJECTED. A router that took no clock at all is a router whose first
 * time-dependent rule reaches for `Date.now()`, and a scenario stops being
 * replayable the day that happens — silently, since a wall-clock read looks
 * exactly like a pure one until somebody re-runs the eval.
 */
export function routeEvent(
  event: FrameEvent,
  participant: RouteParticipant,
  room: RoomRoutingContext,
  policy: InterruptPolicy,
  opts: RouteOptions,
): RoutingDecision {
  const viewer: ActorRef = {
    humanActorId: participant.humanActorId,
    agentInstanceId: participant.agentInstanceId ?? '',
    displayName: participant.displayName,
    kind: participant.kind,
  };

  // ── RUNG 0 — author suppression, first and unconditionally (FR-017) ───────
  //
  // ⚠️ AND `suppressed` IS A TIER, NOT A SILENT `available-on-read`. The design
  // flagged an open question here and it is DECIDED (quickstart §7 item 2): an
  // own-authored event becomes `routine` in `classifyEvent` and still increments
  // `buildDelta`'s `routineCount`, so does a COUNT constitute delivery?
  //
  // NO — and the two paths are different things, which is why neither changes to
  // match the other. `routineCount` is the answer to a read the viewer
  // THEMSELVES made ("what have I missed?"), carries no content, no attribution
  // and nothing an agent could restate as its own discovery; FR-017 governs
  // PUSH, where an update is placed in front of somebody who did not ask. This
  // function is the push path, and on it an own-authored event is `suppressed`:
  // not delivered, not counted, not queued for a later turn.
  //
  // ── RUNG 0a — the derived-vetting exemption (FR-021, senior review S7) ────
  //
  // A `context.quarantined` row is DERIVED: the service appends it when the
  // tally crosses, and it can carry the deciding voter as its actor. Rung 0
  // would then suppress the retraction for that voter's own agents — the one
  // set of agents most likely to still be relying on the item. So for that ONE
  // event type the retraction rule is evaluated first, and only if it does not
  // fire does author suppression get its unconditional say. Nothing else is
  // exempt: the check is on the rule having FIRED, not on the event type, so a
  // quarantine of an item this participant never pulled is still suppressed
  // for its author exactly as before.
  const retraction = event.type === VETTING_EVENT_TYPES.quarantined ? RETRACTION_RULE : undefined;
  const firedEarly = retraction?.applies(event, participant, room, policy) ? retraction : undefined;

  if (!firedEarly && authoredByParticipant(event, participant, viewer)) {
    return decision(
      'suppressed',
      'own-event',
      'route.author-suppression.v1',
      ['you authored this'],
      RANK_SPECULATIVE,
    );
  }

  const exclusionary = isExclusionary(event, room);
  const rank = exclusionary ? RANK_EXCLUSIONARY : RANK_SPECULATIVE;
  const contributions: string[] = [];
  const age = ageNote(event, opts.now);
  if (age) contributions.push(age);

  // ── RUNG 1 — the closed five-member allow-list (FR-019, FR-021) ───────────
  const fired = firedEarly ?? INTERRUPT_RULES.find((rule) => rule.applies(event, participant, room, policy));

  if (fired) {
    contributions.unshift(fired.why(event, participant, room));

    // ── RUNG 1b — the rule's own tier (FR-021). Only the retraction rule has
    // one; for the other four this is `interrupt`, unchanged. A `next-turn`
    // from here is delivered at that tier and spends NOTHING — the budget is
    // for interruptions, and this is not one.
    const delivered = fired.deliverAs?.(event, participant, room, policy);
    if (delivered) contributions.push(...delivered.because);
    if (delivered?.tier === 'next-turn') {
      return decision('next-turn', fired.trigger, fired.ruleId, contributions, rank);
    }

    // ── RUNG 2 — the budget clamp (FR-020). DEMOTES, never drops ────────────
    const ceiling = clampToCeiling(policy?.maxInterruptsPerParticipant);

    if (room.budgetUnknown) {
      // ⚠️ FAIL CLOSED (T089). An unreadable or stale spend fold means the
      // budget is UNKNOWN, and an unknown budget is not an empty one. Demoting
      // costs a delay; interrupting on a guess costs the ceiling SC-004 promises.
      return decision(
        'next-turn',
        'budget-exhausted',
        'route.budget.fail-closed.v1',
        [...contributions, 'the interrupt budget could not be read — held to the next turn'],
        rank,
      );
    }

    if (participant.interruptsSpent >= ceiling) {
      return decision(
        'next-turn',
        'budget-exhausted',
        'route.budget.exhausted.v1',
        [...contributions, `interrupt budget spent (${participant.interruptsSpent}/${ceiling})`],
        rank,
      );
    }

    return decision('interrupt', fired.trigger, fired.ruleId, contributions, rank);
  }

  // ── RUNG 3 — the FR-016 ↔ DeltaClass mapping, and nothing louder ──────────
  const cls = classifyEvent(event, viewer, room.addressedSeqs, opts);
  const tier = CLASS_TO_TIER[cls];
  const trigger: DeliveryTrigger = cls === 'addressed' ? 'addressed' : exclusionary ? 'exclusionary' : 'routine';
  const ruleId =
    cls === 'addressed'
      ? 'route.tier.addressed.v1'
      : exclusionary
        ? 'route.tier.exclusionary.v1'
        : `route.tier.${cls}.v1`;

  return decision(tier, trigger, ruleId, contributions, rank);
}

/**
 * FR-017, in the two modes {@link RouteParticipant.agentInstanceId} declares.
 *
 * The paired mode delegates to {@link isOwnEvent} verbatim rather than
 * reimplementing it — two answers to "is this yours?" is how an edge agent ends
 * up matching its owner's web session.
 *
 * The human mode reads `actorType`/`actorId` FIRST, and that ordering is a
 * DEFECT THIS FILE'S OWN SPEC FOUND. `payload.humanActorId` is an EDGE
 * convention meaning "who did this", but on a `edge.action.refused` — appended
 * by core-api as a SYSTEM actor (`data-model.md` §2) — the same field names the
 * SUBJECT of the refusal, not its author. Reading the payload first therefore
 * suppressed a guardrail refusal for the one participant it was about, which is
 * the only participant it is for: FR-019's `action-prohibited` trigger became
 * structurally unreachable, silently, while every other rung kept working.
 *
 * So: `actorType`/`actorId` decide whenever they are present —
 * `IncidentsService.appendEventInTx` stamps them on EVERY append, edge writes
 * included (`postgres-context-driver.ts:277` passes `'human'` and the edge
 * subject) — a SYSTEM-authored event can never be "yours", and the payload is
 * consulted only for a row that carries no stamp at all, which is what a local
 * mirror row and a hand-built fixture look like.
 *
 * The `actorId` half also earns its place independently: a chat message a
 * web-only investigator typed carries the stamp and NO `payload.humanActorId`,
 * so a payload-only check would push a person's own words back at them — and
 * only for the participants who never installed Edge.
 */
function authoredByParticipant(
  event: FrameEvent,
  participant: RouteParticipant,
  viewer: ActorRef,
): boolean {
  if (!participant.humanActorId) return false;
  if (participant.agentInstanceId !== undefined) return isOwnEvent(event, viewer);
  // A system-authored event has no human author; nobody in the room can have
  // "written" it, and treating its subject as its author hides it from them.
  if (event.actorType === 'system') return false;
  if (event.actorType === 'human') return event.actorId === participant.humanActorId;
  return payloadString(event, 'humanActorId') === participant.humanActorId;
}

/** Explanation only — see {@link routeEvent}'s note on `now`. Returns `''` for
 * an event with no usable timestamp rather than inventing one. */
function ageNote(event: FrameEvent, now: number): string {
  const at = event.occurredAt ? Date.parse(event.occurredAt) : Number.NaN;
  if (!Number.isFinite(at)) return '';
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return `observed ${seconds}s ago`;
  return `observed ${Math.round(seconds / 60)}m ago`;
}
