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

export async function joinVoice(
  slug: string,
  incident: string,
): Promise<{ simulated: boolean }> {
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
