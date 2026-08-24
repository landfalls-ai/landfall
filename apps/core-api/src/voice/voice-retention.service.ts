// voice-retention.service.ts — the hourly, idempotent retention sweep +
// per-organization retention administration (feature 051, GitHub issue #124).
// `expireOne` is the ONE code path both the scheduled sweep and the admin
// immediate-expire route use (FR-025), in the normative order (FR-018):
// bytes deleted FIRST, then the ledger row marked deleted (conditional on not
// already deleted, FR-019), then `voice.recording_expired` appended as a
// SYSTEM actor. A crash between steps never claims audio is gone while it
// still exists.
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Redis } from 'ioredis';
import { orgByTenantId, Prisma, PrismaService, withTenant } from '@landfall/persistence';
import { AppConfigService } from '@landfall/config';
import { extForAudioType, recordingExpiredPayload, recordingObjectKey, VOICE_EVENT_TYPES } from '@landfall/voice';
import { IncidentsService } from '../incidents/incidents.service';
import { ObjectStore } from '../object-store/object-store.port';

const SYSTEM_ACTOR = 'system:voice-retention';
const LOCK_KEY = 'voice:retention:sweep-lock';
const LOCK_TTL_MS = 50 * 60 * 1000; // shorter than the hourly cadence (crash fallback only)

/** Postgres `undefined_function` — the SECURITY DEFINER routine has not been migrated in (db push / test env). */
const UNDEFINED_FUNCTION = '42883';
function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}

const RELEASE_IF_OWNER_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

/** A row exactly as read for the sweep — the fields `expireOne` needs. */
interface ExpirableRow {
  id: string;
  incidentId: string;
  chunkCount: number;
  totalBytes: bigint | number;
  contentType: string | null;
  expiresAt: Date;
}

/** `GET`-shaped retention view (contracts/voice-retention-admin-api.md). */
export interface RetentionView {
  retentionDays: number;
  source: 'default' | 'organization';
  limits: { minDays: number; maxDays: number; defaultDays: number };
}

@Injectable()
export class VoiceRetentionService {
  private readonly logger = new Logger(VoiceRetentionService.name);
  private redisClient?: Redis;

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly objectStore: ObjectStore,
    private readonly config: AppConfigService,
  ) {}

  private get redis(): Redis {
    if (!this.redisClient) {
      this.redisClient = new Redis(this.config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.redisClient.on('error', (e) => this.logger.warn(`voice-retention redis error: ${e.message}`));
    }
    return this.redisClient;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.redisClient) return;
    try {
      await this.redisClient.quit();
    } catch {
      /* shutting down anyway */
    }
  }

  /** The hourly tick. A no-op entirely when audio capture is disabled (FR-002). */
  @Cron(CronExpression.EVERY_HOUR)
  async sweepTick(): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    if (!this.config.runsBackgroundRole('sweeps')) return;
    if (!this.config.voiceAudio.enabled) return;
    const token = await this.acquireLock();
    if (!token) {
      this.logger.debug('another instance holds the voice-retention sweep lock — skipping');
      return;
    }
    try {
      await this.sweep();
    } finally {
      await this.releaseLock(token);
    }
  }

  /**
   * Runs one full sweep pass now — called by the cron tick and by the
   * dev-only manual trigger. Enumerates tenants via the SECURITY DEFINER
   * routine (FR-020), re-enters RLS per tenant via `withTenant`, and calls
   * `expireOne` for every past-expiry row. A failure on one recording is
   * logged and does not abort the pass.
   */
  async sweep(now: Date = new Date()): Promise<{ tenantsSwept: number; recordingsExpired: number }> {
    const tenantIds = await this.listExpiringTenantIds(now);
    let recordingsExpired = 0;
    for (const tenantId of tenantIds) {
      const rows = await withTenant(this.prisma, tenantId, (tx) =>
        tx.voiceRecording.findMany({ where: { tenantId, deletedAt: null, expiresAt: { lte: now } } }),
      );
      for (const row of rows) {
        try {
          const expired = await this.expireOne(tenantId, row, 'retention');
          if (expired) recordingsExpired += 1;
        } catch (e) {
          this.logger.warn(`voice-retention expireOne failed for ${row.id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    return { tenantsSwept: tenantIds.length, recordingsExpired };
  }

  /**
   * Expires ONE recording in the normative order (FR-018): delete every
   * chunk key FIRST, then mark the ledger row `deleted` (conditional on
   * `deletedAt IS NULL` — this is what makes a concurrent second pass append
   * no second event, FR-019), then append `voice.recording_expired`. Returns
   * `false` (no-op) when the row was already deleted by a prior pass.
   */
  async expireOne(tenantId: string, recording: ExpirableRow, reason: 'retention' | 'admin-expire'): Promise<boolean> {
    const ext = recording.contentType ? extForAudioType(recording.contentType) : null;
    if (ext) {
      for (let seq = 0; seq < recording.chunkCount; seq++) {
        const key = recordingObjectKey(tenantId, recording.incidentId, recording.id, seq, ext);
        await this.objectStore.delete(key);
      }
    }

    const deletedAt = new Date();
    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.voiceRecording.updateMany({
        where: { id: recording.id, tenantId, deletedAt: null },
        data: { state: 'deleted', deletedAt },
      }),
    );
    if (updated.count === 0) return false; // already deleted by a concurrent pass — converge, no second event

    const slug = await this.slugForTenant(tenantId);
    if (!slug) return true; // organization vanished mid-sweep; the bytes are still gone, which is what matters
    const payload = recordingExpiredPayload({
      recordingId: recording.id,
      chunkCount: recording.chunkCount,
      totalBytes: Number(recording.totalBytes),
      expiresAt: recording.expiresAt.toISOString(),
      deletedAt: deletedAt.toISOString(),
      reason,
    });
    await this.append(slug, recording.incidentId, payload);
    return true;
  }

  // ---- retention administration (US3) ------------------------------------

  /** `GET /o/:slug/voice/retention`. */
  async getRetention(slug: string): Promise<RetentionView> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const org = await orgByTenantId(this.prisma, tenantId, { voiceRetentionDays: true });
    const limits = this.config.voiceAudio;
    const retentionDays = org?.voiceRetentionDays ?? limits.retentionDaysDefault;
    return {
      retentionDays,
      source: org?.voiceRetentionDays != null ? 'organization' : 'default',
      limits: { minDays: 1, maxDays: limits.retentionDaysMax, defaultDays: limits.retentionDaysDefault },
    };
  }

  /**
   * `PATCH /o/:slug/voice/retention`. Applies the descend-only rule (FR-024)
   * to existing not-yet-deleted recordings: `expires_at = LEAST(expires_at,
   * started_at + retentionDays)`. The timeline's stamped `expiresAt` on
   * `voice.recording_started` is NEVER rewritten (it records what was
   * consented to; the ledger records what will actually happen).
   */
  async setRetention(slug: string, retentionDaysInput: unknown): Promise<RetentionView & { recordingsShortened: number }> {
    const limits = this.config.voiceAudio;
    const clearing = retentionDaysInput === null;
    const retentionDays = Number(retentionDaysInput);
    if (!clearing && (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > limits.retentionDaysMax)) {
      throw new BadRequestException({ error: 'invalid_retention' });
    }

    const tenantId = await this.incidents.resolveTenantId(slug);
    const recordingsShortened = await withTenant(this.prisma, tenantId, async (tx) => {
      await tx.organization.update({ where: { id: tenantId }, data: { voiceRetentionDays: clearing ? null : retentionDays } });
      if (clearing) return 0; // lengthening (or restoring the default) never moves anything (FR-024)
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE voice_recordings
           SET expires_at = LEAST(expires_at, started_at + make_interval(days => ${retentionDays}::int)),
               updated_at = now()
         WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL
           AND started_at + make_interval(days => ${retentionDays}::int) < expires_at
         RETURNING id
      `;
      return rows.length;
    });

    const view = await this.getRetention(slug);
    return { ...view, recordingsShortened };
  }

  /** `POST .../voice/recordings/:recordingId/expire`. Same code path the sweep uses (FR-025). */
  async expireNow(slug: string, incidentId: string, recordingId: string): Promise<{ recordingId: string; state: 'deleted'; chunksDeleted: number; deletedAt: string }> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.voiceRecording.findUnique({ where: { id: recordingId } }));
    if (!row || row.tenantId !== tenantId || row.incidentId !== incidentId) {
      throw new NotFoundException({ error: 'not_found' });
    }
    if (row.state === 'deleted') {
      return { recordingId, state: 'deleted', chunksDeleted: 0, deletedAt: (row.deletedAt ?? new Date()).toISOString() };
    }
    await this.expireOne(tenantId, row, 'admin-expire');
    const after = await withTenant(this.prisma, tenantId, (tx) => tx.voiceRecording.findUnique({ where: { id: recordingId } }));
    return {
      recordingId,
      state: 'deleted',
      chunksDeleted: row.chunkCount,
      deletedAt: (after?.deletedAt ?? new Date()).toISOString(),
    };
  }

  // ---- internals ----------------------------------------------------------

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303 class: bare by-id read matches zero rows under FORCE RLS.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }

  private async append(slug: string, incidentId: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: VOICE_EVENT_TYPES.RECORDING_EXPIRED, expectedSeq, payload }, SYSTEM_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new Error('could not append voice.recording_expired after retries');
  }

  /**
   * Cross-tenant tenant-id discovery for the sweep (FR-020, research §5): a
   * bare cross-tenant read under the least-privilege `landfall_app` role
   * returns ZERO rows under FORCE RLS, not all rows, so the SECURITY DEFINER
   * routine from migration 0027 is required in production. `db push`
   * (local/CI) never applies raw-SQL migrations, so the routine is genuinely
   * absent there — mirrors `resolveTenantIdBySlug`'s exact fallback.
   */
  private async listExpiringTenantIds(cutoff: Date): Promise<string[]> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_expiring_voice_recording_tenant_ids(${cutoff})
      `;
      return rows.map((r) => r.tenant_id);
    } catch (error) {
      if (!isUndefinedFunction(error)) throw error;
      const rows = await this.prisma.voiceRecording.findMany({
        where: { deletedAt: null, expiresAt: { lte: cutoff } },
        select: { tenantId: true },
        distinct: ['tenantId'],
      });
      return rows.map((r) => r.tenantId);
    }
  }

  private async acquireLock(): Promise<string | null> {
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    try {
      const res = await this.redis.set(LOCK_KEY, token, 'PX', LOCK_TTL_MS, 'NX');
      return res === 'OK' ? token : null;
    } catch (e) {
      // Best-effort: correctness never depends on this lock (the sweep is
      // idempotent by construction) — degrade to "run anyway" on a Redis outage.
      this.logger.warn(`voice-retention lock unavailable, sweeping anyway: ${e instanceof Error ? e.message : String(e)}`);
      return token;
    }
  }

  private async releaseLock(token: string): Promise<void> {
    try {
      await this.redis.eval(RELEASE_IF_OWNER_SCRIPT, 1, LOCK_KEY, token);
    } catch (e) {
      this.logger.warn(`failed to release voice-retention lock (will expire via TTL): ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
