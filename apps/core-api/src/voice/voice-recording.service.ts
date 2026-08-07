// voice-recording.service.ts — the audio recording ledger, capture and
// playback (feature 051, GitHub issue #124). The ledger row (`voice_recordings`,
// tenant-scoped + RLS) exists BEFORE any byte does; every upload advances it
// atomically FIRST and writes the object SECOND (FR-006), so the ledger can
// never under-count what is actually in the store. Playback proxies bytes
// through the API — never a presigned URL (FR-013) — and resolves the ledger
// row BEFORE ever touching the object store, so a cross-tenant/unknown id
// causes zero object-store reads (FR-015/SC-003).
import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  checkAudioChunkPolicy,
  computeExpiresAt,
  effectiveRetentionDays,
  extForAudioType,
  isExpired,
  recordingObjectKey,
  type AudioPolicyResult,
  type VoiceRecordingView,
} from '@landfall/voice';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import { ObjectStore } from '../object-store/object-store.port';
import { isRecordingActive } from './recording-consent';

/** The body a client uploads for one audio chunk (contracts/voice-recording-api.md). */
export interface AudioChunkInput {
  contentType?: unknown;
  dataBase64?: unknown;
}

/** Response shape for a successful chunk upload. */
export interface AudioChunkResult {
  recordingId: string;
  seq: number;
  size: number;
  totalBytes: number;
  chunkCount: number;
}

/** Bytes + headers for the playback route. */
export interface AudioChunkBytes {
  bytes: Buffer;
  contentType: string;
  size: number;
}

/** Discriminated outcome of the atomic allocation transaction (internal). */
type AllocationOutcome =
  | { kind: 'not_found' }
  | { kind: 'gone' }
  | { kind: 'not_active' }
  | { kind: 'policy'; policy: Extract<AudioPolicyResult, { ok: false }> }
  | { kind: 'ok'; seq: number; chunkCount: number; totalBytes: number; ext: string; normalizedContentType: string };

@Injectable()
export class VoiceRecordingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly objectStore: ObjectStore,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Mints a `recordingId`, computes the effective retention window from the
   * organization's setting (clamped to the platform ceiling), and inserts the
   * ledger row with a non-null `expiresAt` BEFORE any byte is written (FR-003,
   * FR-017). Refuses 409 `recording_already_active` if a ledger row is
   * already `active` on this incident — a safety net alongside the
   * timeline-derived consent gate VoiceService already checked.
   */
  async startRecording(slug: string, incidentId: string): Promise<{ recordingId: string; retentionDays: number; expiresAt: string }> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const org = await this.prisma.organization.findUnique({ where: { id: tenantId }, select: { voiceRetentionDays: true } });
    const limits = this.config.voiceAudio;
    const retentionDays = effectiveRetentionDays(org?.voiceRetentionDays ?? null, {
      minDays: 1,
      maxDays: limits.retentionDaysMax,
      defaultDays: limits.retentionDaysDefault,
    });
    const startedAtIso = new Date().toISOString();
    const expiresAt = computeExpiresAt(startedAtIso, retentionDays);
    const recordingId = randomUUID();

    await withTenant(this.prisma, tenantId, async (tx) => {
      const already = await tx.voiceRecording.findFirst({ where: { tenantId, incidentId, state: 'active' } });
      if (already) throw new ConflictException({ error: 'recording_already_active' });
      await tx.voiceRecording.create({
        data: {
          id: recordingId,
          tenantId,
          incidentId,
          startedAt: new Date(startedAtIso),
          retentionDays,
          expiresAt: new Date(expiresAt),
          state: 'active',
        },
      });
    });

    return { recordingId, retentionDays, expiresAt };
  }

  /**
   * Closes the incident's currently-active ledger row (if any) and returns
   * its final counts. Returns `null` when there is no active ledger row —
   * e.g. audio was disabled when the recording started — so the caller emits
   * today's unchanged stop payload (FR-001).
   */
  async stopRecording(
    slug: string,
    incidentId: string,
  ): Promise<{ recordingId: string; chunkCount: number; totalBytes: number; contentType: string | null } | null> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    return withTenant(this.prisma, tenantId, async (tx) => {
      const row = await tx.voiceRecording.findFirst({ where: { tenantId, incidentId, state: 'active' } });
      if (!row) return null;
      const updated = await tx.voiceRecording.update({
        where: { id: row.id },
        data: { stoppedAt: new Date(), state: 'stopped' },
      });
      return {
        recordingId: updated.id,
        chunkCount: updated.chunkCount,
        totalBytes: Number(updated.totalBytes),
        contentType: updated.contentType,
      };
    });
  }

  /**
   * Accepts one audio chunk in the normative order (FR-006, research §6):
   * (a) re-derive consent from the timeline, requiring the active recording's
   * id to equal `recordingId` (FR-004); (b) run the pure policy gate; (c)
   * atomically allocate the sequence number AND advance the ledger, inside
   * one transaction, with the cap check baked into the `WHERE` clause so
   * there is no check-then-increment race; (d) only THEN write the object.
   * Never the reverse order.
   */
  async pushChunk(slug: string, incidentId: string, recordingId: string, body: AudioChunkInput): Promise<AudioChunkResult> {
    const bytes = this.decodeBase64(body.dataBase64);
    const size = bytes.length;
    const tenantId = await this.incidents.resolveTenantId(slug);
    const caps = this.config.voiceAudio;

    const outcome = await withTenant(this.prisma, tenantId, async (tx): Promise<AllocationOutcome> => {
      const row = await tx.voiceRecording.findUnique({ where: { id: recordingId } });
      if (!row || row.tenantId !== tenantId || row.incidentId !== incidentId) {
        return { kind: 'not_found' };
      }
      if (row.state === 'deleted') {
        return { kind: 'gone' };
      }
      const active = await isRecordingActive(this.incidents, slug, incidentId, recordingId);
      if (!active) {
        return { kind: 'not_active' };
      }

      const policy = checkAudioChunkPolicy(
        { contentType: body.contentType, size, existingContentType: row.contentType },
        { maxChunkBytes: caps.maxChunkBytes, maxRecordingBytes: caps.maxRecordingBytes, currentTotalBytes: Number(row.totalBytes) },
      );
      if (!policy.ok) return { kind: 'policy', policy };

      const ext = extForAudioType(body.contentType)!; // policy.ok guarantees this resolves
      const normalizedContentType = String(body.contentType ?? '').split(';')[0].trim().toLowerCase();

      const rows = await tx.$queryRaw<Array<{ chunk_count: number; total_bytes: bigint }>>`
        UPDATE voice_recordings
           SET chunk_count = chunk_count + 1,
               total_bytes = total_bytes + ${size},
               content_type = COALESCE(content_type, ${normalizedContentType}),
               updated_at = now()
         WHERE id = ${recordingId}::uuid
           AND tenant_id = ${tenantId}::uuid
           AND state = 'active'
           AND total_bytes + ${size} <= ${caps.maxRecordingBytes}
         RETURNING chunk_count, total_bytes
      `;
      if (rows.length === 0) {
        // Zero rows means "not active" or "over cap" (a race the pure
        // pre-check above cannot see) — disambiguate with a fresh read.
        const fresh = await tx.voiceRecording.findUnique({ where: { id: recordingId } });
        if (!fresh || fresh.state !== 'active') return { kind: 'not_active' };
        return { kind: 'policy', policy: { ok: false, code: 'recording_too_large', reason: 'recording would exceed total limit' } };
      }
      const chunkCount = rows[0].chunk_count;
      const totalBytes = Number(rows[0].total_bytes);
      return { kind: 'ok', seq: chunkCount - 1, chunkCount, totalBytes, ext, normalizedContentType };
    });

    if (outcome.kind === 'not_found') throw new NotFoundException({ error: 'not_found' });
    if (outcome.kind === 'gone') throw new GoneException({ error: 'gone' });
    if (outcome.kind === 'not_active') throw new ConflictException({ error: 'recording_not_active' });
    if (outcome.kind === 'policy') throw this.policyException(outcome.policy);

    const key = recordingObjectKey(tenantId, incidentId, recordingId, outcome.seq, outcome.ext);
    // The ledger already accounts for this chunk (committed above); ONLY NOW
    // is the byte written. A failure here leaves the ledger over-counting —
    // the accepted, safe direction (spec §Accepted limitations 3; SC-012).
    await this.objectStore.put(key, bytes, outcome.normalizedContentType);

    return { recordingId, seq: outcome.seq, size, totalBytes: outcome.totalBytes, chunkCount: outcome.chunkCount };
  }

  /** Lists this incident's recordings (US2). No storage key, bucket name or URL in the projection (FR-013). */
  async listRecordings(slug: string, incidentId: string): Promise<{ recordings: VoiceRecordingView[] }> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.voiceRecording.findMany({ where: { tenantId, incidentId }, orderBy: { startedAt: 'asc' } }),
    );
    const nowIso = new Date().toISOString();
    const recordings: VoiceRecordingView[] = rows.map((r) => ({
      recordingId: r.id,
      startedAt: r.startedAt.toISOString(),
      stoppedAt: r.stoppedAt ? r.stoppedAt.toISOString() : null,
      chunkCount: r.chunkCount,
      totalBytes: Number(r.totalBytes),
      contentType: r.contentType,
      retentionDays: r.retentionDays,
      expiresAt: r.expiresAt.toISOString(),
      state: r.state as VoiceRecordingView['state'],
      playbackAvailable: r.state !== 'deleted' && !isExpired(r.expiresAt.toISOString(), nowIso),
    }));
    return { recordings };
  }

  /**
   * Fetches one chunk's bytes (US2). Resolves the ledger row scoped to this
   * tenant+incident FIRST — an unknown/cross-incident/cross-tenant id is a
   * byte-identical "not found" and causes ZERO object-store reads
   * (FR-015/SC-003). A deleted or expired recording is "gone" (FR-016),
   * checked BEFORE the store is touched, independently of the sweep (spec
   * §Accepted limitations 2).
   */
  async fetchChunk(slug: string, incidentId: string, recordingId: string, seq: number): Promise<AudioChunkBytes> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.voiceRecording.findUnique({ where: { id: recordingId } }));
    if (!row || row.tenantId !== tenantId || row.incidentId !== incidentId) {
      throw new NotFoundException({ error: 'not_found' });
    }
    const nowIso = new Date().toISOString();
    if (row.state === 'deleted' || isExpired(row.expiresAt.toISOString(), nowIso)) {
      throw new GoneException({ error: 'gone' });
    }
    if (!Number.isInteger(seq) || seq < 0 || seq >= row.chunkCount || !row.contentType) {
      throw new NotFoundException({ error: 'not_found' });
    }
    const ext = extForAudioType(row.contentType);
    if (!ext) throw new NotFoundException({ error: 'not_found' }); // defensive; a stored row always has an allow-listed type
    const key = recordingObjectKey(tenantId, incidentId, recordingId, seq, ext);
    const stored = await this.objectStore.get(key);
    if (!stored) throw new NotFoundException({ error: 'not_found' });
    return { bytes: stored.bytes, contentType: row.contentType, size: stored.bytes.length };
  }

  private decodeBase64(raw: unknown): Buffer {
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new BadRequestException({ error: 'invalid_chunk' });
    }
    let bytes: Buffer;
    try {
      bytes = Buffer.from(raw, 'base64');
    } catch {
      throw new BadRequestException({ error: 'invalid_chunk' });
    }
    if (bytes.length === 0) throw new BadRequestException({ error: 'invalid_chunk' });
    return bytes;
  }

  private policyException(policy: Extract<AudioPolicyResult, { ok: false }>) {
    if (policy.code === 'chunk_too_large' || policy.code === 'recording_too_large') {
      return new PayloadTooLargeException({ error: policy.code });
    }
    if (policy.code === 'unsupported_type' || policy.code === 'type_mismatch') {
      return new UnsupportedMediaTypeException({ error: 'unsupported_audio_type' });
    }
    return new BadRequestException({ error: 'invalid_chunk' });
  }
}
