// War-room voice (feature 020): simulated media room join, consent-gated
// recording, and the read-only transcript summary.
import { fetchJson, fetchVoid, incidentPath } from './client';

export interface VoiceSummary {
  segmentCount: number;
  totalTalkMs: number;
  languages: string[];
  speakers: Array<{ speaker: string; utterances: number; talkMs?: number }>;
  digest: string[];
}

export async function joinVoice(slug: string, incident: string): Promise<{ simulated: boolean }> {
  return fetchJson(`${incidentPath(slug, incident)}/voice/token`, { method: 'POST' });
}

export async function startRecording(
  slug: string,
  incident: string,
  consent: boolean,
): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/voice/recording/start`, {
    method: 'POST',
    body: { consent },
  });
}

export async function stopRecording(slug: string, incident: string): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/voice/recording/stop`, { method: 'POST' });
}

export async function getVoiceSummary(slug: string, incident: string): Promise<VoiceSummary> {
  return fetchJson(`${incidentPath(slug, incident)}/voice/summary`);
}

// ---------------------------------------------------------------------------
// 2026-09-14: real voice. The token carries what the browser needs to reach
// the SFU; the stream endpoints take the browser's own speech results; the
// audio route takes MediaRecorder chunks; transcribe asks the configured
// server engine to turn a stored recording into segments.
// ---------------------------------------------------------------------------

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
}

export async function startRecordingWithLedger(
  slug: string,
  incident: string,
  consent: boolean,
): Promise<RecordingStarted> {
  return fetchJson(`${incidentPath(slug, incident)}/voice/recording/start`, {
    method: 'POST',
    body: { consent },
  });
}

export async function openVoiceStream(
  slug: string,
  incident: string,
): Promise<{ sessionId: string }> {
  return fetchJson(`${incidentPath(slug, incident)}/voice/stream/open`, { method: 'POST' });
}

export interface VoiceStreamChunk {
  utteranceId: string;
  revision: number;
  speaker: string;
  startMs: number;
  endMs: number;
  text: string;
  isFinal: boolean;
  lang?: string;
  confidence?: number;
}

export async function pushVoiceStreamChunk(
  slug: string,
  incident: string,
  sessionId: string,
  chunk: VoiceStreamChunk,
): Promise<void> {
  await fetchVoid(
    `${incidentPath(slug, incident)}/voice/stream/${encodeURIComponent(sessionId)}/chunk`,
    {
      method: 'POST',
      body: chunk,
    },
  );
}

export async function closeVoiceStream(
  slug: string,
  incident: string,
  sessionId: string,
): Promise<void> {
  await fetchVoid(
    `${incidentPath(slug, incident)}/voice/stream/${encodeURIComponent(sessionId)}/close`,
    {
      method: 'POST',
      body: {},
    },
  );
}

export async function pushAudioChunk(
  slug: string,
  incident: string,
  recordingId: string,
  contentType: string,
  dataBase64: string,
): Promise<void> {
  await fetchVoid(
    `${incidentPath(slug, incident)}/voice/recordings/${encodeURIComponent(recordingId)}/audio`,
    { method: 'POST', body: { contentType, dataBase64 } },
  );
}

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
