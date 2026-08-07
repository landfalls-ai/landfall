// voice.controller.ts — war-room voice REST surface (feature 020b; streaming
// session endpoints added by feature 048; transcribe-audio added by feature 051).
// Same /o/:slug member-gated pattern as the incidents/edge/comms controllers;
// identity/actor is ALWAYS the verified session subject, never the body.
// Recording is consent-gated.
import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { VoiceService } from './voice.service';

interface RecordingBody { consent?: unknown }
interface SegmentsBody { engine?: string; segments?: Array<{ speaker: string; startMs: number; endMs: number; text: string; lang: string; confidence?: number }> }
interface TranscribeBody { mode?: 'live' | 'batch'; utterances?: Array<{ speaker: string; text: string; durationMs: number; lang?: string }> }
interface TokenBody { connectionId?: string }
/** contracts/voice-provider-api.md §2. There is deliberately NO `speaker` field —
 * the speaker is always the verified session subject (FR-013). */
interface TranscribeAudioBody { audio?: unknown; contentType?: unknown; lang?: unknown; connectionId?: string }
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
interface CloseStreamBody { pendingChunks?: StreamChunkBody[] }

@Controller('o/:slug/incidents/:incidentId/voice')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class VoiceController {
  constructor(private readonly voice: VoiceService) {}

  /**
   * Join the incident's voice room. Returns a real LiveKit token when the
   * organization has configured exactly one `livekit` connection, else the
   * existing simulated token (feature 051, contracts §1). An optional
   * `connectionId` (query or body) names which connection when several exist —
   * naming none with two or more configured is a 409 `ambiguous` refusal.
   */
  @Post('token')
  @HttpCode(201)
  async token(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('connectionId') connectionIdQuery: string | undefined,
    @Body() body: TokenBody | undefined,
    @Req() req: SessionRequest,
  ) {
    return this.voice.issueToken(slug, incidentId, req.user!.sub, connectionIdQuery ?? body?.connectionId);
  }

  /** Start recording — 400 without explicit consent. */
  @Post('recording/start')
  @HttpCode(201)
  startRecording(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: RecordingBody, @Req() req: SessionRequest) {
    return this.voice.startRecording(slug, incidentId, body.consent, req.user!.sub);
  }

  /** Stop recording. */
  @Post('recording/stop')
  @HttpCode(201)
  stopRecording(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.voice.stopRecording(slug, incidentId, req.user!.sub);
  }

  /** Ingest transcript segments as voice.segment timeline events. */
  @Post('segments')
  @HttpCode(201)
  segments(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: SegmentsBody, @Req() req: SessionRequest) {
    return this.voice.ingestSegments(slug, incidentId, body.segments ?? [], body.engine ?? '', req.user!.sub);
  }

  /** Transcribe utterances via the (mock) STT adapter → voice.segment timeline events. */
  @Post('transcribe')
  @HttpCode(201)
  transcribe(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: TranscribeBody, @Req() req: SessionRequest) {
    return this.voice.transcribe(slug, incidentId, body.utterances ?? [], body.mode ?? 'batch', req.user!.sub);
  }

  /**
   * Transcribe an UPLOADED AUDIO CLIP through the organization's own configured
   * Whisper connection -> voice.segment timeline events (feature 051, contracts
   * §2). Human-frequency, egress-and-compute-bearing — throttled well below the
   * 600/60s streaming chunk route. There is NO `speaker` field: the speaker is
   * always the verified session subject (FR-013).
   */
  @Post('transcribe-audio')
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  transcribeAudio(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: TranscribeAudioBody,
    @Req() req: SessionRequest,
  ) {
    return this.voice.transcribeAudio(slug, incidentId, body, req.user!.sub, body?.connectionId);
  }

  /** Read-only voice summary projected from the incident's voice.segment events. */
  @Get('summary')
  summary(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.voice.summary(slug, incidentId);
  }

  /**
   * Opens a live streaming transcription session (feature 048). Refused
   * (409 recording_not_active) unless the incident's timeline shows an
   * active consent-gated recording — the existing 020b gate, unchanged.
   */
  @Post('stream/open')
  @HttpCode(201)
  openStream(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.voice.openStream(slug, incidentId, req.user!.sub);
  }

  /**
   * Pushes one partial/final hypothesis for one utterance — the high-frequency
   * route (600/60s override on the global 300/60s throttle, FR-020).
   */
  @Post('stream/:sessionId/chunk')
  @HttpCode(201)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  pushStreamChunk(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: StreamChunkBody,
    @Req() req: SessionRequest,
  ) {
    return this.voice.pushChunk(slug, incidentId, sessionId, body, req.user!.sub);
  }

  /**
   * Closes a streaming session, flushing any still-open utterance into a
   * final append. `pendingChunks` is an optional recovery path: the caller's
   * own last-known chunk(s) for an utterance it never saw finalized, used
   * when this request lands on a replica that never saw the session's
   * earlier chunks (see `VoiceService.closeStream`).
   */
  @Post('stream/:sessionId/close')
  @HttpCode(201)
  closeStream(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: CloseStreamBody,
    @Req() req: SessionRequest,
  ) {
    return this.voice.closeStream(slug, incidentId, sessionId, body ?? {}, req.user!.sub);
  }
}
