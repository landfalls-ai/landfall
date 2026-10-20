// voice-recording.controller.ts — the audio upload + playback REST surface
// (feature 051). Only registered when VOICE_AUDIO_ENABLED=true (voice.module.ts);
// when off these routes do not exist at all (FR-001). Same member-gated
// SessionAuthGuard + PoliciesGuard chain as VoiceController — actor is always
// the verified session subject.
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { type AudioChunkInput, VoiceRecordingService } from './voice-recording.service';

/** The minimal HTTP-response surface the chunk-fetch endpoint needs (mirrors ArtifactsController). */
interface HttpResponse {
  setHeader(name: string, value: string): void;
  status(code: number): HttpResponse;
  send(body: Buffer): void;
}

@Controller('o/:slug/incidents/:incidentId/voice')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class VoiceRecordingController {
  constructor(private readonly recordings: VoiceRecordingService) {}

  /**
   * Upload one audio chunk. `seq` is NOT accepted from the request — the
   * server allocates it (FR-005). Rate-limited well above what a 5-second
   * `MediaRecorder` timeslice produces (FR-011).
   */
  @Post('recordings/:recordingId/audio')
  @HttpCode(201)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  pushChunk(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('recordingId') recordingId: string,
    @Body() body: AudioChunkInput,
  ) {
    return this.recordings.pushChunk(slug, incidentId, recordingId, body);
  }

  /** List this incident's recordings (US2). No storage key/bucket/URL in the response. */
  @Get('recordings')
  listRecordings(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.recordings.listRecordings(slug, incidentId);
  }

  /** Fetch one chunk's bytes, proxied through the API — never a presigned URL (FR-013). */
  @Get('recordings/:recordingId/audio/:seq')
  async fetchChunk(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('recordingId') recordingId: string,
    @Param('seq', ParseIntPipe) seq: number,
    @Res() res: HttpResponse,
  ): Promise<void> {
    const chunk = await this.recordings.fetchChunk(slug, incidentId, recordingId, seq);
    res.setHeader('Content-Type', chunk.contentType);
    res.setHeader('Content-Length', String(chunk.size));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'inline');
    res.status(200).send(chunk.bytes);
  }
}
