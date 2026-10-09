// confidence.ts — the three-way classification every element of a manager brief
// carries (feature 042, FR-018/FR-021/FR-022; contracts/manager-brief.md).
//
// Pure, total, deterministic. Same inputs ⇒ same outputs, always.
//
// ── The order of the checks is the whole safety property ────────────────────
//
//   1. QUARANTINE FIRST. Content the room has flagged and corroborated as wrong
//      (feature 029) is REMOVED — it never reaches a classification, so it can
//      never appear under any label, in any section, under any configuration
//      (FR-020). `classifyClaim` returns `null` for it, and every caller must
//      drop a null rather than render it.
//
//   2. GATE-OFF SECOND, AS AN EXPLICIT BRANCH. This is the correction the
//      feature exists to make.
//
//      Feature 034's admission gate ships DEFAULT-OFF, and when it is off
//      `projectClaims` sets `admittedSeqs` to EVERY claim — a deliberate
//      pass-through so the agent-context filter does not starve. Reading that
//      set naively here would mean: turn the safety mechanism OFF and every
//      unverified guess becomes `established` and lands in the stakeholder
//      paragraph a manager forwards to customers. The natural implementation is
//      exactly backwards.
//
//      So the gate-off case is written as its own branch ABOVE the admission
//      lookup, and it degrades toward caution: nothing claim-shaped may be
//      established, everything becomes a `working-theory` with
//      `basis: 'gate-disabled'`, and the brief says the gate is off.
//      DISABLING A SAFETY MECHANISM MAKES THE BRIEF MORE CAUTIOUS, NEVER LESS.
//
//   3. Recorded facts are exempt, and that carve-out is what keeps the feature
//      useful. It lives in `recordedFact()` rather than here, because a record
//      is not a claim: it never passes through this function at all. When the
//      incident opened, its lifecycle, the severity a human declared, who is
//      present, and whether an approval is pending are properties of the event
//      log. "The CDN rollback caused it" is an assertion about the world.

import type {
  ClaimLike,
  Classified,
  ClassifiedClaim,
  Confidence,
  ConfidenceBasis,
} from './types';

/** Everything the classification is allowed to see. All of it is projected. */
export interface ConfidenceInputs {
  /**
   * The EFFECTIVE corroboration gate: feature 034's product switch AND the
   * tenant's own flag. Ships `false`.
   */
  gateEnabled: boolean;
  /** `projectClaims(...).admittedSeqs`. Meaningless when `gateEnabled` is false. */
  admittedSeqs: ReadonlySet<number>;
  /** `projectVetting(...).quarantinedSeqs` — feature 029. Applied FIRST. */
  quarantinedSeqs: ReadonlySet<number>;
  /** Claims whose data descriptor the PLATFORM re-resolved successfully. */
  verifiedSeqs: ReadonlySet<number>;
}

/** What a manager is told when the corroboration gate is off. */
export const GATE_DISABLED_EXPLANATION =
  'This organization has not enabled corroboration, so this has not been checked by anyone ' +
  'other than its author.';

/** A property of the event log. Established without corroboration (FR-022). */
export function recordedFact<T>(value: T): Classified<T> {
  return { value, confidence: 'established', basis: 'recorded-fact' };
}

/** True for a classification the brief may put in an established-only field. */
export function isEstablished(c: { confidence: Confidence }): boolean {
  return c.confidence === 'established';
}

/**
 * Classify ONE claim.
 *
 * Returns `null` when the claim is EXCLUDED — quarantined by feature 029. A
 * null is a deletion, not a label: callers drop it. There is deliberately no
 * `'excluded'` value in {@link Confidence}, so an excluded item cannot be
 * rendered by accident.
 */
export function classifyClaim(
  claim: ClaimLike,
  inputs: ConfidenceInputs,
): ClassifiedClaim | null {
  // (1) QUARANTINE — before anything else, unconditionally (FR-020).
  if (inputs.quarantinedSeqs.has(claim.seq)) return null;

  const base = {
    seq: claim.seq,
    statement: claim.statement,
    claimClass: claim.claimClass,
  };

  // (2) THE GATE-OFF BRANCH (FR-021, SC-005). Explicit, and above the admission
  //     lookup, precisely because `admittedSeqs` is a pass-through when the gate
  //     is off. See the file header.
  if (!inputs.gateEnabled) {
    return {
      ...base,
      confidence: 'working-theory',
      basis: 'gate-disabled',
      whatWouldEstablishIt: GATE_DISABLED_EXPLANATION,
    };
  }

  // (3) A platform verification of an observation's own descriptor. Not an
  //     agent's claim to have verified something — only the verification
  //     service can produce this record.
  if (claim.claimClass === 'observation' && inputs.verifiedSeqs.has(claim.seq)) {
    return { ...base, confidence: 'established', basis: 'verified-observation' };
  }

  // (4) Admitted by feature 034's gate.
  if (inputs.admittedSeqs.has(claim.seq)) {
    return { ...base, confidence: 'established', basis: 'admitted-claim' };
  }

  // (5) Not admitted. An agent alone is called out separately from a merely
  //     under-corroborated human claim, because they are different situations
  //     and a manager benefits from knowing which one this is.
  const basis: ConfidenceBasis = claim.humanInChain ? 'staged-claim' : 'agent-hypothesis';
  return {
    ...base,
    confidence: 'working-theory',
    basis,
    whatWouldEstablishIt:
      claim.shortfallText && claim.shortfallText.trim() !== ''
        ? claim.shortfallText
        : basis === 'agent-hypothesis'
          ? 'At least one human must author or corroborate this before it can be established.'
          : 'This has not yet been corroborated by a distinct participant.',
  };
}

/**
 * Classify a list of claims, dropping the excluded ones. Order is preserved and
 * stable (input order, which callers sort by `seq`) so the result is
 * byte-identical across repeated calls (SC-006).
 */
export function classifyClaims(
  claims: readonly ClaimLike[],
  inputs: ConfidenceInputs,
): ClassifiedClaim[] {
  const out: ClassifiedClaim[] = [];
  for (const claim of [...claims].sort((a, b) => a.seq - b.seq)) {
    const classified = classifyClaim(claim, inputs);
    if (classified) out.push(classified);
  }
  return out;
}

/**
 * The brief's own explanation of how to read its labels (FR-022 requires the
 * recorded-fact carve-out be stated; FR-021 requires the gate's state be
 * stated). Fixed text — no incident data, no model.
 */
export function confidenceNote(gateEnabled: boolean): string {
  const common =
    'Facts recorded in the incident log (timing, severity as declared, who is engaged, which fix ' +
    'is suggested) are shown as established, because a record is not an assertion. Claims about cause ' +
    'or impact are shown as established only when corroborated.';
  return gateEnabled
    ? `${common} This organization has corroboration enabled.`
    : `${common} This organization has not enabled corroboration, so no claim below has been ` +
        'checked by anyone other than its author, and nothing claim-shaped is presented as ' +
        'established.';
}
