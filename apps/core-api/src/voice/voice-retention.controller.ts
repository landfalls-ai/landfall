// voice-retention.controller.ts — retention administration (feature 051, US3).
// A SEPARATE controller from the member-gated VoiceRecordingController, so an
// admin-only operation is never one decorator away from a member-gated class.
// Only registered when VOICE_AUDIO_ENABLED=true (voice.module.ts).
import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { VoiceRetentionService } from './voice-retention.service';

interface SetRetentionBody {
  retentionDays?: number | null;
}

@Controller()
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class VoiceRetentionController {
  constructor(private readonly retention: VoiceRetentionService) {}

  @Get('o/:slug/voice/retention')
  getRetention(@Param('slug') slug: string) {
    return this.retention.getRetention(slug);
  }

  @Patch('o/:slug/voice/retention')
  setRetention(@Param('slug') slug: string, @Body() body: SetRetentionBody) {
    return this.retention.setRetention(slug, body?.retentionDays);
  }

  /** Expires one recording immediately — the SAME code path the scheduled sweep uses (FR-025). */
  @Post('o/:slug/incidents/:incidentId/voice/recordings/:recordingId/expire')
  @HttpCode(200)
  expireNow(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Param('recordingId') recordingId: string) {
    return this.retention.expireNow(slug, incidentId, recordingId);
  }
}
