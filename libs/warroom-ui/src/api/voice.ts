// War-room voice: join the (simulated or real) media room, and tell the
// server when to start/stop recording the whole room for later,
// post-conversation transcription. 2026-09-19: recording is automatic (no
// consent step — see `libs/voice/src/media.ts`'s ACCEPTED DEVIATION note)
// and there is no live transcript UI, so the old `joinVoice`/
// `getVoiceSummary`/streaming-caption endpoints this file used to wrap
// (`openVoiceStream`/`pushVoiceStreamChunk`/`closeVoiceStream`) have no
// frontend caller any more and were removed here; the backend routes
// themselves are untouched. Same day: audio capture moved server-side
// (a LiveKit Egress job mixing every participant, not one browser's
// MediaRecorder), so this file no longer uploads audio chunks either — see
// `pushAudioChunk`'s removal note where it used to be defined.
import { fetchJson, fetchResponse, fetchVoid, incidentPath } from './client';

export async function stopRecording(slug: string, incident: string): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/voice/recording/stop`, { method: 'POST' });
}

export interface VoiceRoomToken {
  room: string;
  identity: string;
  token: string;
  url: string;
  expiresAt: string;
  simulated: boolean;
}

export async function joinVoiceRoom(slug: string, incident: string): Promise<VoiceRoomToken> {
  return fetchJson(`${incidentPath(slug, incident)}/voice/token`, { method: 'POST' });
}

export interface VoiceCapabilities {
  media: string;
  simulatedMedia: boolean;
  speechEngine: string | null;
}

export async function getVoiceCapabilities(
  slug: string,
  incident: string,
): Promise<VoiceCapabilities> {
  return fetchJson(`${incidentPath(slug, incident)}/voice/capabilities`);
}

export interface RecordingStarted {
  recording?: boolean;
  recordingId?: string;
  /** True when THIS call lost a start race to another browser already in the
   * room — the recordingId is still real and shared with the winner. */
  alreadyActive?: boolean;
}

/**
 * 2026-09-19: recording auto-starts once 2+ people are in the voice room, so
 * every connected browser can race to call this at once. A 409
 * `recording_already_active` is NOT surfaced as a failure — the server
 * includes the winning `recordingId` in the body, and every loser adopts it
 * so the whole room converges on one recording rather than the caller
 * treating a race it lost as the feature being broken.
 */
export async function startRecordingWithLedger(
  slug: string,
  incident: string,
): Promise<RecordingStarted> {
  const res = await fetchResponse(`${incidentPath(slug, incident)}/voice/recording/start`, { method: 'POST' });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    recordingId?: string;
    recording?: boolean;
  };
  if (res.ok) return body as RecordingStarted;
  if (res.status === 409 && body.error === 'recording_already_active' && body.recordingId) {
    return { recording: true, recordingId: body.recordingId, alreadyActive: true };
  }
  throw new Error(body.message || body.error || `recording/start failed: ${res.status}`);
}

// pushAudioChunk (uploading a browser's own MediaRecorder chunks) was removed
// 2026-09-19: audio capture is now a server-side LiveKit Egress job mixing
// every participant, so no browser uploads audio bytes any more. The
// backend route (`voice/recordings/:id/audio`) is untouched — see
// `apps/core-api/src/voice/voice-recording.controller.ts`.

export async function transcribeRecording(
  slug: string,
  incident: string,
  recordingId: string,
  speaker: string,
): Promise<{ engine: string; appended: number; bytes: number }> {
  return fetchJson(
    `${incidentPath(slug, incident)}/voice/recordings/${encodeURIComponent(recordingId)}/transcribe`,
    { method: 'POST', body: { speaker } },
  );
}
