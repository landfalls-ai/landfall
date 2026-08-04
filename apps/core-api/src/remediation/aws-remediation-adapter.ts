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
  endpointGuard,
  isLocalEndpoint,
  planAwsAction,
  supportsAwsAction,
  type AdapterContext,
  type AdapterResult,
  type RemediationAction,
  type WriteAdapter,
} from '@landfall/remediation';

export interface AwsAdapterConfig {
  /**
   * Unset ⇒ real AWS (no endpoint override). Note this makes `local` FALSE, so
   * feature 017's production-write guard engages — the fail-closed direction.
   */
  endpoint?: string;
  region: string;
  /** Unset ⇒ the SDK's default credential chain (e.g. the instance IAM role). */
  accessKeyId?: string;
  secretAccessKey?: string;
  /** Feature 017: allow writes to a non-local (production) endpoint. Default false. */
  allowProd?: boolean;
}

/** Minimal command-send shape so tests can inject fakes without the real SDK. */
export interface AwsSender {
  send(command: unknown): Promise<unknown>;
}

export class AwsRemediationAdapter implements WriteAdapter {
  readonly id = 'aws';
  private readonly ecs: AwsSender;
  private readonly cloudfront: AwsSender;
  private readonly endpoint: string;
  private readonly allowProd: boolean;
  private readonly local: boolean;

  constructor(cfg: AwsAdapterConfig, injected?: { ecs?: AwsSender; cloudfront?: AwsSender; allowProd?: boolean }) {
    // Endpoint + credentials are OMITTED when unset rather than defaulted to
    // LocalStack's `test`/`test`: passing dummy credentials would override the
    // instance's IAM role on a deployed environment.
    const clientConfig = {
      region: cfg.region || 'us-east-1',
      ...(cfg.endpoint ? { endpoint: cfg.endpoint } : {}),
      ...(cfg.accessKeyId && cfg.secretAccessKey
        ? { credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } }
        : {}),
    };
    this.ecs = injected?.ecs ?? (new ECSClient(clientConfig) as unknown as AwsSender);
    this.cloudfront = injected?.cloudfront ?? (new CloudFrontClient(clientConfig) as unknown as AwsSender);
    this.endpoint = cfg.endpoint ?? '';
    this.allowProd = cfg.allowProd ?? injected?.allowProd ?? false;
    // No endpoint means real AWS, which is NOT local — so the production-write
    // guard engages unless `allowProd` was explicitly set.
    this.local = isLocalEndpoint(this.endpoint);
  }

  supports(actionType: string): boolean {
    return supportsAwsAction(actionType);
  }

  async execute(action: RemediationAction, ctx: AdapterContext): Promise<AdapterResult> {
    // Feature 017: fail CLOSED against a non-local (production) endpoint unless
    // REMEDIATION_ALLOW_PROD was explicitly set — BEFORE any SDK call.
    const guard = endpointGuard(this.endpoint, this.allowProd);
    if (!guard.ok) return { ok: false, simulated: false, error: guard.reason };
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
