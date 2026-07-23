// aws-plan.ts — pure mapping from a remediation action to the AWS API call it
// implies (feature 007 + LocalStack). Kept in the pure lib so the decision is
// jest-testable with NO AWS SDK / no LocalStack; the core-api adapter dispatches
// the planned call through the SDK against the configured endpoint (LocalStack in
// dev — real API calls, demo creds, never production).

export interface EcsUpdatePlan {
  service: 'ecs';
  op: 'update-service';
  cluster: string;
  ecsService: string;
  forceNewDeployment?: boolean;
  desiredCount?: number;
}
export interface CloudFrontInvalidatePlan {
  service: 'cloudfront';
  op: 'invalidate';
  distributionId: string;
  paths: string[];
}
export type AwsActionPlan = EcsUpdatePlan | CloudFrontInvalidatePlan;

/** Action types this adapter can execute against AWS/LocalStack. */
export const AWS_REMEDIATION_ACTIONS: ReadonlySet<string> = new Set([
  'rollback-origin',
  'restart-service',
  'scale-service',
  'invalidate-cache',
]);

export function supportsAwsAction(actionType: string): boolean {
  return AWS_REMEDIATION_ACTIONS.has(actionType);
}

/**
 * Map an action + params to a concrete AWS call plan, or `null` if unsupported.
 * Defaults are the demo resources the LocalStack seed script creates.
 */
export function planAwsAction(actionType: string, params: Record<string, unknown> = {}): AwsActionPlan | null {
  const cluster = String(params.cluster ?? 'landfall-demo');
  const ecsService = String(params.service ?? 'origin');
  switch (actionType) {
    case 'rollback-origin':
    case 'restart-service':
      return { service: 'ecs', op: 'update-service', cluster, ecsService, forceNewDeployment: true };
    case 'scale-service':
      return { service: 'ecs', op: 'update-service', cluster, ecsService, desiredCount: Number(params.desiredCount ?? 2) };
    case 'invalidate-cache': {
      const paths = Array.isArray(params.paths) ? (params.paths as string[]) : ['/*'];
      return { service: 'cloudfront', op: 'invalidate', distributionId: String(params.distributionId ?? 'E123'), paths };
    }
    default:
      return null;
  }
}
