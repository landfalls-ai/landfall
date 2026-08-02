// connection-inference.ts — FR-042: when the AGENT builds a widget autonomously
// it must infer WHICH connection to read from the incident's own context (the
// alarm, entity or resource identifier the incident concerns).
//
// Chosen for flexibility: an incident can genuinely span two accounts, and
// per-widget inference handles that where a single per-incident pin would not.
//
// The accepted risk is that inference CAN BE WRONG, and a wrong inference means a
// chart quietly showing another account's data mid-incident — which FR-024 calls
// the worst outcome available. The choice is therefore admitted only with the
// three constraints that convert a silent error into a visible one, and this
// module implements the third and hardest of them:
//
//   FR-042c: inference MUST FAIL CLOSED. If context yields no connection, or more
//   than one equally, the agent MUST NOT pick arbitrarily. Guessing is never
//   permitted; the fallback is to ask.
//
// Note the shape deliberately mirrors `resolveConnection`: "the agent could not
// tell" and "the read was ambiguous" are the same failure with the same answer.
//
// Pure: no I/O, no clock.

import type { StoredIntegration } from './config-store';
import { accountIdFromArn } from './aws-adapter';

/** What the agent gets to reason from — whatever the incident actually carries. */
export interface IncidentConnectionContext {
  /** ARNs, resource ids, alarm names, endpoints mentioned by the incident. */
  identifiers?: readonly string[];
  /** A region the incident is about, if one is known. */
  region?: string;
  /** A connection id already pinned by the trigger payload, if any. Strongest signal. */
  connectionId?: string;
}

export type ConnectionInference =
  | { status: 'resolved'; connectionId: string; evidence: string }
  | { status: 'unresolved'; reason: 'no-match' | 'ambiguous'; candidates: string[] };

/** One scored candidate, so the tie rule is explicit rather than emergent. */
interface Scored {
  connectionId: string;
  score: number;
  evidence: string;
}

function nonSecretString(c: StoredIntegration, key: string): string {
  const v = c.nonSecrets?.[key];
  return typeof v === 'string' ? v : '';
}

/**
 * Infer exactly one connection, or refuse.
 *
 * Signals, strongest first. Each is a FACT tying the incident to one account —
 * never a heuristic like "the one configured most recently" or "the one labelled
 * production", both of which would be guesses wearing a rule's clothes.
 *
 *   1. an explicit connection id in the trigger payload
 *   2. an AWS account id appearing in an incident ARN matching a connection's
 *      verified account id
 *   3. an endpoint host appearing in an incident identifier matching a
 *      connection's configured endpoint
 *   4. region agreement — the WEAKEST signal, and deliberately only a tiebreak
 *      among connections already matched by something stronger; two connections
 *      in one region are not distinguished by their region.
 */
export function inferConnection(
  context: IncidentConnectionContext,
  connections: readonly StoredIntegration[],
): ConnectionInference {
  const candidates = connections.filter((c) => c.configured);
  if (candidates.length === 0) return { status: 'unresolved', reason: 'no-match', candidates: [] };

  // With exactly one connection, FR-023's single-connection rule already answers
  // this and inference never needs to run (FR-042: "only arises when an
  // organization has more than one connection for a provider").
  if (candidates.length === 1) {
    return {
      status: 'resolved',
      connectionId: candidates[0].connectionId,
      evidence: 'the organization has exactly one connection for this provider',
    };
  }

  if (context.connectionId !== undefined) {
    const pinned = candidates.find((c) => c.connectionId === context.connectionId);
    // A pin naming something that does not exist is NOT a reason to fall back to
    // inference over the rest — same rule as FR-023's `unknown-connection`.
    return pinned
      ? { status: 'resolved', connectionId: pinned.connectionId, evidence: 'the incident names this connection explicitly' }
      : { status: 'unresolved', reason: 'no-match', candidates: candidates.map((c) => c.connectionId).sort() };
  }

  const identifiers = context.identifiers ?? [];
  const accountIds = new Set(
    identifiers.map((id) => accountIdFromArn(id)).filter((a): a is string => Boolean(a)),
  );

  const scored: Scored[] = [];
  for (const c of candidates) {
    const account = nonSecretString(c, 'accountId');
    if (account && accountIds.has(account)) {
      scored.push({ connectionId: c.connectionId, score: 3, evidence: `an incident ARN names AWS account ${account}` });
      continue;
    }
    const endpoint = nonSecretString(c, 'endpoint');
    if (endpoint && identifiers.some((id) => id.includes(endpoint))) {
      scored.push({ connectionId: c.connectionId, score: 2, evidence: `an incident identifier names endpoint ${endpoint}` });
      continue;
    }
    const region = nonSecretString(c, 'region');
    if (context.region && region && region === context.region) {
      scored.push({ connectionId: c.connectionId, score: 1, evidence: `the incident is in region ${region}` });
    }
  }

  if (scored.length === 0) {
    return { status: 'unresolved', reason: 'no-match', candidates: candidates.map((c) => c.connectionId).sort() };
  }

  const best = Math.max(...scored.map((s) => s.score));
  const winners = scored.filter((s) => s.score === best);
  if (winners.length > 1) {
    // Two connections match EQUALLY well. Refuse — this is exactly the case
    // FR-042c exists for, and a tiebreak here would be the arbitrary pick it
    // forbids. The widget is built unresolved and renders as needing a choice.
    return { status: 'unresolved', reason: 'ambiguous', candidates: winners.map((w) => w.connectionId).sort() };
  }
  return { status: 'resolved', connectionId: winners[0].connectionId, evidence: winners[0].evidence };
}
