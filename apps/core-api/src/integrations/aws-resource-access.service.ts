// aws-resource-access.service.ts — 604-aws-iam-onboarding (Story 5 / issue #609,
// research.md R7, contracts/aws-resource-access-diagnostic.md).
//
// An on-demand, additive diagnostic: does an already-authenticated role-mode
// AWS connection's policy actually reach CloudWatch metrics and CloudWatch
// logs? Never runs automatically (FR-025) and never changes whether a
// connection is considered authenticated/usable.
//
// Deliberately does NOT construct its own AWS SDK client (senior design review
// S7 — the plan's first draft did, which silently drops the LocalStack
// `endpoint` override). It:
//   1. Calls `AwsIntegrationAdapter.verify()` directly — the exact
//      authenticate-only call `verify()`/`healthCheck()` already make, but
//      WITHOUT going through `IntegrationsService.healthCheck()`, whose
//      `recordHealth`/`notifyStaleIntegration` side effects this on-demand
//      check must never trigger (FR-025). A failure here is reported as 409
//      (via `ConflictException`) — the two capability probes never run, so the
//      response never misrepresents an authentication failure as "both
//      capabilities blocked" (spec Edge Cases).
//   2. Only once that succeeds, issues its two probes through the EXISTING
//      `TenantPluginRegistry.invoke('cloudwatch', ...)` entry point — never a
//      hand-rolled `CloudWatchClient`/`CloudWatchLogsClient` — so the
//      LocalStack endpoint override, member-account credential chaining, and
//      the 60s credential cache all apply for free, exactly as every other
//      production read through this path already gets them.
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AwsIntegrationAdapter, type ConfigStore } from '@landfall/integrations';
import type { RawResult, TenantContext } from '@landfall/signals';
import { CONFIG_STORE } from './config-store.token';
import { TenantPluginRegistry } from '../signals/tenant-plugin-registry';

export interface ResourceAccessCapabilityResult {
  reachable: boolean;
  /** AWS's own denial message, verbatim — present only when `reachable` is false. */
  error?: string;
}

export interface ResourceAccessCheckResult {
  checkedAt: string;
  metrics: ResourceAccessCapabilityResult;
  logs: ResourceAccessCapabilityResult;
}

/** A `RawResult`'s graceful-degradation envelope → this diagnostic's per-
 * capability shape. Because the caller already confirmed authentication
 * succeeds (step 1 above) before ever reaching this, a `partial:true` result
 * here is unambiguously a permissions-scoped denial for that one capability —
 * never an authentication failure (research.md R7). */
function toCapabilityResult(result: Pick<RawResult, 'partial' | 'error'>): ResourceAccessCapabilityResult {
  return result.partial ? { reachable: false, ...(result.error ? { error: result.error } : {}) } : { reachable: true };
}

@Injectable()
export class AwsResourceAccessService {
  constructor(
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    private readonly awsAdapter: AwsIntegrationAdapter,
    private readonly registry: TenantPluginRegistry,
  ) {}

  async check(tenantId: string, connectionId: string): Promise<ResourceAccessCheckResult> {
    const entry = await this.store.get(tenantId, 'aws', connectionId);
    if (!entry?.configured) {
      throw new NotFoundException(`no configured "aws" connection "${connectionId}" for this organization`);
    }

    const effective = { ...entry.nonSecrets, ...entry.secrets };
    const verified = await this.awsAdapter.verify(effective, { tenantId });
    if (!verified.ok) {
      throw new ConflictException(
        `connection "${connectionId}" does not currently authenticate — the resource-access diagnostic did not run: ${verified.detail ?? 'verification failed'}`,
      );
    }

    const ctx: TenantContext = { tenantId, actorId: 'system:aws-resource-access-diagnostic', connectionId };
    const [metrics, logs] = await Promise.all([
      this.registry.invoke('cloudwatch', 'listMetrics', {}, ctx),
      this.registry.invoke('cloudwatch', 'describeLogGroups', { limit: 1 }, ctx),
    ]);

    return {
      checkedAt: new Date().toISOString(),
      metrics: toCapabilityResult(metrics),
      logs: toCapabilityResult(logs),
    };
  }
}
