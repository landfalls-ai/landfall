// aws-remediation-adapter.ts — a REAL remediation WriteAdapter that executes AWS
// SDK calls against the configured endpoint (feature 007 + LocalStack). In dev/CI
// the endpoint is LocalStack (http://localhost:4566) with demo creds, so this
// performs actual AWS API calls with NO real production credentials and NO real
// production effect. Real AWS is reached only if an operator points the endpoint
// at production with real creds (a human step). Still fully behind the approval
// gate — this adapter is only ever invoked after canExecute() passes.
//
// The action→call DECISION is the pure `planAwsAction` (jest-tested in
// @landfall/remediation); this class is the thin SDK dispatch.
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { ECSClient, UpdateServiceCommand } from '@aws-sdk/client-ecs';
import {
  planAwsAction,
  supportsAwsAction,
  type AdapterContext,
  type AdapterResult,
  type RemediationAction,
  type WriteAdapter,
} from '@landfall/remediation';

export interface AwsAdapterConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Minimal command-send shape so tests can inject fakes without the real SDK. */
export interface AwsSender {
  send(command: unknown): Promise<unknown>;
}

function isLocalEndpoint(endpoint: string): boolean {
  return /localhost|127\.0\.0\.1|localstack|:4566/.test(endpoint ?? '');
}

export class AwsRemediationAdapter implements WriteAdapter {
  readonly id = 'aws';
  private readonly ecs: AwsSender;
  private readonly cloudfront: AwsSender;
  private readonly local: boolean;

  constructor(cfg: AwsAdapterConfig, injected?: { ecs?: AwsSender; cloudfront?: AwsSender }) {
    const clientConfig = {
      endpoint: cfg.endpoint,
      region: cfg.region || 'us-east-1',
      credentials: { accessKeyId: cfg.accessKeyId || 'test', secretAccessKey: cfg.secretAccessKey || 'test' },
    };
    this.ecs = injected?.ecs ?? (new ECSClient(clientConfig) as unknown as AwsSender);
    this.cloudfront = injected?.cloudfront ?? (new CloudFrontClient(clientConfig) as unknown as AwsSender);
    this.local = isLocalEndpoint(cfg.endpoint);
  }

  supports(actionType: string): boolean {
    return supportsAwsAction(actionType);
  }

  async execute(action: RemediationAction, ctx: AdapterContext): Promise<AdapterResult> {
    const plan = planAwsAction(action.actionType, action.params ?? {});
    if (!plan) return { ok: false, simulated: false, error: `unsupported AWS action ${action.actionType}` };
    const where = this.local ? 'LocalStack (not production)' : 'AWS';
    try {
      let output: string;
      if (plan.service === 'ecs') {
        await this.ecs.send(new UpdateServiceCommand({
          cluster: plan.cluster,
          service: plan.ecsService,
          ...(plan.forceNewDeployment ? { forceNewDeployment: true } : {}),
          ...(plan.desiredCount != null ? { desiredCount: plan.desiredCount } : {}),
        }));
        output = `ECS UpdateService on ${plan.cluster}/${plan.ecsService}` +
          (plan.forceNewDeployment ? ' (force new deployment)' : '') +
          (plan.desiredCount != null ? ` (desiredCount=${plan.desiredCount})` : '');
      } else {
        await this.cloudfront.send(new CreateInvalidationCommand({
          DistributionId: plan.distributionId,
          InvalidationBatch: {
            CallerReference: `${ctx.incidentId}-${new Date().toISOString()}`,
            Paths: { Quantity: plan.paths.length, Items: plan.paths },
          },
        }));
        output = `CloudFront CreateInvalidation ${plan.distributionId} ${plan.paths.join(',')}`;
      }
      return { ok: true, simulated: false, output: `${output} — via ${where}` };
    } catch (e) {
      return { ok: false, simulated: false, error: `${where}: ${(e as Error).message}` };
    }
  }
}
