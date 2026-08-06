// intent-match.ts — the pure decision half of join-before-create (story #192,
// task #235). No I/O, no clock beyond what is passed in, no Prisma: the caller
// loads candidates, this file decides. Everything here is unit-tested in
// `intent-match.spec.ts` against the adversarial cases, because the failure
// this feature has to avoid is a *wrong* answer, not a slow one.
//
// THE RULE, AND WHY IT IS THIS STRICT
//
// Story #192 names the way this feature dies: "the slice that can burn the
// feature's credibility with junk incidents". There are two ways to produce
// junk, and they pull in opposite directions:
//
//   * attach too eagerly — an engineer's `kubectl` on `billing-api` joins an
//     unrelated open incident, and now a real war room has a stranger in it
//     and a contribution trail nobody can explain;
//   * create too eagerly — every poke at production opens a room.
//
// `findSimilarIncidents()` (libs/triggers) scores +3 for same entity, +3 for
// same signal, and up to +1.0 for shared title keywords. Its floor is score > 0,
// which means a SINGLE shared title keyword is enough to be "similar". That is
// the right floor for *suggesting* related incidents to a human in a panel — it
// is nowhere near strong enough to auto-join a room without one.
//
// So attaching here requires an EXACT ENTITY MATCH — one of the hints the local
// policy file named is, character for character (case-insensitively), the entity
// an open incident is already about. Title keywords alone never attach; they can
// only break a tie between two incidents that both matched on entity. A
// same-category match is likewise never sufficient on its own: every Kubernetes
// investigation shares a category with every open Kubernetes incident.
//
// The consequence is deliberate and worth stating plainly: an intent with NO
// entity hints can never attach. It opens a provisional incident instead, which
// self-archives. That is the correct direction to be wrong in — a provisional
// incident that nobody corroborates disappears on its own, whereas a wrong
// attach writes a stranger into someone else's timeline permanently.
import { findSimilarIncidents, type IncidentSummary } from '@landfall/triggers';
import type { DeclaredIntent } from '@landfall/contracts';

/**
 * An OPEN incident, as far as matching is concerned. `entity` and `signal` are
 * projected from the timeline by the caller: `entity` from `incident.triggered`
 * (`payload.entity.id`), `signal` from the `edge.provisional` marker's category
 * when there is one and `''` otherwise.
 *
 * `signal` is empty for ordinary monitoring-created incidents ON PURPOSE. It is
 * not that their signal is unknown — it is that "category" is this feature's
 * vocabulary, not theirs, and pretending a CloudWatch 5xx alarm has a
 * `kubernetes` category would hand out a free +3 on a coincidence of naming.
 */
export interface MatchCandidate extends IncidentSummary {
  /** Set when this incident is itself an unconfirmed provisional room (#235). */
  provisional?: {
    /** The session subject that declared the intent which opened it. */
    declaredBy: string;
    /** The declared category it was opened for. */
    category: string;
  };
  /** Epoch milliseconds the incident was created; used only to break ties. */
  createdAtMs?: number;
}

/** What the matcher concluded. `attach` carries the incident to join. */
export type IntentMatch =
  | { kind: 'attach'; incidentId: string; score: number; reasons: string[] }
  | { kind: 'no-match' };

/**
 * The minimum score that may auto-attach. Equal to `findSimilarIncidents()`'s
 * same-entity weight, and paired with the hard `same entity` requirement below
 * — the threshold alone would also be satisfied by a same-signal match, which
 * is exactly the loose behaviour this must not have.
 */
export const ATTACH_MIN_SCORE = 3;

/** The reason string `findSimilarIncidents()` emits for an exact entity hit. */
const SAME_ENTITY = 'same entity';

/**
 * Build the ranking target for one entity hint.
 *
 * The title is synthesized from the classification and nothing else — it is the
 * only text this feature has, since the raw command line never left the
 * engineer's machine (#231's schema makes that structural). It gives the keyword
 * overlap something to work with when two candidates tie on entity.
 */
function targetFor(intent: DeclaredIntent, hint: string) {
  return {
    entity: hint,
    signal: intent.category,
    title: `${intent.category} ${intent.entityHints.join(' ')}`.trim(),
  };
}

/**
 * Rank every entity hint against every candidate and return the best attachable
 * incident, or `no-match`.
 *
 * Every hint is ranked, not just the first: the schema documents hints as "most
 * specific first", but the most specific name is not necessarily the one an
 * existing incident happens to be keyed on — an incident opened by a CloudWatch
 * alarm is about a distribution id, while the engineer's policy file may name
 * both that id and the service behind it. Taking the best match over all hints
 * costs nothing (the candidate set is already bounded by the caller) and finds
 * the join that a single-hint version would miss.
 *
 * Ties break on score, then on incident id, so the same inputs always produce
 * the same answer on every replica.
 */
export function matchDeclaredIntent(
  intent: DeclaredIntent,
  candidates: MatchCandidate[],
): IntentMatch {
  let best: { incidentId: string; score: number; reasons: string[] } | null =
    null;

  for (const hint of intent.entityHints) {
    for (const scored of findSimilarIncidents(
      targetFor(intent, hint),
      candidates,
    )) {
      // BOTH conditions, not either. See the header: the score floor alone
      // would admit a same-category match, and `same entity` alone is already
      // worth 3 — requiring both makes the intent of the rule readable at the
      // call site rather than encoded in a number.
      if (scored.score < ATTACH_MIN_SCORE) continue;
      if (!scored.reasons.includes(SAME_ENTITY)) continue;

      if (
        !best ||
        scored.score > best.score ||
        (scored.score === best.score && scored.incidentId < best.incidentId)
      ) {
        best = {
          incidentId: scored.incidentId,
          score: scored.score,
          reasons: scored.reasons,
        };
      }
    }
  }

  return best ? { kind: 'attach', ...best } : { kind: 'no-match' };
}

/**
 * The one dedup that entity matching cannot do: the same person declaring the
 * same kind of intent again, having named nothing recognizable either time.
 *
 * Without this, an engineer whose policy file matches a command that names no
 * entity gets a fresh provisional incident per command — the exact junk-incident
 * failure #192 warns about, produced by the safest-looking path in the file.
 * Entity matching cannot catch it because there is no entity to match on.
 *
 * Scoped to the SAME declaring subject deliberately. Two different engineers
 * poking at `database` at the same time is a genuine second signal — it is
 * arguably the most interesting thing this feature can observe — and collapsing
 * them into one room would throw that away. One engineer poking six times is
 * one investigation.
 *
 * THE OLDEST ROOM WINS, not the newest. The resolver's advisory lock means two
 * of these should not exist in the first place, but the lock degrades to
 * unserialized when it cannot be acquired, so this has to pick a winner that
 * every replica agrees on AND that does not move: converging on the FIRST room
 * opened for this (declarer, category) means a stray duplicate is abandoned
 * immediately and self-archives, whereas converging on the newest would let each
 * successive duplicate steal the investigation from the one before it. Ties on
 * timestamp — and candidates loaded without one — fall back to the smallest
 * incident id, which is stable for the same reason.
 */
export function findOwnOpenProvisional(
  intent: DeclaredIntent,
  humanActorId: string,
  candidates: MatchCandidate[],
): string | null {
  const own = candidates
    .filter(
      (c) =>
        c.provisional?.declaredBy === humanActorId &&
        c.provisional.category === intent.category,
    )
    .sort((a, b) => {
      const at = a.createdAtMs ?? Number.POSITIVE_INFINITY;
      const bt = b.createdAtMs ?? Number.POSITIVE_INFINITY;
      if (at !== bt) return at - bt;
      return a.incidentId < b.incidentId ? -1 : a.incidentId > b.incidentId ? 1 : 0;
    });
  return own.length > 0 ? own[0].incidentId : null;
}
