// voice-retention.service.ts — the hourly, idempotent retention sweep +
// per-organization retention administration (feature 051, GitHub issue #124).
// `expireOne` is the ONE code path both the scheduled sweep and the admin
// immediate-expire route use (FR-025), in the normative order (FR-018):
// bytes deleted FIRST, then the ledger row marked deleted (conditional on not
// already deleted, FR-019), then `voice.recording_expired` appended as a
// SYSTEM actor. A crash between steps never claims audio is gone while it
// still exists.
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { DISTRIBUTED_LOCK, type DistributedLock, type LockHandle } from '@landfall/kv';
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

/** A row exactly as read for the sweep — the fields `expireOne` needs. */
interface ExpirableRow {
  id: string;
  incidentId: string;
  chunkCount: number;
  totalBytes: bigint | number;
  contentType: string | null;
  expiresAt: Date;
  outputKey: string | null;
}

/** `GET`-shaped retention view (contracts/voice-retention-admin-api.md). */
export interface RetentionView {
  retentionDays: number;
  source: 'default' | 'organization';
  limits: { minDays: number; maxDays: number; defaultDays: number };
}

@ScheduledJobProvider()
@Injectable()
export class VoiceRetentionService implements ScheduledJob {
  // pluggable-core US2 (research R11): this service IS its scheduled job. The
  // registry discovers it, gates it on BACKGROUND_ROLES ownership, and runs it
  // under a distributed lock; the cron expression is unchanged from the @Cron
  // decorator it replaces.
  readonly name = 'voice-retention-sweep';
  readonly cron = CronExpression.EVERY_HOUR;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.sweepTick();
  }

  private readonly logger = new Logger(VoiceRetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly objectStore: ObjectStore,
    private readonly config: AppConfigService,
    // Pluggable-core T045: the sweep lock is a plain `SET NX PX` + owner-
    // checked release, which is exactly the `DistributedLock` port (its Redis
    // implementation carries the same compare-and-delete release script this
    // file used to hold). One documented difference: on a Redis outage the
    // port's `tryAcquire` resolves `null` (skip this tick) where the private
    // client used to "sweep anyway"; the sweep is idempotent and hourly, so
    // an outage defers retention by one tick rather than duplicating work
    // across replicas — the direction research R11's registry adopts for
    // every scheduled job.
    @Inject(DISTRIBUTED_LOCK) private readonly lock: DistributedLock,
  ) {}

  /** The hourly tick. A no-op entirely when audio capture is disabled (FR-002). */
  async sweepTick(): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    // Ownership (BACKGROUND_ROLES) and the cross-process lock are enforced by
    // ScheduledJobRegistry (pluggable-core US2); this method itself is unguarded
    // so an operator can fire it through the registry or a test can call it.
    if (!this.config.voiceAudio.enabled) return;
    const handle = await this.acquireLock();
    if (!handle) {
      this.logger.debug('another instance holds the voice-retention sweep lock (or the lock backend is unavailable) — skipping');
      return;
    }
    try {
      await this.sweep();
    } finally {
      await this.releaseLock(handle);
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
    if (recording.outputKey) {
      // Egress recording — one mixed-down file at a known key, not a
      // per-chunk sequence. Mirrors the read side's own outputKey-first
      // branch (VoiceRecordingService.fetchChunk/fetchFullAudio).
      await this.objectStore.delete(recording.outputKey);
    } else {
      const ext = recording.contentType ? extForAudioType(recording.contentType) : null;
      if (ext) {
        for (let seq = 0; seq < recording.chunkCount; seq++) {
          const key = recordingObjectKey(tenantId, recording.incidentId, recording.id, seq, ext);
          await this.objectStore.delete(key);
        }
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

  /** Correctness never depends on this lock (the sweep is idempotent by construction); it only bounds duplicate work. */
  private acquireLock(): Promise<LockHandle | null> {
    return this.lock.tryAcquire(LOCK_KEY, LOCK_TTL_MS);
  }

  /** Owner-checked by the port: a handle whose TTL lapsed never deletes the next holder's lock. */
  private releaseLock(handle: LockHandle): Promise<void> {
    return this.lock.release(handle);
  }
}
