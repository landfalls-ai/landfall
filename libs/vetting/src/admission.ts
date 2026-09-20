// admission.ts — THE admission decision (feature 034). Pure, total, no I/O.
//
// This is the gate a claim must pass to leave the staging area and enter shared
// context. It is deliberately NOT a numeric threshold: it is a CONJUNCTION of
// named conditions, tiered by claim class, each of which is individually
// reportable, individually testable, and individually explainable to the person
// whose claim did not get in.
//
// Six non-negotiables from BRIEF.md that this file is responsible for:
//   1. Agents alone can never admit          — hasHumanIn over {author} ∪ supporters,
//                                              forced on by the product floor for
//                                              EVERY class, plus an explicit
//                                              structural guard above `observation`.
//   2. A human override always wins          — handled by the projection, which
//                                              records `human-override` and skips
//                                              this computation entirely.
//   3. Admission changes VISIBILITY only     — nothing here emits authority or
//                                              instruction; `level` and
//                                              `contributions` are explanation, and
//                                              the context filter never renders them
//                                              to an agent (FR-017).
//   4. Staged is never silently lost         — !admit ALWAYS yields a shortfall.
//   5. Replayable projection, no hidden score— `now` is injected; nothing reads the
//                                              wall clock; no mutable state.
//   6. Admission is not approval             — this returns a membership decision.
//                                              It touches no approval/dry-run/execute
//                                              state and has no access to any.
//
// The floor is clamped HERE, not only at the write path: a caller that skips
// validation, or a policy value that reached the database by any other route,
// still cannot weaken the gate (FR-029, defense in depth).

import { clampToFloor, PRODUCT_FLOOR } from './kinds';
import { hasMemberIn, meetsCorroborationQuorum, tallyPositions } from './quorum';
import {
  claimClassRank,
  isAgentActor,
  voterKey,
  type ActorRef,
  type AdmissionOutcome,
  type AdmissionPolicy,
  type Claim,
  type ClassBar,
  type Contribution,
  type Corroboration,
  type EvidenceLevel,
  type Shortfall,
  type VerificationRecord,
} from './types';

/** Everything the decision is allowed to see. No incident-external history — the
 * decision is a pure projection of THIS engagement's timeline (SC-008), which is
 * also why per-actor reputation/calibration is explicitly out of scope. */
// `readonly` on all three arrays, deliberately: `decideAdmission` is a pure function and
// must never mutate the evidence it is handed. Stating that in the type both enforces it
// on the implementation and lets callers pass frozen/`as const` evidence — which the
// purity test in test/admission.spec.ts does, and which did not compile before.
// Widening a parameter to `readonly T[]` is backward compatible: a mutable array is still
// assignable to it, so no existing caller is affected.
export interface AdmissionEvidence {
  positions: readonly Corroboration[];
  verifications: readonly VerificationRecord[];
  /** Currently-admitted claims — consulted ONLY to resolve `claim.contradicts`. */
  admittedClaims: readonly Claim[];
  /** OPTIONAL (feature 20260920-132909). True when this claim's provenance cites
   * an event whose payload carries `toolError: true` — stamped ONCE, at claim-
   * staging time, onto the claim's own `claim.staged` payload (never re-derived
   * on a later read). Absent/false preserves today's exact behavior: a claim
   * with no such marker is evaluated exactly as before this feature existed. */
  taintedByToolError?: boolean;
  /** OPTIONAL (feature 20260920-132909). True when the latest
   * `admission.autonomous_mode.{enabled,disabled}` event on this incident's
   * timeline is `enabled` — a pure fact about event order, computed inside
   * `projectClaims`'s existing fold. Absent/false preserves today's exact
   * behavior. */
  isAutonomousModeOn?: boolean;
}

function name(a: ActorRef | undefined): string {
  return a?.displayName || 'Participant';
}

function kindOf(a: ActorRef | undefined): string {
  return a?.kind ?? 'member';
}

/** The newest verification for a claim (latest `at`, ties broken by array order). */
export function latestVerification(verifications: VerificationRecord[]): VerificationRecord | undefined {
  let out: VerificationRecord | undefined;
  for (const v of verifications ?? []) {
    if (!v) continue;
    if (!out || String(v.at ?? '') >= String(out.at ?? '')) out = v;
  }
  return out;
}

/**
 * Decide whether a staged claim has earned admission.
 *
 * PURE and TOTAL — the same inputs always produce an identical outcome, and it
 * never throws on malformed, partial or legacy input. Failing open is not an
 * option here: a thrown error on the decision path would leave the caller with
 * no decision at all, so every input is defensively normalized instead.
 */
export function decideAdmission(
  claim: Claim,
  evidence: AdmissionEvidence,
  policy: AdmissionPolicy,
  now: string,
): AdmissionOutcome {
  // (0) FLOOR FIRST — before anything reads a single bar value.
  const effective = clampToFloor(policy);
  const cls = claim?.class ?? 'causal';
  const baseBar: ClassBar = effective.bars[cls] ?? effective.bars.causal;

  const contributions: Contribution[] = [];

  // (1) Contradiction penalty — a claim that conflicts with something already
  //     admitted must clear a HIGHER bar, and must be endorsed by a member.
  const admittedSeqs = new Set((evidence?.admittedClaims ?? []).map((c) => c?.seq).filter((n): n is number => Number.isFinite(n)));
  const liveContradictions = (claim?.contradicts ?? []).filter((s) => admittedSeqs.has(s));
  const bar: ClassBar = liveContradictions.length
    ? { ...baseBar, corroborators: baseBar.corroborators + 1, requireMemberCorroborator: true }
    : baseBar;

  if (liveContradictions.length) {
    contributions.push({
      signal: 'contradiction',
      weight: -1,
      why: `contradicts admitted claim${liveContradictions.length > 1 ? 's' : ''} #${liveContradictions.join(', #')} — the bar is raised to ${bar.corroborators} corroborators and a member endorsement is required`,
    });
  }

  // (2) Positions on THIS claim, author excluded (self-corroboration is worth
  //     nothing — invariant 8) and deduplicated by actor (a flooder is one
  //     voter — invariant 9). A contest subtracts (invariant 10).
  // Feature 20260904-095747 (D1 review, finding 14): an AGENT-authored claim's
  // author key is `agent:<instance>`, so the human that agent acts for would
  // otherwise count as an ordinary member on their own agent's claim. Their
  // positions are excluded exactly like the author's — stricter, never a bar
  // lowering — so "a corroborator other than you" means the same thing whether
  // you proposed by hand or through your agent.
  const owningHuman = claim?.author?.kind === 'agent' && claim.author.humanActorId ? claim.author.humanActorId : undefined;
  const isOwner = (actor: ActorRef | undefined): boolean =>
    Boolean(owningHuman && actor && actor.kind !== 'agent' && actor.humanActorId === owningHuman);
  const mine = (evidence?.positions ?? []).filter((p) => p && p.claimSeq === claim?.seq && !isOwner(p.actor));
  const authorKey = claim?.author ? voterKey(claim.author) : undefined;
  const tally = tallyPositions(
    mine.map((p) => ({ actor: p.actor, support: p.position !== 'contest' })),
    authorKey ? { excludeActorKey: authorKey } : undefined,
  );

  const activeByActor = new Map<string, Corroboration>();
  for (const p of mine) {
    if (!p.actor) continue;
    const key = voterKey(p.actor);
    if (key === authorKey) continue;
    activeByActor.set(key, p);
  }
  const supporters = [...activeByActor.values()].filter((p) => p.position !== 'contest');
  const contesters = [...activeByActor.values()].filter((p) => p.position === 'contest');

  for (const s of supporters) {
    contributions.push({
      signal: 'corroboration',
      weight: 1,
      why: `corroborated by ${name(s.actor)} (${kindOf(s.actor)})${s.reason ? `: ${s.reason}` : ''}`,
      actor: s.actor,
    });
  }
  for (const c of contesters) {
    contributions.push({
      signal: 'corroboration',
      weight: -1,
      why: `contested by ${name(c.actor)} (${kindOf(c.actor)})${c.reason ? `: ${c.reason}` : ''}`,
      actor: c.actor,
    });
  }

  // (3) PLATFORM verification — the re-resolution of the claim's own data
  //     descriptor. An agent asserting "I verified this" is not this; only the
  //     verification service can append the record this reads (research.md D6).
  const verification = latestVerification((evidence?.verifications ?? []).filter((v) => v && v.claimSeq === claim?.seq));
  const verified = verification?.outcome === 'succeeded';
  if (verification) {
    contributions.push({
      signal: 'reproducibility',
      weight: verified ? 1 : -1,
      why: verified
        ? `descriptor re-resolved against the source${verification.detail ? ` — ${verification.detail}` : ''}`
        : `platform re-resolution FAILED${verification.detail ? ` — ${verification.detail}` : ''}`,
    });
  }

  contributions.push({
    signal: 'provenance-class',
    weight: 0,
    why: `class "${cls}" requires ${bar.corroborators} distinct corroborator${bar.corroborators === 1 ? '' : 's'}${bar.requireMemberCorroborator ? ', at least one an organization member' : ''}${bar.requireHumanInChain ? ', and a human somewhere in the chain' : ''}; ${(claim?.provenance ?? []).length} provenance reference${(claim?.provenance ?? []).length === 1 ? '' : 's'} attached`,
  });

  // (4) The named conditions. Each is separately reportable.
  const substitution = bar.verificationSubstitutesOneCorroborator && verified ? 1 : 0;
  const effectiveCorroborators = tally.net + substitution;
  const supportingActors = supporters.map((s) => s.actor);
  const chain: ActorRef[] = [claim?.author, ...supportingActors].filter((a): a is ActorRef => !!a);

  const humansInChain = chain.filter((a) => !isAgentActor(a)).length;
  const humanInChain = humansInChain >= 1;
  const memberCorroborator = hasMemberIn(supportingActors);

  // Reported separately so the shortfall can name exactly which condition failed.
  const countOk = effectiveCorroborators >= bar.corroborators;
  const humanOk = !bar.requireHumanInChain || humanInChain;
  const memberOk = !bar.requireMemberCorroborator || memberCorroborator;

  // …but the count and the human requirement are evaluated TOGETHER through the
  // one shared quorum primitive, so 029's quarantine and 034's admission cannot
  // drift into two different agent-alone guards. A platform verification
  // substitutes for a corroborator's COUNT; it never substitutes for a human.
  const quorumOk = bar.requireHumanInChain
    ? meetsCorroborationQuorum(effectiveCorroborators, humansInChain, bar.corroborators)
    : countOk;

  // (5) STRUCTURAL agent-alone guard (invariant 1). Redundant with the
  //     floor-forced `requireHumanInChain`, and deliberately so: two independent
  //     mechanisms must both fail before a quorum of agents could admit anything
  //     above an observation.
  const agentOnly = !humanInChain;
  const aboveObservation = claimClassRank(cls) > claimClassRank(PRODUCT_FLOOR.maxAgentOnlyClass);
  const agentAloneBlocked = agentOnly && aboveObservation;

  // (6) The one auto-admission carve-out. Confined to `observation` class and to
  //     a SUCCESSFUL PLATFORM verification — both structurally, not by policy —
  //     and disabled while the claim contradicts something already admitted.
  const autoAdmit =
    effective.autoAdmitVerifiedObservations &&
    cls === PRODUCT_FLOOR.autoAdmitOnlyClass &&
    verified &&
    liveContradictions.length === 0;

  // (6b) TOOL-ERROR TAINT (feature 20260920-132909, US1) — gates EVERY path
  //     below, unconditionally. A claim built on a failed tool call is never
  //     admitted, no matter how strong its corroboration reads.
  const tainted = evidence?.taintedByToolError === true;

  // (6c) AUTONOMOUS ADMISSION (feature 20260920-132909, US2) — a THIRD,
  //     separately-named path, confined to `observation` class exactly like
  //     the auto-admit carve-out above (research.md Decision 5 — no agent
  //     code stages `correlation`, and it would need to defeat two redundant
  //     guards for zero benefit). Requires an EXPLICIT human toggle
  //     (`isAutonomousModeOn`, never inferred) AND one MORE distinct agent
  //     corroborator than the human-chain bar would require (S5 — two
  //     same-family agent instances reading the same room are not two
  //     independent judgments). Counts DISTINCT AGENTS specifically, not
  //     `effectiveCorroborators` (which folds in a platform-verification
  //     substitution — a platform signal, not an independent agent
  //     judgment — and doesn't check agent-ness at all). Still bound by
  //     `memberOk`: a per-engagement tighten to `requireMemberCorroborator`
  //     applies to this path exactly as it does to `barMet`.
  const autonomousModeOn = evidence?.isAutonomousModeOn === true;
  const distinctAgentCorroborators = supporters.filter((s) => isAgentActor(s.actor)).length;
  const autonomousAdmit =
    autonomousModeOn &&
    cls === PRODUCT_FLOOR.maxAgentOnlyClass &&
    !tainted &&
    memberOk &&
    distinctAgentCorroborators >= bar.corroborators + 1 &&
    liveContradictions.length === 0;

  const barMet = quorumOk && memberOk && !agentAloneBlocked;
  const admit = (autoAdmit || autonomousAdmit || barMet) && !tainted;

  // (7) The lattice rung — EXPLANATION ONLY. It never decides anything above.
  const level = deriveLevel(tally.net, verification?.outcome);

  if (autoAdmit && !barMet) {
    contributions.push({
      signal: 'reproducibility',
      weight: 1,
      why: 'auto-admitted: an observation whose descriptor the platform re-resolved successfully (machine-admitted, and still contestable)',
    });
  }

  if (autonomousAdmit && !barMet) {
    contributions.push({
      signal: 'autonomous-agreement',
      weight: 1,
      why: `autonomous mode is on: ${distinctAgentCorroborators} agents independently agreed, with no human required`,
    });
  }

  if (tainted) {
    contributions.push({
      signal: 'tool-error-taint',
      weight: -1,
      why: 'cites a finding or hypothesis derived from a failed tool call — cannot be admitted by any route while this stands',
    });
  }

  const outcome: AdmissionOutcome = {
    admit,
    level,
    contributions,
    requiredBar: bar,
    ...(admit
      ? {
          trigger:
            autoAdmit && !barMet
              ? ('auto-verified' as const)
              : autonomousAdmit && !barMet
                ? ('autonomous-mode' as const)
                : ('bar-met' as const),
        }
      : {}),
  };

  if (!admit) {
    outcome.shortfall = buildShortfall({
      bar,
      effectiveCorroborators,
      tainted,
      humanOk,
      memberOk,
      verified,
      verificationFailed: verification?.outcome === 'failed',
      liveContradictions,
      contesters: contesters.map((c) => name(c.actor)),
      agentAloneBlocked,
      cls,
    });
  }

  void now; // reserved: decay is projected in claims.ts, which owns the clock.
  return outcome;
}

/** The lattice rung. A FAILED verification drops a claim to its
 * corroboration-only rung; contests outweighing support reads `unsupported`. */
function deriveLevel(net: number, verificationOutcome: 'succeeded' | 'failed' | undefined): EvidenceLevel {
  if (net < 0) return 'unsupported';
  if (verificationOutcome === 'succeeded') return 'reproduced';
  if (net >= 1) return 'corroborated';
  return 'asserted';
}

function buildShortfall(i: {
  bar: ClassBar;
  effectiveCorroborators: number;
  /** Feature 20260920-132909 (US1). Checked FIRST — a tainted claim's
   * shortfall must never fall through to the generic catch-all message,
   * which would contradict FR-004 (anyone corroborating must be able to see
   * the taint, not a vague "hasn't met the bar yet"). */
  tainted: boolean;
  humanOk: boolean;
  memberOk: boolean;
  verified: boolean;
  verificationFailed: boolean;
  liveContradictions: number[];
  contesters: string[];
  agentAloneBlocked: boolean;
  cls: string;
}): Shortfall {
  const shortBy = Math.max(0, i.bar.corroborators - i.effectiveCorroborators);
  const missing: Shortfall['missing'] = {};
  if (i.tainted) missing.toolErrorTaint = true;
  if (shortBy > 0) missing.corroborators = shortBy;
  if (!i.memberOk) missing.memberCorroborator = true;
  if (!i.humanOk || i.agentAloneBlocked) missing.humanInChain = true;
  // A verification is only offered as a route when it would actually help.
  if ((shortBy > 0 && i.bar.verificationSubstitutesOneCorroborator && !i.verified) || i.verificationFailed) {
    missing.verification = true;
  }
  if (i.liveContradictions.length) missing.contradiction = [...i.liveContradictions];

  const parts: string[] = [];
  if (i.tainted) {
    parts.push('this claim cites a finding or hypothesis derived from a failed tool call and cannot be admitted while that stands, regardless of corroboration');
  }
  if (shortBy > 0) {
    parts.push(
      missing.verification
        ? `get ${shortBy} more corroboration${shortBy === 1 ? '' : 's'} from a distinct participant, or attach a re-resolvable descriptor for the platform to verify`
        : `get ${shortBy} more corroboration${shortBy === 1 ? '' : 's'} from a distinct participant`,
    );
  }
  if (!i.memberOk) parts.push('one of them must be an organization member');
  if (!i.humanOk || i.agentAloneBlocked) parts.push('at least one human must author or corroborate it — agents alone cannot admit a claim');
  if (i.verificationFailed) parts.push('the platform could not re-resolve the attached descriptor; fix or replace it');
  if (i.liveContradictions.length) parts.push(`it contradicts admitted claim${i.liveContradictions.length > 1 ? 's' : ''} #${i.liveContradictions.join(', #')}, which raises the bar`);
  if (i.contesters.length) parts.push(`contested by ${i.contesters.join(', ')}`);
  if (!parts.length) parts.push('this claim has not yet met the bar for its class');

  return { text: `To admit this ${i.cls} claim: ${parts.join('; ')}.`, missing };
}
