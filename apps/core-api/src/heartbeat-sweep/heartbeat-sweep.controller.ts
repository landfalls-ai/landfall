// heartbeat-sweep.controller.ts — specs/067-heartbeat-sweep (epic #199, story #226).
//
// research.md S1 (senior design review, route collision): mounted at its OWN top-level path
// segment, `o/:slug/heartbeat-sweep`, NOT nested under sibling story #224's `o/:slug/heartbeats`
// (which already owns a wildcard `:name` route that would otherwise swallow `coverage` depending
// on module import order) — mirrors `GET /o/:slug/self-monitoring/coverage`'s own sibling-segment
// precedent.
import { Controller, Get, HttpCode, Inject, Param, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService, Prisma, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { KV_STORE, type KeyValueStore } from '@landfall/kv';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { HEARTBEAT_SWEEP_INTERVAL_MS, HEARTBEAT_SWEEP_STAMP_KEY } from './heartbeat-sweep.job';

export interface HeartbeatSweepCoverageView {
  lastSweepAt: string | null;
  sweepStale: boolean;
  sweepIntervalMs: number;
  openSilenceIncidents: number;
}

@Controller('o/:slug/heartbeat-sweep')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class HeartbeatSweepController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(KV_STORE) private readonly kv: KeyValueStore,
  ) {}

  @Get('coverage')
  @HttpCode(200)
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  async coverage(@Param('slug') slug: string): Promise<HeartbeatSweepCoverageView> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    const lastSweepAtRaw = await this.readLastSweepAt();
    const lastSweepAt = lastSweepAtRaw ? lastSweepAtRaw.toISOString() : null;
    const sweepStale = lastSweepAtRaw === null || Date.now() - lastSweepAtRaw.getTime() > 2 * HEARTBEAT_SWEEP_INTERVAL_MS;

    // A missing/unresolvable org still answers honestly (FR-009's "default to stale/unknown") —
    // this endpoint is session+policy guarded, so it is not an existence oracle either way.
    const openSilenceIncidents = tenantId ? await this.countOpenSilenceIncidents(tenantId) : 0;

    return {
      lastSweepAt,
      sweepStale,
      sweepIntervalMs: HEARTBEAT_SWEEP_INTERVAL_MS,
      openSilenceIncidents,
    };
  }

  /** `lastSweepAt === null || now - lastSweepAt > 2 * sweepIntervalMs` — mirrors
   * `SelfMonReconcileService.isSweepStale()`'s exact formula (research.md R6). A GLOBAL key: the
   * sweep evaluates every tenant in one pass, unlike `SelfMonReconcileService`'s own per-org
   * stamp. */
  private async readLastSweepAt(): Promise<Date | null> {
    try {
      const raw = await this.kv.get(HEARTBEAT_SWEEP_STAMP_KEY);
      if (!raw) return null;
      const parsed = new Date(raw);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    } catch {
      return null; // FR-009: absent a confirmed recent run, default to stale — never healthy by omission.
    }
  }

  /** Tenant-scoped SQL read under the caller's own RLS session (no SECURITY DEFINER needed here,
   * unlike the sweep's own cross-tenant enumeration — research.md R6). Counts distinct heartbeat
   * silence episodes still open (an `incident.triggered` entry whose `externalRef.system` is
   * `'heartbeat'`, on an incident whose status is not resolved/archived). */
  private async countOpenSilenceIncidents(tenantId: string): Promise<number> {
    const endedStatuses = ['resolved', 'archived'];
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<Array<{ count: bigint }>>(
        Prisma.sql`
          SELECT COUNT(DISTINCT e.incident_id) AS count
          FROM timeline_events e
          JOIN incidents i ON i.id = e.incident_id
          WHERE e.tenant_id = ${tenantId}::uuid
            AND e.type = 'incident.triggered'
            AND e.payload->'externalRef'->>'system' = 'heartbeat'
            AND (i.status IS NULL OR lower(i.status) NOT IN (${Prisma.join(endedStatuses)}))
        `,
      ),
    );
    return Number(rows[0]?.count ?? 0);
  }
}
