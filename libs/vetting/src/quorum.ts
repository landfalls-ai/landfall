// quorum.ts — the ONE corroboration primitive shared by BOTH admission gates.
//
// Feature 029 (quarantine, the way OUT of shared context) and feature 034
// (admission, the way IN) ask the same structural question in opposite
// directions: "do enough DISTINCT actors take this position, and is at least one
// of them a human?". Before 034 that logic lived twice — inline in
// `vetting.ts#computeTally` and inline in `policy.ts#decideQuarantine`. The
// brief's top risk for 034 was exactly this: promotion and quarantine drifting
// apart into two quorum implementations with two different agent-alone guards.
//
// So this module is EXTRACTED, not added: `computeTally` and `decideQuarantine`
// were rewired onto it with byte-identical behavior (feature 029's gate suites
// re-run unmodified as the proof — data-model.md invariant 17), and
// `decideAdmission` consumes the same two primitives.
//
// The safety property both features depend on: distinctness is keyed by
// `voterKey(actor)` (so one actor voting ten times is one voter), and
// `meetsCorroborationQuorum` requires a HUMAN among the supporters — which is
// what makes "a quorum of agents can never outvote the humans" structural rather
// than a policy setting.

import { isAgentActor, voterKey, type ActorRef } from './types';

/** A distinct-actor tally of positions on one item. */
export interface ActorTally {
  /** Distinct actors holding ANY active position (support + oppose). */
  distinct: number;
  /** Distinct SUPPORTING actors. */
  support: number;
  /** Distinct OPPOSING actors. */
  oppose: number;
  /** `support - oppose`. */
  net: number;
  /** SUPPORTING actors split by kind. `member + guest` is the human count.
   * An actor whose kind could not be resolved is counted as a `member` — the
   * same conservative fallback feature 029's `isAgentActor` already applied. */
  byKind: { member: number; guest: number; agent: number };
  /**
   * OPPOSING actors split by kind — Landfall Edge T104, additive.
   *
   * ⚠️ ADDED BECAUSE HUMAN "NO" VOTES WERE NOT RECOVERABLE AT ALL. Before this,
   * `byKind` was populated only inside the `if (p.support)` branch below, so an
   * opposing position contributed to `oppose` and to nothing else: the tally
   * could say "four actors object" and could not say whether any of them was a
   * human. Both of this module's existing consumers only ever ask about the
   * SUPPORT side (`decideQuarantine` on concurring voters, `decideAdmission` on
   * corroborators), so the gap was invisible until FR-030 asked for a simple
   * MAJORITY, which is a two-sided question by construction.
   *
   * ⚠️ ADDITIVE ONLY, AND THAT IS THE WHOLE DESIGN OF THIS CHANGE.
   * `distinct`/`support`/`oppose`/`net`/`byKind` are byte-identical to what they
   * were, so `decideQuarantine`, `decideAdmission`, `computeTally` and
   * `attention.ts` are untouched and feature 029's gate suites re-run unmodified
   * — the same proof-of-no-behaviour-change this module's own extraction used
   * (data-model.md invariant 17).
   */
  byKindOppose: { member: number; guest: number; agent: number };
}

/** One actor's active stance on an item. `support` = concur/corroborate. */
export interface ActorPosition {
  actor: ActorRef;
  support: boolean;
}

const EMPTY_TALLY: ActorTally = {
  distinct: 0,
  support: 0,
  oppose: 0,
  net: 0,
  byKind: { member: 0, guest: 0, agent: 0 },
  byKindOppose: { member: 0, guest: 0, agent: 0 },
};

/**
 * Tally positions by DISTINCT actor. Later positions from the same actor replace
 * earlier ones (one active position per actor — a flooder is one voter), and
 * `excludeActorKey` drops an actor entirely (034 excludes the claim's author, so
 * self-corroboration counts for nothing). Pure, total, never throws.
 */
export function tallyPositions(positions: ActorPosition[], opts?: { excludeActorKey?: string }): ActorTally {
  const list = positions ?? [];
  if (!list.length) {
    return {
      ...EMPTY_TALLY,
      byKind: { ...EMPTY_TALLY.byKind },
      byKindOppose: { ...EMPTY_TALLY.byKindOppose },
    };
  }

  const active = new Map<string, ActorPosition>();
  for (const p of list) {
    if (!p || !p.actor) continue;
    const key = voterKey(p.actor);
    if (opts?.excludeActorKey && key === opts.excludeActorKey) continue;
    active.set(key, p); // latest wins
  }

  let support = 0;
  let oppose = 0;
  const byKind = { member: 0, guest: 0, agent: 0 };
  const byKindOppose = { member: 0, guest: 0, agent: 0 };
  // The kind split, written once and applied to whichever side the position is
  // on. Two copies of this three-way branch is two places for the conservative
  // "unresolved kind counts as a member" fallback to drift apart.
  const bump = (bucket: { member: number; guest: number; agent: number }, actor: ActorRef): void => {
    if (isAgentActor(actor)) bucket.agent += 1;
    else if (actor.kind === 'guest') bucket.guest += 1;
    else bucket.member += 1;
  };
  for (const p of active.values()) {
    if (p.support) {
      support += 1;
      bump(byKind, p.actor);
    } else {
      oppose += 1;
      bump(byKindOppose, p.actor);
    }
  }

  return { distinct: active.size, support, oppose, net: support - oppose, byKind, byKindOppose };
}

/** Humans among the supporters of a tally (`member + guest`). */
export function humanSupport(tally: ActorTally): number {
  return tally.byKind.member + tally.byKind.guest;
}

/** Humans among the OPPOSERS of a tally (`member + guest`) — T104's companion
 * to {@link humanSupport}, reading the opposition split the same way so a caller
 * cannot count one side one way and the other side another. */
export function humanOppose(tally: ActorTally): number {
  return tally.byKindOppose.member + tally.byKindOppose.guest;
}

/** Is any of these actors a human (member OR guest)? */
export function hasHumanIn(actors: ReadonlyArray<ActorRef | undefined>): boolean {
  return (actors ?? []).some((a) => !!a && !isAgentActor(a));
}

/** Is any of these actors an organization MEMBER (guests excluded)? */
export function hasMemberIn(actors: ReadonlyArray<ActorRef | undefined>): boolean {
  return (actors ?? []).some((a) => !!a && !isAgentActor(a) && a.kind !== 'guest');
}

/**
 * THE agent-alone guard, in one place. A corroborated position is reached only
 * when enough DISTINCT actors support it AND at least one of them is a human.
 * No policy value can weaken the human requirement — it is a fixed conjunct
 * here, not a parameter.
 *
 * Feature 029 calls this with (concur, concurring-humans, minVoters); feature
 * 034 calls it with (effective corroborators, human corroborators, class bar).
 */
export function meetsCorroborationQuorum(supporters: number, humanSupporters: number, minSupporters: number): boolean {
  return supporters >= minSupporters && humanSupporters >= 1;
}
