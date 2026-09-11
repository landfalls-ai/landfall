// match-scoring.ts — 20260825-architecture-auto-mapping (T008).
//
// The 0-1 match/inference quality score (research R3/R9), shared by AwsInferenceService and
// GithubInferenceService. `CONFIDENT_MATCH_THRESHOLD` reuses the exact cutoff value already
// shipped in apps/core-api/src/integrations/github-repo-mapping.service.ts for the same class
// of name-based inference — chosen for plausibility (an already-shipped heuristic operating
// without a reported false-positive pattern), NOT because it is proven to yield SC-002's ≥90%
// precision target (senior design review S4, research R9's correction — see data-model.md §4
// and spec.md's revised Clarifications answer). Raise this constant if the reference-fixture
// test (contracts' Independent Tests) measures below 90% precision.
export const CONFIDENT_MATCH_THRESHOLD = 0.9;

/**
 * Exact (case-insensitive) name match -> 1 (would clear CONFIDENT_MATCH_THRESHOLD); a
 * substring match either direction -> 0.5 (a real but weaker signal, never silently promoted
 * to confident); no relation -> 0. Mirrors GithubRepoMappingService.bestMatch's own heuristic
 * exactly (research R3) — this feature's own AWS-side inference (matching an ECS service name
 * against, e.g., a target group's registered service) uses the identical scale.
 */
export function nameMatchScore(candidate: string, reference: string): number {
  const a = candidate.toLowerCase();
  const b = reference.toLowerCase();
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.5;
  return 0;
}

/**
 * GitHub-side evidence-strength scale (contracts/github-inference-read-operations.md's v1
 * inference rules): a dependency-manifest entry is a declared intent (the strongest v1
 * signal); an SDK import or an env-var reference is weaker (could be dead code, or a
 * reference rather than a running dependency) — scored below a manifest entry, never above
 * CONFIDENT_MATCH_THRESHOLD on its own unless the manifest entry itself is exact.
 */
export type GithubEvidenceKind = 'manifest-entry' | 'sdk-import' | 'env-var-reference';

export function githubEvidenceScore(kind: GithubEvidenceKind): number {
  switch (kind) {
    case 'manifest-entry':
      return 1;
    case 'sdk-import':
    case 'env-var-reference':
      return 0.5;
  }
}

/** True when a score clears the write-gate (SC-002's "precision weighted above recall" —
 * anything below this is recorded only as a skipped, low-confidence Observation, FR-008). */
export function clearsWriteGate(score: number): boolean {
  return score >= CONFIDENT_MATCH_THRESHOLD;
}
