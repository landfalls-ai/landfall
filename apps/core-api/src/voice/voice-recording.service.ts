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
  NullEgressAdapter,
  recordingObjectKey,
  recordingOutputKey,
  type AudioPolicyResult,
  type EgressAdapter,
  type VoiceRecordingView,
} from '@landfall/voice';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import { LiveKitEgressAdapter } from './livekit-egress.adapter';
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
  // The egress adapter: null/simulated unless config names a real SFU
  // (`VOICE_MEDIA_PROVIDER=livekit`) — same rule as VoiceService's own
  // `media` adapter (SC-011: chosen by config, never a credential's
  // presence). `LiveKitEgressAdapter` is the ONE place besides
  // livekit-media.adapter.ts that may import `livekit-server-sdk`
  // (recording-guardrails.spec.ts pins this list).
  private readonly egress: EgressAdapter;

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly objectStore: ObjectStore,
    private readonly config: AppConfigService,
  ) {
    const media = this.config.voiceProviders.media;
    const aws = this.config.aws;
    // S3 auth for Egress is EITHER a static key pair (LocalStack only —
    // this instance has no long-lived AWS credential of its own to hand it
    // in production) OR an STS role to assume (production: voice-egress.tf
    // provisions media.egressS3RoleArn) — never neither.
    const hasS3Auth = Boolean((aws.accessKeyId && aws.secretAccessKey) || media.egressS3RoleArn);
    this.egress =
      media.provider === 'livekit' && media.apiUrl && media.apiKey && media.apiSecret && hasS3Auth
        ? new LiveKitEgressAdapter({
            url: media.apiUrl,
            apiKey: media.apiKey,
            apiSecret: media.apiSecret,
            s3: {
              accessKey: aws.accessKeyId,
              secret: aws.secretAccessKey,
              assumeRoleArn: media.egressS3RoleArn,
              region: aws.region,
              endpoint: aws.endpoint,
              bucket: this.config.artifacts.bucket,
            },
          })
        : new NullEgressAdapter();
  }

  /**
   * Mints a `recordingId`, computes the effective retention window from the
   * organization's setting (clamped to the platform ceiling), and inserts the
   * ledger row with a non-null `expiresAt` BEFORE any byte is written (FR-003,
   * FR-017). Refuses 409 `recording_already_active` (with the already-active
   * `recordingId` in the body) if a ledger row is already `active` on this
   * incident. 2026-09-19: with recording now auto-started once 2+ people are
   * in the voice room, every connected browser can race to call this at
   * once — the loser's caller (useVoice.ts) adopts the winner's
   * `recordingId` from this body rather than treating the 409 as a real
   * failure. The ledger row is created FIRST and Egress started SECOND
   * (best-effort — `this.egress` is a no-op `NullEgressAdapter` unless a
   * real SFU + object-store credentials are configured), so a slow or
   * failing SFU never blocks the ledger the rest of the voice feature keys off.
   */
  async startRecording(slug: string, incidentId: string): Promise<{ recordingId: string; retentionDays: number; expiresAt: string }> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const org = await orgByTenantId(this.prisma, tenantId, { voiceRetentionDays: true });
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
      if (already) throw new ConflictException({ error: 'recording_already_active', recordingId: already.id });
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

    const outputKey = recordingOutputKey(tenantId, incidentId, recordingId, '.mp3');
    const started = await this.egress.startRoomRecording(`${slug}:${incidentId}`, outputKey);
    if (started) {
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.voiceRecording.update({
          where: { id: recordingId },
          data: { egressId: started.egressId, outputKey },
        }),
      );
    }

    return { recordingId, retentionDays, expiresAt };
  }

  /**
   * Closes the incident's currently-active ledger row (if any) and returns
   * its final counts. Returns `null` when there is no active ledger row —
   * e.g. audio was disabled when the recording started — so the caller emits
   * today's unchanged stop payload (FR-001). When the row has an `egressId`,
   * stops that job and waits briefly for LiveKit to finish uploading the
   * mixed file, folding its final size/content-type into the same row a
   * chunk-based recording would have populated incrementally — everything
   * downstream (playbackAvailable, transcribeRecording's "holds no audio"
   * check) reads the row the same way regardless of which path produced it.
   */
  async stopRecording(
    slug: string,
    incidentId: string,
  ): Promise<{ recordingId: string; chunkCount: number; totalBytes: number; contentType: string | null } | null> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.voiceRecording.findFirst({ where: { tenantId, incidentId, state: 'active' } }),
    );
    if (!row) return null;

    const egressResult = row.egressId ? await this.egress.stopRoomRecording(row.egressId) : null;
    const egressSucceeded = Boolean(row.egressId) && egressResult?.complete;

    return withTenant(this.prisma, tenantId, async (tx) => {
      const updated = await tx.voiceRecording.update({
        where: { id: row.id },
        data: {
          stoppedAt: new Date(),
          state: 'stopped',
          ...(egressSucceeded
            ? {
                contentType: 'audio/mpeg',
                // One mixed file, not a chunk count — `1` keeps every
                // existing "chunkCount === 0 ⇒ no audio" check meaningful
                // without teaching it a second, egress-specific condition.
                chunkCount: 1,
                totalBytes: BigInt(egressResult?.fileSizeBytes ?? 0),
              }
            : {}),
        },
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
    // An Egress mixdown is ONE object at `outputKey` (`chunkCount` is stamped
    // to 1 purely so the pre-existing "chunkCount === 0 ⇒ no audio" checks
    // stay meaningful) — never the per-chunk key scheme below, which was
    // never written for this row. Same not-found/gone checks either way.
    if (row.outputKey) {
      const stored = await this.objectStore.get(row.outputKey);
      if (!stored) throw new NotFoundException({ error: 'not_found' });
      return { bytes: stored.bytes, contentType: row.contentType, size: stored.bytes.length };
    }
    const ext = extForAudioType(row.contentType);
    if (!ext) throw new NotFoundException({ error: 'not_found' }); // defensive; a stored row always has an allow-listed type
    const key = recordingObjectKey(tenantId, incidentId, recordingId, seq, ext);
    const stored = await this.objectStore.get(key);
    if (!stored) throw new NotFoundException({ error: 'not_found' });
    return { bytes: stored.bytes, contentType: row.contentType, size: stored.bytes.length };
  }

  /**
   * The full audio for a recording, whichever path produced it — an Egress
   * mixdown (`outputKey`, one object) or the older per-browser chunk upload
   * (`chunkCount` chunks, concatenated in order). Used only by
   * `VoiceService.transcribeRecording`; unlike `fetchChunk` this is not a
   * public route; same not-found/gone checks as `fetchChunk`, just reused
   * inline rather than factored out, since both share this same handful of
   * lines and gain nothing from a third indirection.
   */
  async fetchFullAudio(slug: string, incidentId: string, recordingId: string): Promise<{ bytes: Buffer; contentType: string } | null> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.voiceRecording.findUnique({ where: { id: recordingId } }));
    if (!row || row.tenantId !== tenantId || row.incidentId !== incidentId) return null;
    const nowIso = new Date().toISOString();
    if (row.state === 'deleted' || isExpired(row.expiresAt.toISOString(), nowIso)) return null;
    if (!row.contentType || row.chunkCount === 0) return null;

    if (row.outputKey) {
      const stored = await this.objectStore.get(row.outputKey);
      if (!stored) return null;
      return { bytes: stored.bytes, contentType: row.contentType };
    }

    const ext = extForAudioType(row.contentType);
    if (!ext) return null;
    const parts: Buffer[] = [];
    for (let seq = 0; seq < row.chunkCount; seq += 1) {
      const key = recordingObjectKey(tenantId, incidentId, recordingId, seq, ext);
      const stored = await this.objectStore.get(key);
      if (!stored) return null;
      parts.push(stored.bytes);
    }
    return { bytes: Buffer.concat(parts), contentType: row.contentType };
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
