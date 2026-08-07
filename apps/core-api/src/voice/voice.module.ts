// voice.module.ts — war-room voice module (feature 020b; streaming lifecycle
// added by feature 048; audio recording egress + retention added by feature
// 051). `VoiceModule` itself stays UNCONDITIONALLY registered (the transcript
// routes are unaffected by VOICE_AUDIO_ENABLED) — a computed `controllers`
// array on this static `@Module` decorator registers the audio + retention-
// admin controllers ONLY when the flag is on, so the routes do not exist at
// all when it is off (FR-001; the posture `SelfMonitoringModule.register()`
// documents: no handler to reach, no body to parse, no guard to get wrong).
// This is read directly from `process.env` (not AppConfigService) because
// module metadata is computed before the DI container — and therefore
// AppConfigService — exists.
import { Module, type Type } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ObjectStoreModule } from '../object-store/object-store.module';
import { VoiceController } from './voice.controller';
import { VoiceService } from './voice.service';
import { VoiceRecordingController } from './voice-recording.controller';
import { VoiceRecordingService } from './voice-recording.service';
import { VoiceRetentionController } from './voice-retention.controller';
import { VoiceRetentionService } from './voice-retention.service';

const AUDIO_ENABLED = process.env.VOICE_AUDIO_ENABLED === 'true';

const audioControllers: Type<unknown>[] = AUDIO_ENABLED ? [VoiceRecordingController, VoiceRetentionController] : [];

@Module({
  imports: [IncidentsModule, ObjectStoreModule, ScheduleModule.forRoot()],
  controllers: [VoiceController, ...audioControllers],
  providers: [VoiceService, VoiceRecordingService, VoiceRetentionService, SessionAuthGuard],
})
export class VoiceModule {}
