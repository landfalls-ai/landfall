// voice.controller.ts — war-room voice REST surface (feature 020b; streaming
// session endpoints added by feature 048). Same /o/:slug member-gated pattern
// as the incidents/edge/comms controllers; identity/actor is ALWAYS the
// verified session subject, never the body. Recording is automatic background
// audio capture (no per-call consent step, 2026-09-19 — see voice.service.ts's
// startRecording doc comment).
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { VoiceService } from './voice.service';

interface SegmentsBody {
  engine?: string;
  segments?: Array<{
    speaker: string;
    startMs: number;
    endMs: number;
    text: string;
    lang: string;
    confidence?: number;
  }>;
}
interface TranscribeBody {
  mode?: 'live' | 'batch';
  utterances?: Array<{ speaker: string; text: string; durationMs: number; lang?: string }>;
}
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
interface CloseStreamBody {
  pendingChunks?: StreamChunkBody[];
}

@Controller('o/:slug/incidents/:incidentId/voice')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class VoiceController {
  constructor(private readonly voice: VoiceService) {}

  /** Join the incident's voice room — returns a (simulated) media token. */
  @Post('token')
  @HttpCode(201)
  token(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
  ) {
    return this.voice.issueToken(slug, incidentId, req.user!.sub);
  }

  /** Start recording — background audio capture for later STT, always allowed. */
  @Post('recording/start')
  @HttpCode(201)
  startRecording(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
  ) {
    return this.voice.startRecording(slug, incidentId, req.user!.sub);
  }

  /** Stop recording. */
  @Post('recording/stop')
  @HttpCode(201)
  stopRecording(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
  ) {
    return this.voice.stopRecording(slug, incidentId, req.user!.sub);
  }

  /** Ingest transcript segments as voice.segment timeline events. */
  @Post('segments')
  @HttpCode(201)
  segments(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: SegmentsBody,
    @Req() req: SessionRequest,
  ) {
    return this.voice.ingestSegments(
      slug,
      incidentId,
      body.segments ?? [],
      body.engine ?? '',
      req.user!.sub,
    );
  }

  /** Transcribe utterances via the (mock) STT adapter → voice.segment timeline events. */
  @Post('transcribe')
  @HttpCode(201)
  transcribe(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: TranscribeBody,
    @Req() req: SessionRequest,
  ) {
    return this.voice.transcribe(
      slug,
      incidentId,
      body.utterances ?? [],
      body.mode ?? 'batch',
      req.user!.sub,
    );
  }

  /** Which real adapters are on (2026-09-14): the browser decides from this
   * whether to connect an SFU and whether a stored recording can be
   * transcribed. No credential is ever in the answer. */
  @Get('capabilities')
  capabilities() {
    return this.voice.capabilities();
  }

  /**
   * Batch-transcribe a stored audio recording through the configured speech
   * engine (2026-09-14). 409 when no engine is configured; the audio routes
   * themselves exist only with VOICE_AUDIO_ENABLED=true, so with audio off
   * there is nothing to transcribe and this answers 404 for any id.
   */
  @Post('recordings/:recordingId/transcribe')
  @HttpCode(201)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  transcribeRecording(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('recordingId') recordingId: string,
    @Body() body: { speaker?: unknown; lang?: unknown } | undefined,
    @Req() req: SessionRequest,
  ) {
    const speaker =
      typeof body?.speaker === 'string' && body.speaker.trim()
        ? body.speaker.trim().slice(0, 80)
        : req.user!.sub;
    const lang =
      typeof body?.lang === 'string' && body.lang.trim() ? body.lang.trim().slice(0, 8) : undefined;
    return this.voice.transcribeRecording(
      slug,
      incidentId,
      recordingId,
      speaker,
      req.user!.sub,
      lang,
    );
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
  openStream(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
  ) {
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
