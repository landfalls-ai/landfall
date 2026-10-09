// aws-policy-generator.ts — 604-aws-iam-onboarding (Stories 2-3 / issues #606-#607,
// research.md R4/R5, data-model.md §3-4, contracts/aws-trust-policy.md,
// contracts/aws-permission-policy.md).
//
// Pure, I/O-free functions that assemble the two IAM policy documents the guided
// wizard shows an administrator: the trust policy (Story 2) naming Landfall's own
// platform principal + a connection's external id, and the least-privilege
// permission policy (Story 3) scoped to exactly the AWS actions Landfall's
// CloudWatch signal plugin actually calls.
//
// BASE_ACTIONS / ARCHITECTURE_MAP_ACTIONS / OPTIONAL_ACTIONS are the ONE source
// of truth for what "least privilege" means here. They are kept honest against
// the real, live `CloudWatchPlugin` catalog by a drift test that lives in
// apps/core-api (this lib cannot import `@landfall/signals` without an Nx
// dependency cycle — `libs/signals` already imports `@landfall/integrations` —
// research.md R5, senior design review S2).

/**
 * The trust-policy document an administrator pastes as their IAM role's trust
 * relationship — the standard shape AWS's own "Edit trust relationship" console
 * step and `--assume-role-policy-document` expect (data-model.md §3). Pure: no
 * I/O — the caller resolves `principalArn` (via `AwsOnboardingInfoService`) and
 * `externalId` (via `AwsRoleDraftService`) itself.
 */
export function buildTrustPolicy(principalArn: string, externalId: string): object {
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Principal: { AWS: principalArn },
        Action: 'sts:AssumeRole',
        Condition: { StringEquals: { 'sts:ExternalId': externalId } },
      },
    ],
  };
}

/**
 * FR-010: always granted, unconditionally — exactly the six actions
 * `CloudWatchPlugin`'s non-add-on operations issue (research.md R5). The drift
 * test in `apps/core-api` asserts these equal the live plugin catalog's own
 * `iamActions` grouped under `permissionTier: 'core'`.
 */
export const BASE_ACTIONS = [
  'cloudwatch:ListMetrics',
  'cloudwatch:GetMetricData',
  'cloudwatch:GetMetricStatistics',
  'logs:DescribeLogGroups',
  'logs:DescribeLogStreams',
  'logs:FilterLogEvents',
] as const;

/**
 * FR-014's "architecture-map" tier (research.md R5, senior design review S1) —
 * already called UNCONDITIONALLY by the shipped, default-on daily
 * architecture-mapping background pass (`apps/core-api/src/architecture/
 * aws-inference.service.ts`). Declining this silently breaks that feature, so
 * the wizard pre-checks it by default rather than presenting it as an
 * easy-to-decline generic extra.
 */
export const ARCHITECTURE_MAP_ACTIONS = [
  'elasticloadbalancing:DescribeTargetHealth',
  'elasticloadbalancing:DescribeLoadBalancers',
  'elasticloadbalancing:DescribeTargetGroups',
  'ecs:ListClusters',
  'ecs:ListServices',
] as const;

/**
 * FR-014's "optional-capabilities" tier — genuinely optional: no unconditional,
 * default-on code path calls either action today; the investigator agent uses
 * them opportunistically. Unchecked by default in the wizard.
 */
export const OPTIONAL_ACTIONS = ['ecs:DescribeServices', 'cloudtrail:LookupEvents'] as const;

/**
 * FR-016: an open, extensible id set (research.md R5, senior design review S3)
 * rather than a boolean — epic #627's three future stories each add one more id
 * here without touching `buildPermissionPolicy`'s statement-assembly logic.
 */
export type AddonId = 'architecture-map' | 'optional-capabilities';

const ADDON_BLOCKS: Record<AddonId, { sid: string; actions: readonly string[] }> = {
  'architecture-map': { sid: 'LandfallArchitectureMap', actions: ARCHITECTURE_MAP_ACTIONS },
  'optional-capabilities': { sid: 'LandfallOptionalCapabilities', actions: OPTIONAL_ACTIONS },
};

/**
 * A supplied log-group ARN, normalized to end in `:*` (research.md R5, senior
 * design review S4) — AWS's resource-level `DescribeLogStreams`/
 * `FilterLogEvents` permissions require that suffix to actually match a log
 * group's streams. Idempotent: an ARN already ending in `:*` is left alone.
 */
function normalizeLogGroupArn(arn: string): string {
  return arn.endsWith(':*') ? arn : `${arn}:*`;
}

export interface PermissionPolicyStatement {
  Sid: string;
  Effect: 'Allow';
  Action: string[];
  Resource: string | string[];
}

export interface PermissionPolicyDocument {
  Version: '2012-10-17';
  Statement: PermissionPolicyStatement[];
}

export interface PermissionPolicyInput {
  /** Specific CloudWatch Logs group ARNs to scope the logs-read statement to.
   * Omitted/empty falls back to `Resource: "*"` (FR-012). */
  logGroupArns?: string[];
  /** Which opt-in capability tiers to include as their OWN, separately-labeled
   * statements (FR-014) — never merged into the base grant or into each other. */
  addons?: AddonId[];
}

export interface PermissionPolicyResult {
  document: PermissionPolicyDocument;
  /** Human-readable explanatory copy (FR-012/FR-013), not part of the IAM
   * document itself — the wizard renders these next to the generated JSON. */
  notes: string[];
}

/**
 * The least-privilege permission-policy document (Story 3). Three
 * always-present statements — `LandfallCloudWatchMetrics`,
 * `LandfallCloudWatchLogsDiscovery` (`logs:DescribeLogGroups` only, always
 * account-wide — an AWS list operation that cannot be scoped to one log group,
 * research.md R5/S4), `LandfallCloudWatchLogsRead` — plus one statement per
 * requested, recognized addon id. Pure: no I/O, no AWS call. An unrecognized
 * addon id is silently ignored (forward-compatible with an older/newer client —
 * contracts/aws-permission-policy.md), never a thrown error.
 */
export function buildPermissionPolicy(input: PermissionPolicyInput = {}): PermissionPolicyResult {
  const logGroupArns = (input.logGroupArns ?? []).map((arn) => arn.trim()).filter((arn) => arn.length > 0);
  const hasLogGroups = logGroupArns.length > 0;

  const statements: PermissionPolicyStatement[] = [
    {
      Sid: 'LandfallCloudWatchMetrics',
      Effect: 'Allow',
      Action: ['cloudwatch:ListMetrics', 'cloudwatch:GetMetricData', 'cloudwatch:GetMetricStatistics'],
      Resource: '*',
    },
    {
      Sid: 'LandfallCloudWatchLogsDiscovery',
      Effect: 'Allow',
      Action: ['logs:DescribeLogGroups'],
      Resource: '*',
    },
    {
      Sid: 'LandfallCloudWatchLogsRead',
      Effect: 'Allow',
      Action: ['logs:DescribeLogStreams', 'logs:FilterLogEvents'],
      Resource: hasLogGroups ? logGroupArns.map(normalizeLogGroupArn) : '*',
    },
  ];

  for (const id of input.addons ?? []) {
    const block = ADDON_BLOCKS[id];
    if (!block) continue; // forward-compatible: an unrecognized id is ignored, not a 400
    statements.push({ Sid: block.sid, Effect: 'Allow', Action: [...block.actions], Resource: '*' });
  }

  const notes: string[] = [
    'CloudWatch metrics actions (ListMetrics, GetMetricData, GetMetricStatistics) do not support resource-level scoping in IAM. That is an AWS platform limitation, not a Landfall shortcut, so this statement is always account-wide.',
    'logs:DescribeLogGroups is an AWS list operation that cannot be scoped to a specific log group, so this statement is always account-wide regardless of which log groups you name below.',
  ];
  if (!hasLogGroups) {
    notes.push(
      'No log group was named, so the remaining logs actions above are also account-wide. Pass one or more log group ARNs to scope them to exactly those groups.',
    );
  }

  return { document: { Version: '2012-10-17', Statement: statements }, notes };
}
