// mapping-pass.service.ts — 20260825-architecture-auto-mapping (T020).
//
// BACKGROUND-WORKER-ONLY: the single entry point (`runOne`) every trigger (the daily
// scheduled sweep, the connection-changed reactor, the on-demand durable consumer) eventually
// calls — always from code already gated to run only inside background-worker
// (contracts/mapping-pass-lifecycle.md's "Process boundary"). Owns the per-organization
// DistributedLock (research R13, replacing an earlier, wrong pg_advisory_xact_lock design),
// the prior-subject-set computation for markNotObserved (data-model.md §3a, S5), the terminal
// status transition, and the exactly-two-per-pass AuditService calls (research R10's
// correction, S3).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DISTRIBUTED_LOCK, type DistributedLock } from '@landfall/kv';
import { AuditService } from '@landfall/observability';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import { AwsInferenceService } from './aws-inference.service';
import { GithubInferenceService } from './github-inference.service';
import {
  ARCHITECTURE_MAP_WRITE_PORT,
  type ArchitectureMapWritePort,
} from './architecture-map-write.port';
import { newCrossProviderServiceIndex } from './subject-key';
import {
  MAPPING_PASS_LOCK_TTL_MS,
  SYSTEM_ACTOR_ID,
  type MappingPassStatus,
  type MappingPassTrigger,
} from './mapping-pass.types';

function lockKeyFor(tenantId: string): string {
  return `mapping-pass:${tenantId}`;
}

@Injectable()
export class MappingPassService {
  private readonly logger = new Logger(MappingPassService.name);

  constructor(
    @Inject(DISTRIBUTED_LOCK) private readonly lock: DistributedLock,
    private readonly prisma: PrismaService,
    private readonly aws: AwsInferenceService,
    private readonly github: GithubInferenceService,
    @Inject(ARCHITECTURE_MAP_WRITE_PORT) private readonly writePort: ArchitectureMapWritePort,
    private readonly audit: AuditService,
  ) {}

  /**
   * The whole pass for one organization. `mappingPassId` is given by the on-demand trigger
   * (whose row already exists — MappingPassTriggerService.enqueue created it); the scheduled
   * and connection-changed triggers pass none and this method creates the row itself.
   *
   * Returns the id of the pass that ran (or is already running for this org — see the
   * "already running" branch below, mapping-pass-lifecycle.md's own semantics).
   */
  async runOne(tenantId: string, trigger: MappingPassTrigger, mappingPassId?: string): Promise<string> {
    const handle = await this.lock.tryAcquire(lockKeyFor(tenantId), MAPPING_PASS_LOCK_TTL_MS);
    if (!handle) {
      const existing = await withTenant(this.prisma, tenantId, (tx) =>
        tx.mappingPass.findFirst({ where: { tenantId, status: 'running' }, orderBy: { startedAt: 'desc' } }),
      );
      if (existing) return existing.id;
      // Lock held but no visibly-running row (a narrow race with the row not yet committed) —
      // the caller can safely retry on its own next trigger; never invent a fake id.
      throw new Error(`mapping pass already running for tenant ${tenantId}, but no running row was found yet`);
    }

    try {
      return await this.runLocked(tenantId, trigger, mappingPassId);
    } finally {
      await this.lock.release(handle);
    }
  }

  private async runLocked(tenantId: string, trigger: MappingPassTrigger, existingId: string | undefined): Promise<string> {
    const pass = existingId
      ? await withTenant(this.prisma, tenantId, (tx) => tx.mappingPass.findFirstOrThrow({ where: { id: existingId, tenantId } }))
      : await withTenant(this.prisma, tenantId, (tx) =>
          tx.mappingPass.create({ data: { tenantId, trigger, status: 'running', providerBudgets: {}, skipped: [] } }),
        );

    // Idempotency for a redelivered on-demand job (research R16, mirrors DiagnosisConsumerService's
    // jobSatisfied check): a pass already in a terminal state must not be re-run.
    if (pass.status !== 'running') return pass.id;

    await this.audit.record({
      tenantId,
      actorType: 'system',
      actorId: SYSTEM_ACTOR_ID,
      action: 'architecture.mapping-pass.started',
      targetType: 'organization',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: { mappingPassId: pass.id, trigger },
    });

    const priorSubjects = await this.priorSubjectSet(tenantId, pass.id);
    const crossProviderIndex = newCrossProviderServiceIndex();

    let awsResult: Awaited<ReturnType<AwsInferenceService['run']>> | undefined;
    let githubResult: Awaited<ReturnType<GithubInferenceService['run']>> | undefined;
    let anyReadSucceeded = false;

    try {
      awsResult = await this.aws.run(tenantId, pass.id, crossProviderIndex);
      anyReadSucceeded ||= Object.values(awsResult.providerBudgets).some((b) => b.callsUsed > 0);
    } catch (e) {
      this.logger.error(`AWS inference failed entirely for tenant ${tenantId}: ${(e as Error).message}`);
    }
    try {
      githubResult = await this.github.run(tenantId, pass.id, crossProviderIndex);
      anyReadSucceeded ||= Object.values(githubResult.providerBudgets).some((b) => b.callsUsed > 0);
    } catch (e) {
      this.logger.error(`GitHub inference failed entirely for tenant ${tenantId}: ${(e as Error).message}`);
    }

    // FR-016/S5: mark disappeared subjects, never delete. `reobserved` is the FULL set of
    // subjectKeys either inference service actually wrote (or attempted, conflicts included)
    // this pass — not merely the cross-provider correlation index (data-model.md §2a), which
    // only tracks AWS-derived SERVICE elements and would otherwise make every external
    // dependency and relationship look "disappeared" on every single pass. Restricted to
    // connections this pass successfully read at least once — a connection this pass never
    // reached at all (budget exhausted immediately, or the provider was entirely unreadable)
    // must not have its prior subjects marked not-observed, per the Edge Case's
    // read-failure-vs-disappearance split.
    const reobserved = new Set<string>([
      ...(awsResult?.writtenSubjectKeys ?? []),
      ...(githubResult?.writtenSubjectKeys ?? []),
    ]);
    if (anyReadSucceeded) {
      for (const subjectKey of priorSubjects) {
        if (reobserved.has(subjectKey)) continue;
        await this.writePort.markNotObserved({ tenantId, subjectKey, asOfPassId: pass.id });
      }
    }

    const providerBudgets = { ...(awsResult?.providerBudgets ?? {}), ...(githubResult?.providerBudgets ?? {}) };
    const skipped = [...(awsResult?.skipped ?? []), ...(githubResult?.skipped ?? [])];
    const summary = {
      elementsWritten: (awsResult?.elementsWritten ?? 0) + (githubResult?.elementsWritten ?? 0),
      relationshipsWritten: (awsResult?.relationshipsWritten ?? 0) + (githubResult?.relationshipsWritten ?? 0),
      conflictsRaised: (awsResult?.conflictsRaised ?? 0) + (githubResult?.conflictsRaised ?? 0),
    };
    const status: MappingPassStatus = !anyReadSucceeded ? 'failed' : skipped.length > 0 ? 'partial' : 'completed';

    await withTenant(this.prisma, tenantId, (tx) =>
      tx.mappingPass.update({
        where: { id: pass.id },
        data: {
          status,
          finishedAt: new Date(),
          providerBudgets: providerBudgets as unknown as Prisma.InputJsonValue,
          skipped: skipped as unknown as Prisma.InputJsonValue,
          summary: summary as unknown as Prisma.InputJsonValue,
        },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'system',
      actorId: SYSTEM_ACTOR_ID,
      action: 'architecture.mapping-pass.finished',
      targetType: 'organization',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: { mappingPassId: pass.id, trigger, status, providerBudgets, summary } as unknown as Prisma.InputJsonValue,
    });

    return pass.id;
  }

  /** data-model.md §3a (S5): the most recent prior completed/partial pass's distinct,
   * non-null `mapSubjectRef`s — computed from this feature's OWN Observation history, never
   * from the write port (kept write-only, R7). */
  private async priorSubjectSet(tenantId: string, currentPassId: string): Promise<Set<string>> {
    const priorPass = await withTenant(this.prisma, tenantId, (tx) =>
      tx.mappingPass.findFirst({
        where: { tenantId, status: { in: ['completed', 'partial'] }, id: { not: currentPassId } },
        orderBy: { startedAt: 'desc' },
      }),
    );
    if (!priorPass) return new Set();
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.observation.findMany({
        where: { tenantId, mappingPassId: priorPass.id, mapSubjectRef: { not: null } },
        distinct: ['mapSubjectRef'],
        select: { mapSubjectRef: true },
      }),
    );
    return new Set(rows.map((r) => r.mapSubjectRef).filter((s): s is string => !!s));
  }
}
