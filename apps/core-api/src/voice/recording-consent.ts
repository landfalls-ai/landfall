// recording-consent.ts — the feature 020b consent gate, re-derived from the
// incident timeline on every call (never held in memory), shared by
// VoiceService (the transcript/streaming paths) and VoiceRecordingService
// (feature 051's audio capture path) so the logic exists in exactly one
// place. Optionally also requires the currently active recording's id to
// equal a specific `recordingId` (FR-004) — additive, so every existing
// caller that omits it keeps its original "is anything active" behaviour.
import { VOICE_EVENT_TYPES } from '@landfall/voice';
import { IncidentsService } from '../incidents/incidents.service';

export async function isRecordingActive(
  incidents: IncidentsService,
  slug: string,
  incidentId: string,
  recordingId?: string,
): Promise<boolean> {
  const tl = await incidents.getTimeline(slug, incidentId);
  let active = false;
  let activeId: string | undefined;
  for (const e of tl) {
    if (e.type === VOICE_EVENT_TYPES.RECORDING_STARTED) {
      active = true;
      const payload = e.payload as Record<string, unknown> | undefined;
      activeId = typeof payload?.recordingId === 'string' ? payload.recordingId : undefined;
    } else if (e.type === VOICE_EVENT_TYPES.RECORDING_STOPPED) {
      active = false;
      activeId = undefined;
    }
  }
  if (!active) return false;
  if (recordingId !== undefined) return activeId === recordingId;
  return true;
}
