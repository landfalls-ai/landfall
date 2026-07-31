// policy.ts — the pure quarantine DECISION rule (feature 029). This is the single
// place that encodes the confirmed quorum: an item is quarantined ONLY when
//   • net-concur ≥ threshold (default 2) AND ≥ minVoters distinct CONCURRING
//     voters (default 2) AND at least one of them is a HUMAN — so an agent (or
//     agents) voting alone can NEVER meet the distinct-voter minimum to silence a
//     human (SC-005); OR
//   • a SELF-RETRACTION by the poster (no corroboration required, FR-014).
// A human OVERRIDE beats this rule entirely and is handled in the projection, not
// here. Pure, total, no I/O.

import { meetsCorroborationQuorum } from './quorum';
import type { ConfidenceTally, Flag } from './types';

export interface QuarantinePolicy {
  /** Net concur-wrong votes required (`concur - dissent`). */
  threshold: number;
  /** Distinct CONCURRING voters required (corroboration). */
  minVoters: number;
}

export const DEFAULT_POLICY: QuarantinePolicy = { threshold: 2, minVoters: 2 };

export interface QuarantineOutcome {
  quarantine: boolean;
  trigger?: 'tally' | 'self-retraction';
}

/**
 * Decide whether the tally + flags cross into quarantine. Never throws.
 * `flags` is consulted only for a self-retraction shortcut; the corroborated
 * tally rule requires a human concurring voter (the agent-alone guard).
 */
export function decideQuarantine(
  tally: ConfidenceTally,
  flags: Flag[],
  policy: QuarantinePolicy = DEFAULT_POLICY,
): QuarantineOutcome {
  // A self-retraction by the original poster quarantines with no corroboration.
  if (flags.some((f) => f.selfRetraction)) return { quarantine: true, trigger: 'self-retraction' };

  const threshold = Number.isFinite(policy.threshold) ? policy.threshold : DEFAULT_POLICY.threshold;
  const minVoters = Number.isFinite(policy.minVoters) ? policy.minVoters : DEFAULT_POLICY.minVoters;

  // The distinct-supporters + at-least-one-human rule lives in quorum.ts, shared
  // verbatim with feature 034's decideAdmission — one agent-alone guard, not two
  // (034 research.md D1). This call is behavior-identical to the inline
  // `tally.concur >= minVoters && tally.concurByKind.human >= 1` it replaced.
  const corroborated = meetsCorroborationQuorum(tally.concur, tally.concurByKind.human, minVoters);
  if (tally.net >= threshold && corroborated) return { quarantine: true, trigger: 'tally' };

  return { quarantine: false };
}
