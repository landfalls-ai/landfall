// heartbeat-sweep.job.ts — specs/067-heartbeat-sweep (epic #199, story #226).
//
// A `ScheduledJob` (research.md R4) — no bespoke `@Cron`, no manual locking. Every fire is wrapped
// by `ScheduledJobRegistry` in a real `DistributedLock` and gated on `BACKGROUND_ROLES` including
// `sweeps` (today, `background-worker`) before `run()` is ever called.
//
// Per 5-minute cycle: (1) `landfall_list_heartbeat_tenant_ids()` — cross-tenant, SECURITY
// DEFINER, tolerant of a `db push` schema where the function doesn't exist yet (research.md R5);
// (2) per tenant, re-enter RLS via `withTenant`, read `org.slug` (research.md S2, mirroring
// `VendorStatusPollJob.processTenant()`'s own extra read) plus every registered heartbeat; (3) per
// heartbeat, `isHeartbeatSilent` — if silent, call `TriggersService.ingestHeartbeatSilence`; (4) on
// full success, stamp `lastSweepAt` into `KV_STORE` (FR-010: a throw partway through skips this).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PrismaService, withTenant } from '@landfall/persistence';
import { KV_STORE, type KeyValueStore } from '@landfall/kv';
import { isHeartbeatSilent, buildHeartbeatSilenceTrigger, type HeartbeatLike } from '@landfall/heartbeat-sweep';
import { TriggersService } from '../triggers/triggers.service';
import type { TriggerOrg } from '../triggers/ingest-token.guard';

export const HEARTBEAT_SWEEP_CRON = '*/5 * * * *';
export const HEARTBEAT_SWEEP_INTERVAL_MS = 5 * 60_000;
export const HEARTBEAT_SWEEP_STAMP_KEY = 'heartbeat-sweep:lastSweepAt';

@ScheduledJobProvider()
@Injectable()
export class HeartbeatSweepJob implements ScheduledJob {
  readonly name = 'heartbeat-sweep';
  readonly cron = HEARTBEAT_SWEEP_CRON;
  readonly ownedBy = 'sweeps' as const;

  private readonly logger = new Logger(HeartbeatSweepJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly triggers: TriggersService,
    @Inject(KV_STORE) private readonly kv: KeyValueStore,
  ) {}

  async run(): Promise<void> {
    let tenantIds: Array<{ tenant_id: string }> = [];
    try {
      tenantIds = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_heartbeat_tenant_ids()`;
    } catch (error) {
      // research.md R5: tolerant of a `prisma db push` schema (integration-test harness) where
      // the SECURITY DEFINER function doesn't exist yet — mirrors VendorStatusPollJob exactly.
      this.logger.debug(`heartbeat sweep: tenant discovery unavailable (${error instanceof Error ? error.message : String(error)})`);
      return;
    }

    for (const { tenant_id: tenantId } of tenantIds) {
      try {
        await this.processTenant(tenantId);
      } catch (error) {
        // A single tenant's failure does not abort the pass for every other tenant — but it DOES
        // mean this pass does not count as a full success (FR-010): re-throw so run() as a whole
        // fails and the caller (ScheduledJobRegistry) records it, and the KV stamp below is
        // skipped.
        this.logger.warn(`heartbeat sweep: tenant ${tenantId} failed: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
    }

    // FR-010: only a fully-completed pass updates the stamp `GET /o/:slug/heartbeat-sweep/
    // coverage` reads (research.md R6) — a thrown error above skips this line entirely.
    await this.writeStamp();
  }

  /** Public for tests (mirrors `VendorStatusPollJob.processTenant`'s own rationale). */
  async processTenant(tenantId: string): Promise<void> {
    const now = new Date();
    const { org, heartbeats } = await withTenant(this.prisma, tenantId, async (tx) => ({
      // research.md S2: an explicit extra read for `org.slug` — the SECURITY DEFINER tenant
      // discovery function returns only `tenant_id`, mirroring `VendorStatusPollJob.
      // processTenant()`'s own identical extra read.
      org: await tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }),
      heartbeats: await tx.heartbeat.findMany({ where: { tenantId } }),
    }));
    if (!org) return; // Should not happen — tenantId came from this tenant's own heartbeats rows.

    const triggerOrg: TriggerOrg = { id: tenantId, slug: org.slug };

    for (const row of heartbeats) {
      const heartbeat: HeartbeatLike = {
        id: row.id,
        name: row.name,
        expectedIntervalSeconds: row.expectedIntervalSeconds,
        graceSeconds: row.graceSeconds,
        lastSeenAt: row.lastSeenAt,
        createdAt: row.createdAt,
      };
      const silent = isHeartbeatSilent(heartbeat.lastSeenAt, heartbeat.createdAt, heartbeat.expectedIntervalSeconds, heartbeat.graceSeconds, now);
      if (!silent) continue; // research.md R3: nothing for the sweep to do for a healthy heartbeat.

      const normalized = buildHeartbeatSilenceTrigger(heartbeat, now);
      await this.triggers.ingestHeartbeatSilence(normalized, triggerOrg, false);
    }
  }

  private async writeStamp(): Promise<void> {
    try {
      await this.kv.set(HEARTBEAT_SWEEP_STAMP_KEY, new Date().toISOString(), 3 * HEARTBEAT_SWEEP_INTERVAL_MS);
    } catch (error) {
      this.logger.warn(`heartbeat sweep: stamp not written: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
