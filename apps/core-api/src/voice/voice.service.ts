// voice.service.ts — war-room voice orchestration (feature 020b, streaming
// session lifecycle added by feature 048). Issues (simulated) room tokens,
// runs the consent-gated recording lifecycle, ingests transcript segments as
// voice.* timeline events (batch, live), and projects a voice summary.
// Appends go through IncidentsService (the one audited, event-sourced append
// path); the media server is the SIMULATED adapter only and the STT adapters
// (batch + streaming) are both the deterministic mocks only — no real SFU or
// STT credentials are wired here (GR-003).
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  BadGatewayException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  buildVoiceSummary,
  checkRecordingConsent,
  MockSttAdapter,
  MockStreamingSttAdapter,
  orderSegments,
  recordingProvenance,
  recordingStartedPayload,
  recordingStoppedPayload,
  segmentPayload,
  SimulatedMediaServerAdapter,
  type AudioSttAdapter,
  StreamingTranscriptAssembler,
  VOICE_EVENT_TYPES,
  type MediaServerAdapter,
  type SttAdapter,
  type SttStreamChunk,
  type SttUtterance,
  type StreamingSttAdapter,
  type VoiceLang,
  type VoiceSegment,
  type VoiceSummary,
} from '@landfall/voice';
import { AppConfigService } from '@landfall/config';
import { LiveKitMediaServerAdapter } from './livekit-media.adapter';
import { OpenAiCompatibleSttAdapter } from './openai-compatible-stt.adapter';
import { IncidentsService } from '../incidents/incidents.service';
import { RealtimePublisher } from '../realtime/realtime.publisher';
import { isRecordingActive } from './recording-consent';
import { VoiceRecordingService } from './voice-recording.service';

/** A transcript segment as accepted from a client/STT adapter over the wire. */
interface SegmentInput {
  speaker: string;
  startMs: number;
  endMs: number;
  text: string;
  lang: string;
  confidence?: number;
}

/** One `.../voice/stream/:sessionId/chunk` request body, before validation. */
interface StreamChunkBody {
  utteranceId?: unknown;
  revision?: unknown;
  speaker?: unknown;
  startMs?: unknown;
  endMs?: unknown;
  text?: unknown;
  isFinal?: unknown;
  lang?: unknown;
  confidence?: unknown;
}

/**
 * One `.../voice/stream/:sessionId/close` request body. `pendingChunks` lets
 * a caller recover an open utterance whose content this replica never saw
 * (see {@link VoiceService.closeStream}) — each entry has the same shape as
 * a chunk-endpoint body and is validated the same way.
 */
interface CloseStreamBody {
  pendingChunks?: StreamChunkBody[];
}

/** Response shape for `POST .../voice/stream/:sessionId/chunk` (contracts/voice-streaming-api.md). */
export interface ChunkResult {
  outcome: 'broadcast' | 'append' | 'drop';
  utteranceId: string;
  reason: 'stale-revision' | 'already-finalized' | 'duplicate-final' | 'empty-text' | null;
  appended: 0 | 1;
  finalsAppended: number;
}

/**
 * An in-process, TTL-swept correlation record for one open streaming session
 * (data-model §5). Carries NO truth: consent is re-derived from the timeline
 * on every call, and the durable at-most-once check for a final is always
 * against the incident's own timeline, never against this record — so losing
 * this session (a sweep, a replica switch) loses nothing durable.
 */
interface StreamSession {
  sessionId: string;
  slug: string;
  incidentId: string;
  actor: string;
  assembler: StreamingTranscriptAssembler;
  finalsAppended: number;
  lastActivityAt: number;
  closed: boolean;
}

@Injectable()
export class VoiceService {
  // The media adapter: the simulation one unless config names a real SFU
  // (2026-09-14: `VOICE_MEDIA_PROVIDER=livekit`). Chosen in the constructor
  // from AppConfigService, never from a credential's presence, so tests and
  // the autopilot keep the simulated token (feature 020 SC-003).
  private readonly media: MediaServerAdapter;
  // The text-utterance STT (the mock) and the streaming mock: the shape of the
  // stream is what they exercise, and the browser is the real streaming engine
  // (Web Speech API) — its partials/finals arrive on the same stream endpoints.
  private readonly stt: SttAdapter = new MockSttAdapter();
  private readonly streamStt: StreamingSttAdapter = new MockStreamingSttAdapter();
  // The AUDIO STT engine, present only when config names one
  // (`VOICE_STT_PROVIDER=openai-compatible`): turns a stored recording into
  // batch segments. Null means "no speech engine configured", reported as such.
  private readonly audioStt: AudioSttAdapter | null;

  // Streaming-session state (feature 048). Never load-bearing for a durable
  // outcome — see StreamSession's doc comment.
  private readonly sessions = new Map<string, StreamSession>();
  private static readonly SESSION_IDLE_TTL_MS = 15 * 60 * 1000;
  private static readonly MAX_FINALS_PER_SESSION = 2000;
  private static readonly MAX_TEXT_CHARS = 4000;
  // A session realistically has a handful of utterances open at once
  // (overlapping speakers); this bounds a close request's own body so it
  // cannot be used to smuggle a large batch of appends past the chunk
  // endpoint's throttle (FR-020).
  private static readonly MAX_PENDING_CHUNKS_ON_CLOSE = 20;

  constructor(
    private readonly incidents: IncidentsService,
    private readonly realtime: RealtimePublisher,
    private readonly recordings: VoiceRecordingService,
    private readonly config: AppConfigService,
  ) {
    const providers = config.voiceProviders;
    this.media =
      providers.media.provider === 'livekit'
        ? new LiveKitMediaServerAdapter({
            url: providers.media.url ?? '',
            apiKey: providers.media.apiKey ?? '',
            apiSecret: providers.media.apiSecret ?? '',
          })
        : new SimulatedMediaServerAdapter();
    this.audioStt =
      providers.stt.provider === 'openai-compatible'
        ? new OpenAiCompatibleSttAdapter({
            url: providers.stt.url ?? '',
            apiKey: providers.stt.apiKey,
            model: providers.stt.model,
          })
        : null;
  }

  /** Issue a room-join token for the caller on this incident's voice room:
   * simulated by default, a signed SFU token when config names one. */
  issueToken(slug: string, incidentId: string, identity: string) {
    return this.media.issueToken({ room: `${slug}:${incidentId}`, identity });
  }

  /** Which real adapters are on, for the browser to decide what to capture. */
  capabilities(): { media: string; simulatedMedia: boolean; speechEngine: string | null } {
    return {
      media: this.media.id,
      simulatedMedia: this.media.simulated,
      speechEngine: this.audioStt?.id ?? null,
    };
  }

  /**
   * Batch-transcribe a stored audio recording through the configured speech
   * engine (2026-09-14) and append the segments as `voice.segment` rows with
   * `mode: 'batch'` and the recording id as provenance. The chunks a browser's
   * MediaRecorder uploaded are joined in order: the first carries the
   * container header, so their concatenation is one playable file.
   */
  async transcribeRecording(
    slug: string,
    incidentId: string,
    recordingId: string,
    speaker: string,
    actor: string,
    lang?: VoiceLang,
  ) {
    if (!this.audioStt)
      throw new ConflictException('no speech engine is configured (VOICE_STT_PROVIDER)');
    const { recordings } = await this.recordings.listRecordings(slug, incidentId);
    const rec = recordings.find((r) => r.recordingId === recordingId);
    if (!rec) throw new NotFoundException('recording not found');
    if (!rec.contentType || rec.chunkCount === 0)
      throw new BadRequestException('the recording holds no audio');
    const parts: Uint8Array[] = [];
    for (let seq = 0; seq < rec.chunkCount; seq += 1) {
      const chunk = await this.recordings.fetchChunk(slug, incidentId, recordingId, seq);
      parts.push(chunk.bytes);
    }
    const audio = Buffer.concat(parts.map((p) => Buffer.from(p)));
    let transcript;
    try {
      transcript = await this.audioStt.transcribeAudio({
        incidentId,
        audio,
        contentType: rec.contentType,
        speaker: speaker || 'unknown',
        lang,
      });
    } catch (e) {
      // The engine is another service; its failure is a gateway failure with
      // the engine's own words, not an anonymous 500.
      throw new BadGatewayException((e as Error).message);
    }
    const provenance = { ...transcript.provenance, recordingKey: recordingId };
    for (const seg of transcript.segments) {
      await this.append(
        slug,
        incidentId,
        VOICE_EVENT_TYPES.SEGMENT,
        segmentPayload(seg, provenance),
        actor,
      );
    }
    return { engine: this.audioStt.id, appended: transcript.segments.length, bytes: audio.length };
  }

  /**
   * Start a recording — REJECTED without explicit consent (unchanged, GR-002)
   * — and emit voice.recording_started. When audio capture is enabled
   * (feature 051), also mints the ledger row and stamps the consented
   * retention terms onto the payload; when disabled the payload is
   * byte-identical to before this feature (FR-001/SC-013).
   */
  async startRecording(slug: string, incidentId: string, consent: unknown, actor: string) {
    const gate = checkRecordingConsent(consent);
    if (!gate.ok) throw new BadRequestException(gate.reason);
    const provenance = recordingProvenance(this.media, 'live');

    const recording = this.config.voiceAudio.enabled
      ? await this.recordings.startRecording(slug, incidentId)
      : undefined;
    const payload = recordingStartedPayload(
      { consent: true, startedBy: actor, provenance },
      recording,
    );
    await this.append(slug, incidentId, VOICE_EVENT_TYPES.RECORDING_STARTED, payload, actor);

    return recording
      ? {
          recording: true,
          provenance,
          recordingId: recording.recordingId,
          retentionDays: recording.retentionDays,
          expiresAt: recording.expiresAt,
        }
      : { recording: true, provenance };
  }

  /**
   * Stop a recording and emit voice.recording_stopped. When audio capture is
   * enabled and a ledger row exists for this incident, also closes it and
   * stamps its final counts onto the payload (FR-010); otherwise the payload
   * is byte-identical to before this feature.
   */
  async stopRecording(slug: string, incidentId: string, actor: string) {
    const closed = this.config.voiceAudio.enabled
      ? await this.recordings.stopRecording(slug, incidentId)
      : null;
    const payload = recordingStoppedPayload({ stoppedBy: actor }, closed ?? undefined);
    await this.append(slug, incidentId, VOICE_EVENT_TYPES.RECORDING_STOPPED, payload, actor);

    return closed
      ? {
          recording: false,
          recordingId: closed.recordingId,
          chunkCount: closed.chunkCount,
          totalBytes: closed.totalBytes,
          contentType: closed.contentType,
        }
      : { recording: false };
  }

  /**
   * Ingest transcript segments as voice.segment timeline events. Segment timing
   * (startMs/endMs) is preserved in the payload; the row occurredAt is ingest time.
   * Transcript text is untrusted DATA — stored verbatim, never interpreted.
   */
  async ingestSegments(
    slug: string,
    incidentId: string,
    segments: SegmentInput[],
    engine: string,
    actor: string,
  ) {
    if (!Array.isArray(segments) || segments.length === 0)
      throw new BadRequestException('segments required');
    const provenance = { engine: engine || this.media.id, mode: 'batch' as const };
    let appended = 0;
    for (const s of segments) {
      const seg: VoiceSegment = {
        speaker: String(s.speaker ?? 'unknown'),
        startMs: Number(s.startMs ?? 0),
        endMs: Number(s.endMs ?? 0),
        text: String(s.text ?? ''),
        lang: String(s.lang ?? 'en'),
        confidence: s.confidence,
      };
      await this.append(
        slug,
        incidentId,
        VOICE_EVENT_TYPES.SEGMENT,
        segmentPayload(seg, provenance),
        actor,
      );
      appended += 1;
    }
    return { appended };
  }

  /**
   * Transcribe utterances via the STT adapter (mock in dev) → append the resulting
   * diarized segments as voice.segment events. This is the STT→timeline path; a real
   * adapter (local Whisper / a provider via 018) would replace the mock behind the port.
   */
  async transcribe(
    slug: string,
    incidentId: string,
    utterances: SttUtterance[],
    mode: 'live' | 'batch',
    actor: string,
  ) {
    if (!Array.isArray(utterances) || utterances.length === 0)
      throw new BadRequestException('utterances required');
    const transcript = this.stt.transcribe({ incidentId, mode, utterances });
    for (const seg of transcript.segments) {
      await this.append(
        slug,
        incidentId,
        VOICE_EVENT_TYPES.SEGMENT,
        segmentPayload(seg, transcript.provenance),
        actor,
      );
    }
    return { engine: this.stt.id, appended: transcript.segments.length };
  }

  /**
   * Read-only voice summary projected from this incident's voice.segment
   * events, ordered by `(startMs, seq)` (FR-022) before the digest is built —
   * a no-op for a batch transcript (already `startMs`-ordered on arrival), so
   * SC-008's byte-identical guarantee holds; load-bearing only for a live
   * transcript where overlapping speakers can commit out of chronological order.
   */
  async summary(slug: string, incidentId: string): Promise<VoiceSummary> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const segments = tl
      .filter((e) => e.type === VOICE_EVENT_TYPES.SEGMENT)
      .map((e) => {
        const p = (e.payload ?? {}) as Record<string, unknown>;
        const seg: VoiceSegment & { seq: number } = {
          speaker: String(p.speaker ?? 'unknown'),
          startMs: Number(p.startMs ?? 0),
          endMs: Number(p.endMs ?? 0),
          text: String(p.text ?? ''),
          lang: String(p.lang ?? 'en'),
          seq: e.seq ?? 0,
        };
        if (typeof p.utteranceId === 'string') seg.utteranceId = p.utteranceId;
        return seg;
      });
    return buildVoiceSummary({
      incidentId,
      segments: orderSegments(segments),
      provenance: { engine: this.media.id, mode: 'batch' },
    });
  }

  // ---------------------------------------------------------------------
  // Streaming session lifecycle (feature 048, US1)
  // ---------------------------------------------------------------------

  /**
   * Opens a streaming transcription session. Refused (409) unless the
   * incident's timeline shows an active consent-gated recording — the
   * existing 020b gate, re-derived from the timeline so it holds on any
   * replica (FR-012). The assembler is seeded from the finalized
   * `utteranceId`s already on the timeline (FR-008), so a session opened
   * mid-transcript agrees with the durable record from the start.
   */
  async openStream(slug: string, incidentId: string, actor: string) {
    this.sweepIdleSessions();
    if (!(await this.isRecordingActive(slug, incidentId))) {
      throw this.recordingNotActive();
    }
    const sessionId = `vs_${randomUUID().replace(/-/g, '')}`;
    const alreadyFinalized = await this.finalizedUtteranceIds(slug, incidentId);
    this.sessions.set(sessionId, {
      sessionId,
      slug,
      incidentId,
      actor,
      assembler: new StreamingTranscriptAssembler({ alreadyFinalized }),
      finalsAppended: 0,
      lastActivityAt: Date.now(),
      closed: false,
    });
    return {
      sessionId,
      engine: this.streamStt.id,
      startedAt: new Date().toISOString(),
      limits: {
        maxTextChars: VoiceService.MAX_TEXT_CHARS,
        maxFinals: VoiceService.MAX_FINALS_PER_SESSION,
      },
    };
  }

  /**
   * Pushes one hypothesis for one utterance. Re-checks consent (FR-012) and
   * reconstitutes an absent session (a replica that never saw `open`, or one
   * swept on idle TTL) with an assembler seeded from the timeline (FR-008,
   * research §5) — the only consequence of a lost session is that ephemeral
   * revision ordering restarts, never a durable inconsistency.
   */
  async pushChunk(
    slug: string,
    incidentId: string,
    sessionId: string,
    body: StreamChunkBody,
    actor: string,
  ): Promise<ChunkResult> {
    this.sweepIdleSessions();
    const chunk = this.validateChunk(body);

    if (!(await this.isRecordingActive(slug, incidentId))) {
      throw this.recordingNotActive();
    }

    const session = this.sessions.get(sessionId);
    if (session?.closed) {
      throw new HttpException({ error: 'session_closed' }, HttpStatus.CONFLICT);
    }
    const active = session ?? (await this.reconstituteSession(slug, incidentId, sessionId, actor));
    return this.processChunk(slug, incidentId, active, chunk);
  }

  /**
   * Folds one already-validated chunk through the session's assembler and
   * carries out whatever the fold decided (broadcast / drop / append).
   * Shared by {@link pushChunk} and {@link closeStream}'s pending-chunk
   * recovery path (below) so both go through the exact same at-most-once,
   * replica-independent append check (FR-015).
   */
  private async processChunk(
    slug: string,
    incidentId: string,
    session: StreamSession,
    chunk: SttStreamChunk,
  ): Promise<ChunkResult> {
    session.lastActivityAt = Date.now();
    const [event] = this.streamStt.push(chunk);
    const outcome = session.assembler.apply(event);

    if (outcome.action === 'broadcast') {
      const tenantId = await this.incidents.resolveTenantId(slug);
      this.realtime.publishVoicePartial(tenantId, incidentId, {
        ...outcome.partial,
        engine: this.streamStt.id,
      });
      return {
        outcome: 'broadcast',
        utteranceId: chunk.utteranceId,
        reason: null,
        appended: 0,
        finalsAppended: session.finalsAppended,
      };
    }

    if (outcome.action === 'drop') {
      return {
        outcome: 'drop',
        utteranceId: chunk.utteranceId,
        reason: outcome.reason,
        appended: 0,
        finalsAppended: session.finalsAppended,
      };
    }

    // action === 'append' — a final the assembler has not itself seen before.
    if (session.finalsAppended >= VoiceService.MAX_FINALS_PER_SESSION) {
      throw new HttpException({ error: 'session_final_cap' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    const appended = await this.appendFinalIfNew(
      slug,
      incidentId,
      outcome.segment,
      outcome.utteranceId,
      this.streamStt.id,
      session.actor,
    );
    if (appended) {
      session.finalsAppended += 1;
      return {
        outcome: 'append',
        utteranceId: chunk.utteranceId,
        reason: null,
        appended: 1,
        finalsAppended: session.finalsAppended,
      };
    }
    // The assembler thought this was new, but the DURABLE (timeline) check
    // says a segment with this utteranceId already exists — e.g. it was
    // appended via a different session/replica. At-most-once, replica-independent (FR-015).
    return {
      outcome: 'drop',
      utteranceId: chunk.utteranceId,
      reason: 'duplicate-final',
      appended: 0,
      finalsAppended: session.finalsAppended,
    };
  }

  /** Builds a fresh, timeline-seeded session record (FR-008) — used both when `open` is called and when a chunk/close arrives at a replica with no memory of this sessionId. */
  private async reconstituteSession(
    slug: string,
    incidentId: string,
    sessionId: string,
    actor: string,
  ): Promise<StreamSession> {
    const alreadyFinalized = await this.finalizedUtteranceIds(slug, incidentId);
    const session: StreamSession = {
      sessionId,
      slug,
      incidentId,
      actor,
      assembler: new StreamingTranscriptAssembler({ alreadyFinalized }),
      finalsAppended: 0,
      lastActivityAt: Date.now(),
      closed: false,
    };
    this.sessions.set(sessionId, session);
    return session;
  }

  /**
   * Closes a session: flushes every still-open utterance into an append
   * (through the same duplicate check as a normal final) and marks the
   * session terminal. A chunk pushed after close is refused with
   * `session_closed`. Idempotent — closing an already-closed session is a
   * no-op (`flushed: 0`).
   *
   * An open (not-yet-final) utterance's text lives ONLY in the in-process
   * assembler of whichever replica last accepted a chunk for it (FR-021) —
   * closing against a DIFFERENT replica therefore has nothing local to
   * flush, by construction. To still satisfy FR-017 without giving in-flight
   * transcript text (PII) a shared, persisted home — the tradeoff research.md
   * §5 explicitly rejected for a much smaller benefit — the CALLER may pass
   * its own last-known chunk(s) for any utterance it never saw finalized
   * (`pendingChunks`). Each is folded through the exact same path a live
   * push would use (revision/staleness checks, at-most-once append), so a
   * stale or already-finalized replay is harmless. A caller with nothing to
   * recover (or one that never received a chunk to begin with) omits it and
   * gets the prior, honestly-empty `flushed: 0`.
   */
  // `actor` is accepted for controller-signature symmetry with open/pushChunk
  // (the actor is always the verified session subject, FR-011) but is not
  // used for attribution here: an append during flush is attributed to the
  // SESSION's actor (whoever opened or reconstituted it), recorded once.
  async closeStream(
    slug: string,
    incidentId: string,
    sessionId: string,
    body: CloseStreamBody,
    actor: string,
  ) {
    this.sweepIdleSessions();
    const existing = this.sessions.get(sessionId);
    if (existing?.closed) {
      return { closed: true, flushed: 0, finalsAppended: existing.finalsAppended };
    }
    const session =
      existing ?? (await this.reconstituteSession(slug, incidentId, sessionId, actor));

    // pendingChunks is a NEW write path (unlike the flush below, which only
    // finalizes state a push already accepted under consent) — it MUST pass
    // through the same consent gate as `push`, or it would let a caller
    // inject transcript content after recording stopped (FR-012, GR-002).
    const pending = Array.isArray(body?.pendingChunks)
      ? body.pendingChunks.slice(0, VoiceService.MAX_PENDING_CHUNKS_ON_CLOSE)
      : [];
    if (pending.length > 0 && (await this.isRecordingActive(slug, incidentId))) {
      for (const raw of pending) {
        try {
          await this.processChunk(slug, incidentId, session, this.validateChunk(raw));
        } catch {
          // Best-effort recovery (mirrors FR-018's best-effort broadcast): a
          // malformed or over-cap recovery chunk must never block closing.
        }
      }
    }

    const finals = session.assembler.flush();
    let flushed = 0;
    for (const final of finals) {
      if (session.finalsAppended >= VoiceService.MAX_FINALS_PER_SESSION) break;
      const segment: VoiceSegment = {
        speaker: final.speaker,
        startMs: final.startMs,
        endMs: final.endMs,
        text: final.text,
        lang: final.lang,
        utteranceId: final.utteranceId,
        ...(final.confidence !== undefined ? { confidence: final.confidence } : {}),
      };
      const appended = await this.appendFinalIfNew(
        slug,
        incidentId,
        segment,
        final.utteranceId,
        this.streamStt.id,
        session.actor,
      );
      if (appended) {
        session.finalsAppended += 1;
        flushed += 1;
      }
    }
    session.closed = true;
    return { closed: true, flushed, finalsAppended: session.finalsAppended };
  }

  /**
   * Derives whether the incident's timeline currently shows an active
   * consent-gated recording (the existing 020b gate, unchanged). Delegates to
   * the shared helper (feature 051) so this logic exists in exactly one
   * place — {@link VoiceRecordingService}'s audio-chunk consent check
   * (FR-004) reuses the SAME function rather than a duplicate.
   */
  private async isRecordingActive(slug: string, incidentId: string): Promise<boolean> {
    return isRecordingActive(this.incidents, slug, incidentId);
  }

  /** The `utteranceId`s already durably recorded as `voice.segment` events on this incident. */
  private async finalizedUtteranceIds(slug: string, incidentId: string): Promise<string[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const ids: string[] = [];
    for (const e of tl) {
      if (e.type !== VOICE_EVENT_TYPES.SEGMENT) continue;
      const uid = (e.payload as Record<string, unknown> | undefined)?.utteranceId;
      if (typeof uid === 'string') ids.push(uid);
    }
    return ids;
  }

  /** Validates a raw chunk body into a well-typed `SttStreamChunk` (contract §chunk error table). */
  private validateChunk(body: StreamChunkBody): SttStreamChunk {
    const { utteranceId, revision, speaker, startMs, endMs, text, isFinal, lang, confidence } =
      body;
    if (typeof utteranceId !== 'string' || utteranceId.length === 0 || utteranceId.length > 128) {
      throw this.invalidChunk();
    }
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
      throw this.invalidChunk();
    }
    if (typeof speaker !== 'string' || speaker.length === 0) {
      throw this.invalidChunk();
    }
    if (typeof startMs !== 'number' || !Number.isFinite(startMs) || startMs < 0) {
      throw this.invalidChunk();
    }
    if (typeof endMs !== 'number' || !Number.isFinite(endMs) || endMs < startMs) {
      throw this.invalidChunk();
    }
    if (typeof text !== 'string') {
      throw this.invalidChunk();
    }
    if (typeof isFinal !== 'boolean') {
      throw this.invalidChunk();
    }
    if (lang !== undefined && typeof lang !== 'string') {
      throw this.invalidChunk();
    }
    if (
      confidence !== undefined &&
      (typeof confidence !== 'number' ||
        !Number.isFinite(confidence) ||
        confidence < 0 ||
        confidence > 1)
    ) {
      throw this.invalidChunk();
    }
    // Refused, never truncated (FR-019) — a truncated transcript line is a falsified record.
    if (text.length > VoiceService.MAX_TEXT_CHARS) {
      throw new HttpException({ error: 'text_too_long' }, HttpStatus.BAD_REQUEST);
    }
    return {
      utteranceId,
      revision,
      speaker,
      startMs,
      endMs,
      text,
      isFinal,
      lang: lang as VoiceLang | undefined,
      confidence,
    };
  }

  private invalidChunk(): HttpException {
    return new HttpException({ error: 'invalid_chunk' }, HttpStatus.BAD_REQUEST);
  }

  private recordingNotActive(): HttpException {
    return new HttpException({ error: 'recording_not_active' }, HttpStatus.CONFLICT);
  }

  /** Evicts sessions idle past the TTL (FR-021). Abandoned sessions flush nothing — an abandoned guess is not a record. */
  private sweepIdleSessions(now = Date.now()): void {
    for (const [id, session] of this.sessions) {
      if (!session.closed && now - session.lastActivityAt > VoiceService.SESSION_IDLE_TTL_MS) {
        this.sessions.delete(id);
      }
    }
  }

  /**
   * Appends ONE final `voice.segment`, but ONLY if no segment with this
   * `utteranceId` already exists on the incident's timeline (FR-015) — the
   * durable, replica-independent at-most-once guarantee. Reuses the SAME
   * timeline read {@link append}'s retry loop already performs to compute
   * `expectedSeq`; no second read is added.
   */
  private async appendFinalIfNew(
    slug: string,
    incidentId: string,
    segment: VoiceSegment,
    utteranceId: string,
    engine: string,
    actor: string,
  ): Promise<boolean> {
    const provenance = { engine, mode: 'live' as const };
    const payload = segmentPayload(segment, provenance);
    return this.appendWithDedup(slug, incidentId, VOICE_EVENT_TYPES.SEGMENT, payload, actor, (tl) =>
      tl.some(
        (e) =>
          e.type === VOICE_EVENT_TYPES.SEGMENT &&
          (e.payload as Record<string, unknown> | undefined)?.utteranceId === utteranceId,
      ),
    );
  }

  /** Append a timeline event, resolving expectedSeq with a small retry on concurrent writers. */
  private async append(
    slug: string,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    actor: string,
  ): Promise<void> {
    await this.appendWithDedup(slug, incidentId, type, payload, actor, () => false);
  }

  /**
   * Shared append core: reads the timeline once per attempt (retrying on a
   * concurrent-writer conflict), and — before writing — gives the caller a
   * chance to declare the read timeline already contains the fact being
   * appended, in which case nothing is written and `false` is returned. This
   * is the ONE timeline read the append path performs; a dedup check that
   * rides it (as {@link appendFinalIfNew} does) costs no extra I/O.
   */
  private async appendWithDedup(
    slug: string,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    actor: string,
    isDuplicate: (tl: Awaited<ReturnType<IncidentsService['getTimeline']>>) => boolean,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (isDuplicate(tl)) return false;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append voice event after retries');
  }
}
