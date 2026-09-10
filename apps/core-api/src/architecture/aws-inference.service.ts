// aws-inference.service.ts — 20260825-architecture-auto-mapping (T018).
//
// BACKGROUND-WORKER-ONLY (called from MappingPassService.runOne, which is itself only ever
// invoked from background-worker's own gated code paths — mapping-pass-lifecycle.md's
// "Process boundary"). Enumerates every AWS (cloudwatch-source) connection/member account via
// TenantPluginRegistry.listFor (research R17), calls SignalsService.invoke for the four new
// inventory operations plus the existing describeTargetHealth (contracts/
// aws-inventory-read-operations.md), scores the one relationship this v1 pass infers (an ELBv2
// target group routing to an ECS service, by name — match-scoring.ts), and writes through
// ArchitectureMapWritePort.
//
// KNOWN, DOCUMENTED SCOPE LIMIT (recorded, not silently narrowed): FR-004's v1 external-
// dependency scope (a) names managed AWS services (RDS, ElastiCache, SQS/SNS, S3, DynamoDB) as
// in-scope, but contracts/aws-inventory-read-operations.md never added discovery operations
// for any of them (only ECS/ELB) — this implementation pass derives ECS services and the
// ECS<->ELB target-group relationship only. Extending to managed-data-service discovery is
// real follow-on work (new OperationDescriptors + a new contract), tracked the same way Lambda
// inventory is already tracked as a named, deferred gap in that same contract file.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { TenantContext } from '@landfall/signals';
import { SignalsService } from '../signals/signals.service';
import { TenantPluginRegistry } from '../signals/tenant-plugin-registry';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';
import { clearsWriteGate, nameMatchScore } from './match-scoring';
import {
  ARCHITECTURE_MAP_WRITE_PORT,
  type ArchitectureMapWritePort,
} from './architecture-map-write.port';
import {
  awsEcsServiceKey,
  awsTargetGroupKey,
  relationshipKey,
  recordAwsService,
  type AwsScope,
  type CrossProviderServiceIndex,
} from './subject-key';
import { MAPPING_PASS_LOCK_TTL_MS, DEFAULT_PROVIDER_BUDGET, SYSTEM_ACTOR_ID } from './mapping-pass.types';

export type AwsConnectionScope = AwsScope;

export interface SkippedEntry {
  reason: string;
  detail: string;
}

export interface ProviderConnectionBudget {
  callsUsed: number;
  budget: number;
}

export interface AwsInferenceResult {
  /** Keyed `aws:<connectionId>` or `aws:<connectionId>:<accountId>` — data-model.md §1's
   * revised, per-connection providerBudgets shape (research R17). */
  providerBudgets: Record<string, ProviderConnectionBudget>;
  skipped: SkippedEntry[];
  elementsWritten: number;
  relationshipsWritten: number;
  conflictsRaised: number;
  /** Every subjectKey this pass wrote (or attempted, conflict included) via this connection —
   * MappingPassService's markNotObserved computation needs the FULL set, not just the
   * cross-provider index (which only tracks AWS-derived SERVICE elements) — external
   * dependencies and relationships must also count as "still observed" this pass. */
  writtenSubjectKeys: string[];
}

function ecsArnName(arn: string): string {
  const idx = arn.lastIndexOf('/');
  return idx >= 0 ? arn.slice(idx + 1) : arn;
}

@Injectable()
export class AwsInferenceService {
  private readonly logger = new Logger(AwsInferenceService.name);

  constructor(
    private readonly registry: TenantPluginRegistry,
    private readonly signals: SignalsService,
    private readonly rateWindow: SharedRateWindow,
    private readonly prisma: PrismaService,
    @Inject(ARCHITECTURE_MAP_WRITE_PORT) private readonly writePort: ArchitectureMapWritePort,
  ) {}

  /**
   * Runs AWS-side inference for every connection/member account this org has configured.
   * `crossProviderIndex` is populated with every derived service so GithubInferenceService can
   * correlate a repo against it (data-model.md §2a, FR-006).
   */
  async run(
    tenantId: string,
    mappingPassId: string,
    crossProviderIndex: CrossProviderServiceIndex,
  ): Promise<AwsInferenceResult> {
    const result: AwsInferenceResult = {
      providerBudgets: {},
      skipped: [],
      elementsWritten: 0,
      relationshipsWritten: 0,
      conflictsRaised: 0,
      writtenSubjectKeys: [],
    };

    const connected = await this.registry.listFor(tenantId);
    const cloudwatchConnections = connected.filter((c) => c.source === 'cloudwatch');
    if (cloudwatchConnections.length === 0) {
      this.logger.debug(`no AWS (cloudwatch) connections configured for tenant ${tenantId} — nothing to map`);
      return result;
    }

    for (const conn of cloudwatchConnections) {
      if (!conn.connectionId) continue;
      const scope: AwsConnectionScope = { connectionId: conn.connectionId, ...(conn.accountId ? { accountId: conn.accountId } : {}) };
      await this.runOneConnection(tenantId, mappingPassId, scope, crossProviderIndex, result);
    }

    return result;
  }

  private budgetKey(scope: AwsConnectionScope): string {
    return scope.accountId ? `aws:${scope.connectionId}:${scope.accountId}` : `aws:${scope.connectionId}`;
  }

  private rateScope(tenantId: string, scope: AwsConnectionScope): string {
    return `architecture-mapping:${tenantId}:aws:${this.budgetKey(scope)}`;
  }

  private async tryConsumeBudget(tenantId: string, scope: AwsConnectionScope, budget: ProviderConnectionBudget): Promise<boolean> {
    const admitted = await this.rateWindow.tryAcquire(this.rateScope(tenantId, scope), budget.budget, MAPPING_PASS_LOCK_TTL_MS);
    if (admitted) budget.callsUsed += 1;
    return admitted;
  }

  private async recordObservation(
    tenantId: string,
    mappingPassId: string,
    operation: string,
    params: Record<string, unknown>,
    observedSummary: Record<string, unknown>,
    matchScore: number,
    mapSubjectRef: string | null,
  ): Promise<string> {
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.observation.create({
        data: {
          tenantId,
          mappingPassId,
          source: 'cloudwatch',
          operation,
          params: params as Prisma.InputJsonValue,
          observedSummary: observedSummary as Prisma.InputJsonValue,
          matchScore,
          mapSubjectRef,
          expiresAt,
        },
      }),
    );
    return row.id;
  }

  private async runOneConnection(
    tenantId: string,
    mappingPassId: string,
    scope: AwsConnectionScope,
    crossProviderIndex: CrossProviderServiceIndex,
    result: AwsInferenceResult,
  ): Promise<void> {
    const budgetKey = this.budgetKey(scope);
    const budget: ProviderConnectionBudget = { callsUsed: 0, budget: DEFAULT_PROVIDER_BUDGET };
    result.providerBudgets[budgetKey] = budget;

    const realCtx: TenantContext = {
      tenantId,
      actorId: SYSTEM_ACTOR_ID,
      connectionId: scope.connectionId,
      ...(scope.accountId ? { accountId: scope.accountId } : {}),
    };

    // ---- 1. Enumerate ECS clusters -> services (contracts/aws-inventory-read-operations.md) --
    if (!(await this.tryConsumeBudget(tenantId, scope, budget))) {
      result.skipped.push({ reason: 'budget-exhausted', detail: `AWS ${budgetKey}: budget exhausted before listEcsClusters` });
      return;
    }
    const clustersResult = await this.signals.invoke('cloudwatch', 'listEcsClusters', {}, realCtx);
    if (clustersResult.partial) {
      result.skipped.push({ reason: 'provider-read-failed', detail: `AWS ${budgetKey} listEcsClusters: ${clustersResult.error ?? 'unknown error'}` });
      return;
    }
    const clusterArns = Array.isArray((clustersResult.raw as { clusterArns?: unknown[] })?.clusterArns)
      ? ((clustersResult.raw as { clusterArns: string[] }).clusterArns)
      : [];

    /** ECS service name -> its subjectKey, for the target-group relationship pass below. */
    const serviceKeysByName = new Map<string, string>();

    for (const clusterArn of clusterArns) {
      const cluster = ecsArnName(clusterArn);
      if (!(await this.tryConsumeBudget(tenantId, scope, budget))) {
        result.skipped.push({ reason: 'budget-exhausted', detail: `AWS ${budgetKey}: budget exhausted before listEcsServices(${cluster})` });
        break;
      }
      const servicesResult = await this.signals.invoke('cloudwatch', 'listEcsServices', { cluster }, realCtx);
      if (servicesResult.partial) {
        result.skipped.push({ reason: 'provider-read-failed', detail: `AWS ${budgetKey} listEcsServices(${cluster}): ${servicesResult.error ?? 'unknown error'}` });
        continue;
      }
      const serviceArns = Array.isArray((servicesResult.raw as { serviceArns?: unknown[] })?.serviceArns)
        ? ((servicesResult.raw as { serviceArns: string[] }).serviceArns)
        : [];

      for (const serviceArn of serviceArns) {
        const serviceName = ecsArnName(serviceArn);
        const subjectKey = awsEcsServiceKey(scope, cluster, serviceName);
        // A directly-observed running resource is ground truth, not a fuzzy match — matchScore
        // 1 (always clears the write gate), distinct from the relationship inference below,
        // which genuinely does need a match score (research R9's own distinction).
        const observationId = await this.recordObservation(
          tenantId,
          mappingPassId,
          'listEcsServices',
          { cluster },
          { matched: serviceArn, detail: 'ECS service enumerated via ListServices' },
          1,
          subjectKey,
        );
        const { written, conflict } = await this.writePort.upsertDerived({
          tenantId,
          subjectKey,
          kind: 'element',
          attrs: { elementType: 'service', name: serviceName, cluster, connectionId: scope.connectionId, accountId: scope.accountId },
          confidenceState: 'unconfirmed',
          attestations: [{ observationId, mappingPassId }],
        });
        if (conflict) result.conflictsRaised += 1;
        else if (written) result.elementsWritten += 1;
        // Tracked regardless of whether the write port actually persisted it (it may not have
        // — e.g. no real ArchitectureMapWritePort implementation yet, NoopArchitectureMapWritePort)
        // — this set is about what THIS PASS OBSERVED, for markNotObserved, not write success.
        result.writtenSubjectKeys.push(subjectKey);
        serviceKeysByName.set(serviceName.toLowerCase(), subjectKey);
        recordAwsService(crossProviderIndex, serviceName, subjectKey);
      }
    }

    // ---- 2. Load balancers -> target groups -> (name-matched) service relationship ----------
    if (!(await this.tryConsumeBudget(tenantId, scope, budget))) {
      result.skipped.push({ reason: 'budget-exhausted', detail: `AWS ${budgetKey}: budget exhausted before listLoadBalancers` });
      return;
    }
    const lbResult = await this.signals.invoke('cloudwatch', 'listLoadBalancers', {}, realCtx);
    if (lbResult.partial) {
      result.skipped.push({ reason: 'provider-read-failed', detail: `AWS ${budgetKey} listLoadBalancers: ${lbResult.error ?? 'unknown error'}` });
      return;
    }
    const loadBalancers = Array.isArray((lbResult.raw as { LoadBalancers?: unknown[] })?.LoadBalancers)
      ? ((lbResult.raw as { LoadBalancers: Array<{ LoadBalancerArn?: string }> }).LoadBalancers)
      : [];

    for (const lb of loadBalancers) {
      if (!lb.LoadBalancerArn) continue;
      if (!(await this.tryConsumeBudget(tenantId, scope, budget))) {
        result.skipped.push({ reason: 'budget-exhausted', detail: `AWS ${budgetKey}: budget exhausted before listTargetGroups` });
        break;
      }
      const tgResult = await this.signals.invoke('cloudwatch', 'listTargetGroups', { loadBalancerArn: lb.LoadBalancerArn }, realCtx);
      if (tgResult.partial) {
        result.skipped.push({ reason: 'provider-read-failed', detail: `AWS ${budgetKey} listTargetGroups(${lb.LoadBalancerArn}): ${tgResult.error ?? 'unknown error'}` });
        continue;
      }
      const targetGroups = Array.isArray((tgResult.raw as { TargetGroups?: unknown[] })?.TargetGroups)
        ? ((tgResult.raw as { TargetGroups: Array<{ TargetGroupArn?: string; TargetGroupName?: string }> }).TargetGroups)
        : [];

      for (const tg of targetGroups) {
        if (!tg.TargetGroupArn || !tg.TargetGroupName) continue;
        let best: { serviceName: string; subjectKey: string; score: number } | undefined;
        for (const [serviceName, subjectKey] of serviceKeysByName) {
          const score = nameMatchScore(tg.TargetGroupName, serviceName);
          if (score > (best?.score ?? 0)) best = { serviceName, subjectKey, score };
        }
        const tgKey = awsTargetGroupKey(scope, tg.TargetGroupArn);
        const observationId = await this.recordObservation(
          tenantId,
          mappingPassId,
          'listTargetGroups',
          { loadBalancerArn: lb.LoadBalancerArn },
          { matched: tg.TargetGroupArn, detail: `target group ${tg.TargetGroupName}${best ? ` name-matched against service ${best.serviceName}` : ' (no service name match)'}` },
          best?.score ?? 0,
          best && clearsWriteGate(best.score) ? relationshipKey(tgKey, best.subjectKey) : null,
        );
        if (best && clearsWriteGate(best.score)) {
          const { written, conflict } = await this.writePort.upsertDerived({
            tenantId,
            subjectKey: relationshipKey(tgKey, best.subjectKey),
            kind: 'relationship',
            attrs: { relationshipType: 'routes-to', fromSubjectKey: tgKey, toSubjectKey: best.subjectKey, targetGroupName: tg.TargetGroupName },
            confidenceState: 'unconfirmed',
            attestations: [{ observationId, mappingPassId }],
          });
          if (conflict) result.conflictsRaised += 1;
          else if (written) result.relationshipsWritten += 1;
          result.writtenSubjectKeys.push(relationshipKey(tgKey, best.subjectKey));
        }
      }
    }
  }
}
