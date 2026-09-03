// interrupt-policy.ts — FR-020's per-participant interrupt ceiling as DATA, plus
// the non-overridable structural cap (Landfall Edge T086; `data-model.md` §9).
//
// ⚠️ THIS FILE COPIES `libs/vetting/src/kinds.ts` VERBATIM IN SHAPE, AND THE
// COPY IS THE POINT. That file solved the identical problem for the admission
// gate — a shipped default, a tenant/engagement override, and a floor no layer
// can cross — and its own header states the discipline this one inherits:
//
//   "`clampToFloor` is applied INSIDE `decideAdmission` (not merely validated at
//    the write path), so a caller that skips validation — or a value that
//    reached the database by any other route — still cannot weaken the gate."
//
// So {@link clampToCeiling} is applied inside {@link routeEvent}'s budget rule,
// not only where a per-incident override is written. An override that arrived
// from a database row, a migration, a fixture or a future admin API still cannot
// buy a seventeenth interruption.
//
// ── THE STRICTNESS DIRECTION, STATED RATHER THAN ASSUMED ────────────────────
//
// `tightenOnly` (`kinds.ts:186`) folds an override onto a base keeping only what
// makes the gate STRICTER. "Stricter" here means QUIETER: fewer interruptions is
// the safe direction, because the failure this whole story exists to prevent is
// an investigator interrupted so often they stop reading the interruptions.
//
//   • LOWERING the ceiling is unconditional. Zero is a legal value: an incident
//     can be declared interrupt-free and nothing can overrule that.
//   • RAISING it is bounded by {@link HARD_MAX_INTERRUPTS_PER_PARTICIPANT}, the
//     structural cap — the exact role `PRODUCT_FLOOR` plays for admission. A
//     per-incident override is a knob, not an escape hatch.
//
// The numbers themselves live in `libs/contracts`' `edge-routing.ts` (T014),
// where they are the WIRE contract, and are imported rather than restated. Two
// declarations of a ceiling is two ceilings, and the one that drifts is always
// the one the decision path actually reads.
import {
  clampToCeiling,
  DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT,
  DEFAULT_RETRACTION_DELIVERY_MODE,
  HARD_MAX_INTERRUPTS_PER_PARTICIPANT,
  resolveRetractionDeliveryMode,
  type InterruptPolicy,
} from '@landfall/contracts';

export {
  clampToCeiling,
  DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT,
  HARD_MAX_INTERRUPTS_PER_PARTICIPANT,
  type InterruptPolicy,
};

/**
 * The shipped default, as a table rather than a bare number.
 *
 * A table because FR-020 says "configurable per-incident" and a bare constant is
 * where a second, undocumented knob eventually gets added beside it. One row
 * today; the shape is what makes a second row a data change rather than a code
 * change, exactly as `KIND_POLICIES` does for admission.
 */
export const INTERRUPT_POLICY: Readonly<Record<'incident', InterruptPolicy>> = Object.freeze({
  incident: Object.freeze({
    maxInterruptsPerParticipant: DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT,
    // Main-Context Governance FR-021: how a retracted, already-pulled item is
    // delivered. The DEFAULT lets the ladder decide (interrupt only the
    // investigator whose line or own contribution depends on it).
    retractionMode: DEFAULT_RETRACTION_DELIVERY_MODE,
  }),
});

/** The shipped policy every incident starts from. */
export function defaultInterruptPolicy(): InterruptPolicy {
  return { ...INTERRUPT_POLICY.incident };
}

/**
 * Fold a per-incident override onto the base policy.
 *
 * TOTAL: a malformed, partial or hostile override is REPAIRED rather than
 * rejected, because this runs on the DECISION path where throwing would fail
 * open — `clampToFloor`'s stated reason, unchanged. A `NaN`, a negative, a
 * fractional value or a value that arrived as a string still yields a legal
 * ceiling.
 *
 * See the file header for why lowering is unconditional and raising is capped.
 */
export function mergeInterruptPolicy(
  base: InterruptPolicy,
  override: Partial<InterruptPolicy> | undefined,
): InterruptPolicy {
  const baseCeiling = clampToCeiling(base?.maxInterruptsPerParticipant);
  const raw = override?.maxInterruptsPerParticipant;
  // ⚠️ A MALFORMED OVERRIDE IS A NO-OP, NOT A DEFAULT. `clampToCeiling` repairs
  // an unusable value to the SHIPPED default (4), which is the right answer for
  // "no policy at all" and the WRONG one here: an incident whose ceiling a human
  // lowered to 1 would have it silently RAISED to 4 by a garbage field. So the
  // override is discarded before the clamp ever sees it. `tightenOnly`'s own
  // rule, in this file's direction: a loosening input is ignored, never applied.
  // Main-Context Governance FR-021: the retraction mode is a closed enum, so an
  // override wins only when it names a legal mode; otherwise the base's mode
  // stands, and a base with none resolves to the shipped default. Total: a
  // garbage column value can never reach the ladder.
  const retractionMode =
    override?.retractionMode !== undefined
      ? resolveRetractionDeliveryMode(override.retractionMode)
      : resolveRetractionDeliveryMode(base?.retractionMode);
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { maxInterruptsPerParticipant: baseCeiling, retractionMode };
  }
  // One call does both halves of the contract: `Math.max(0, …)` lets an override
  // lower the ceiling to anything down to zero, and the hard cap bounds it on
  // the way up. There is no branch in which an unclamped value reaches a caller.
  return { maxInterruptsPerParticipant: clampToCeiling(raw), retractionMode };
}
