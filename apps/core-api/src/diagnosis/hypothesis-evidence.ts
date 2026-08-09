// hypothesis-evidence.ts — #1032: a denied tool-call result must never stand
// in as "supporting evidence" for a hypothesis.
//
// Confirmed on incident 019fe682's own timeline: `agent.hypothesis.raised`
// (seq 23) cited `evidence: ["cloudwatch/alarms"]`, but that exact query had
// just come back `{"denied":true,"resource":"cloudwatch/alarms"}` (seq 14 and
// again at seq 17) — the model cited a query it never actually got data from.
// The underlying engine's tool-calling loop is not something this file can
// make smarter; what it CAN do is refuse to let a denied resource stand as
// evidence in the timeline event this app persists and shows a human,
// regardless of what the model claims.
//
// A pure function (no I/O, no model, no engine) so it is unit-testable
// exhaustively without either — the diagnosis engine narrates denied queries
// as they happen; `diagnosis.service.ts` accumulates the resource names into
// a Set and passes it here right before appending `agent.hypothesis.raised`.

/**
 * Strips any evidence entry naming a resource this run was denied access to.
 * If that empties the evidence list, the hypothesis is marked `unsupported`
 * rather than left looking evidence-backed with an evidence array that just
 * happens to be empty (indistinguishable from "the model cited nothing").
 * Non-string evidence entries and an absent/non-array `evidence` field pass
 * through untouched — this only ever removes, never invents a shape.
 */
export function sanitizeHypothesisEvidence(
  hypothesis: Record<string, unknown>,
  deniedResources: ReadonlySet<string>,
): Record<string, unknown> {
  if (deniedResources.size === 0 || !Array.isArray(hypothesis.evidence)) return hypothesis;

  const rawEvidence = hypothesis.evidence as unknown[];
  const evidenceDenied = rawEvidence.filter(
    (e): e is string => typeof e === 'string' && deniedResources.has(e),
  );
  if (evidenceDenied.length === 0) return hypothesis;

  const evidence = rawEvidence.filter((e) => typeof e !== 'string' || !deniedResources.has(e));
  return {
    ...hypothesis,
    evidence,
    // Kept, not discarded — a human reviewing the run should be able to see
    // what the model TRIED to cite, not just that something was removed.
    evidenceDenied,
    ...(evidence.length === 0 ? { unsupported: true } : {}),
  };
}
