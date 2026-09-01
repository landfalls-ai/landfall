// meaningfulness.ts — FR-009's settled drop rule, defined in ONE place
// (Landfall Edge T065; spec.md Clarifications 2026-08-31 follow-up, T010(b)).
//
// THE DECISION, so it is not re-argued at the call site: where redaction removes
// so much of a captured entry that the entry is no longer meaningful, **the
// entry is DROPPED, not published.** A meaningless redacted entry is worse than
// a gap — it takes a line on a timeline somebody is reading under time pressure,
// asserts that an investigation step happened whose content nobody can check,
// and invites a teammate to re-derive what it might have said. The gap is honest
// and cheap; the stub is neither.
//
// ⚠️ IT IS A PUBLICATION DECISION ONLY, AND THAT DISTINCTION IS THE WHOLE RULE.
// The raw entry still goes into the local `capture` table and lives out FR-014's
// 7-day window; what is dropped is the outbound copy. Retention and publication
// are different questions and only one of them is being answered here.
//
// ⚠️ AND THE DROP IS COUNTED AND SURFACED, NEVER SILENT. `redact.go` errs toward
// redacting by design, so this path is expected traffic rather than a corner
// case, and an over-aggressive redactor that quietly deleted a responder's work
// would be indistinguishable from a capture pipeline that simply was not
// running. The counter reaches the investigator through the daemon's `status`
// verb and the panel.
//
// ⚠️ NOTHING HERE EVER SEES OR STORES THE REMOVED VALUE. The gate decides from
// the REDACTED text and a count — never from what the detectors matched. That is
// `redact.ts`'s invariant held through the gate rather than relaxed at it.
import { REDACTION_MARKER } from '@landfall/edge-redaction';

/**
 * The threshold, named and versioned so a drop record can say WHICH rule
 * dropped an entry.
 *
 * The id is on the record for the same reason every interrupt must name the rule
 * that fired (Principle VII's measurement obligation): "the redactor is too
 * aggressive" is only actionable if you can tell which threshold moved.
 */
export const MEANINGFULNESS_RULE = {
  id: 'edge.capture.meaningfulness.v1',
  /**
   * How much readable text must survive. Below this an entry cannot say what
   * was investigated: `ran [redacted]` is 12 characters and tells a teammate
   * nothing they could not have assumed.
   */
  minSurvivingChars: 12,
  /**
   * How much of the entry may be redaction markers. Half is the line: an entry
   * that is more marker than content is a description of a redaction, not a
   * description of an investigation step.
   */
  maxRedactedFraction: 0.5,
} as const;

export type MeaningfulnessVerdict =
  | { meaningful: true }
  | {
      meaningful: false;
      /** WHICH condition failed, so the counter is diagnosable rather than a
       * single opaque total. */
      ruleId: string;
      condition: 'too-little-survived' | 'mostly-redacted';
      survivingChars: number;
      redactedFraction: number;
    };

/**
 * Decide whether a redacted summary still says something.
 *
 * Pure and total. Takes the REDACTED text — never the original, never the
 * removed values — so this module cannot become a place a secret passes through.
 */
export function judgeMeaningfulness(
  redactedSummary: string,
  rule: typeof MEANINGFULNESS_RULE = MEANINGFULNESS_RULE,
): MeaningfulnessVerdict {
  const markerCount = countMarkers(redactedSummary);
  const markerChars = markerCount * REDACTION_MARKER.length;
  const total = redactedSummary.length;
  // Non-whitespace characters that are NOT part of a marker. Whitespace is
  // excluded because " [redacted] [redacted] " would otherwise "survive" on its
  // spaces.
  const survivingChars = redactedSummary
    .split(REDACTION_MARKER)
    .join('')
    .replace(/\s+/g, '').length;
  const redactedFraction = total > 0 ? markerChars / total : 0;

  if (markerCount === 0) return { meaningful: true };

  if (survivingChars < rule.minSurvivingChars) {
    return {
      meaningful: false,
      ruleId: rule.id,
      condition: 'too-little-survived',
      survivingChars,
      redactedFraction,
    };
  }
  if (redactedFraction > rule.maxRedactedFraction) {
    return {
      meaningful: false,
      ruleId: rule.id,
      condition: 'mostly-redacted',
      survivingChars,
      redactedFraction,
    };
  }
  return { meaningful: true };
}

function countMarkers(text: string): number {
  let n = 0;
  let at = text.indexOf(REDACTION_MARKER);
  while (at !== -1) {
    n += 1;
    at = text.indexOf(REDACTION_MARKER, at + REDACTION_MARKER.length);
  }
  return n;
}
