// subject-key.ts — 20260825-architecture-auto-mapping (T007).
//
// Deterministic subjectKey builders, carrying the connection/account dimension so two AWS
// accounts' or two connections' identically-named resources never collide (senior design
// review M5, research R17, contracts/architecture-map-write-port.md). Also exports the
// in-pass cross-provider correlation index used to satisfy FR-006/the spec's own Edge Case
// ("the same real dependency is observable from two different integrations... one element
// with two attestations, not two elements") — found during this implementer's own
// `/speckit.analyze` self-review (data-model.md §2a), since the provider-namespaced shapes
// below are deliberately disjoint and would otherwise never collide even for the SAME real
// service.

/** One AWS connection/account addressed by a Mapping Pass. `accountId` is only present for a
 * declared member account of a management-account connection (feature 079). */
export interface AwsScope {
  connectionId: string;
  accountId?: string;
}

/** The `${connectionId}:${accountId ?? connectionId}` fragment shared by every AWS-scoped key. */
function awsAccountFragment(scope: AwsScope): string {
  return `${scope.connectionId}:${scope.accountId ?? scope.connectionId}`;
}

/** An AWS ECS service — one Architecture Element per running service (FR-004). */
export function awsEcsServiceKey(scope: AwsScope, cluster: string, serviceName: string): string {
  return `service:aws:${awsAccountFragment(scope)}:ecs:${cluster}/${serviceName}`;
}

/** An AWS ELBv2 target group — feeds the checkout->target-group relationship inference. */
export function awsTargetGroupKey(scope: AwsScope, targetGroupArn: string): string {
  return `elb-target-group:aws:${awsAccountFragment(scope)}:${targetGroupArn}`;
}

/** A relationship between two subjectKeys (either provider) — FR-004's "dependencies between
 * services". Order matters (from -> to); never symmetric. */
export function relationshipKey(fromSubjectKey: string, toSubjectKey: string): string {
  return `${fromSubjectKey}->${toSubjectKey}`;
}

/** A managed AWS external dependency (RDS, ElastiCache, SQS/SNS, S3, DynamoDB, …) attached to
 * the org's own compute — FR-004 v1 scope (a). */
export function awsExternalManagedKey(scope: AwsScope, resourceType: string, resourceId: string): string {
  return `ext:aws:${awsAccountFragment(scope)}:${resourceType}:${resourceId}`;
}

/** A GitHub-derived service element, when it did NOT correlate to an already-derived AWS
 * element this pass (the Edge Case's "checked-in but abandoned" case — a real, GitHub-only
 * element, never discarded). `subPath` distinguishes a monorepo's several service roots
 * within one repository (Edge Case: "a monorepo contains many services; a single repository
 * is not a single service") — omitted when the manifest lives at the repo root. */
export function githubServiceKey(connectionId: string, repoFullName: string, subPath?: string): string {
  return subPath
    ? `service:github:${connectionId}:repo:${repoFullName}/${subPath}`
    : `service:github:${connectionId}:repo:${repoFullName}`;
}

/** A third-party SaaS dependency inferable from source-control content — FR-004 v1 scope (b).
 * Inherently GitHub-only in v1: no independent AWS-side signal exists for a SaaS dependency,
 * so this never goes through the cross-provider correlation step below. */
export function githubExternalSaasKey(connectionId: string, vendor: string): string {
  return `ext:github:${connectionId}:saas:${vendor}`;
}

/**
 * The in-pass, in-memory index `AwsInferenceService` builds and `GithubInferenceService`
 * consults, keyed by the BARE resource name (lowercased) so a repo named `checkout-service`
 * can be correlated against an ECS service named `checkout` using the exact same
 * exact-match/substring-match rules `match-scoring.ts`/`GithubRepoMappingService`'s own
 * precedent already use (data-model.md §2a).
 */
export type CrossProviderServiceIndex = Map<string, { bareName: string; subjectKey: string }>;

export function newCrossProviderServiceIndex(): CrossProviderServiceIndex {
  return new Map();
}

/** Called by `AwsInferenceService` for every AWS-derived service element it writes. */
export function recordAwsService(index: CrossProviderServiceIndex, bareName: string, subjectKey: string): void {
  index.set(bareName.toLowerCase(), { bareName, subjectKey });
}

export interface ServiceKeyResolution {
  subjectKey: string;
  /** true when this reused an AWS-derived key (a second attestation on the same element,
   * FR-006) rather than minting a new GitHub-only key. */
  correlatedWithAws: boolean;
}

/**
 * `GithubInferenceService`'s own repo/service name correlation: mirrors
 * `GithubRepoMappingService.bestMatch`'s exact heuristic (research R3) — an exact
 * case-insensitive match scores 1, a substring match either direction scores 0.5, anything
 * else scores 0 and is not a match at all. A match at or above the shared 0.9 write-gate
 * threshold reuses the AWS-derived subjectKey; below that (or no candidate at all), this
 * mints its own GitHub-only key instead of force-merging a weak guess.
 */
export function resolveOrMintServiceKey(
  index: CrossProviderServiceIndex,
  candidateName: string,
  connectionId: string,
  repoFullName: string,
  confidentMatchThreshold: number,
): ServiceKeyResolution {
  const s = candidateName.toLowerCase();
  let best: { subjectKey: string; confidence: number } | undefined;
  for (const entry of index.values()) {
    const name = entry.bareName.toLowerCase();
    let confidence = 0;
    if (name === s) confidence = 1;
    else if (name.includes(s) || s.includes(name)) confidence = 0.5;
    if (confidence > (best?.confidence ?? 0)) {
      best = { subjectKey: entry.subjectKey, confidence };
    }
  }
  if (best && best.confidence >= confidentMatchThreshold) {
    return { subjectKey: best.subjectKey, correlatedWithAws: true };
  }
  return { subjectKey: githubServiceKey(connectionId, repoFullName), correlatedWithAws: false };
}
