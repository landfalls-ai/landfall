import { useState } from 'react';
import {
  getVoiceSummary,
  joinVoice,
  startRecording,
  stopRecording,
  type VoiceSummary,
} from '../../../api';

export interface VoiceController {
  joined: boolean;
  consent: boolean;
  recording: boolean;
  summary: VoiceSummary | null;
  message: string | null;
  setConsent: (v: boolean) => void;
  join: () => Promise<void>;
  startRec: () => Promise<void>;
  stopRec: () => Promise<void>;
  refresh: () => Promise<void>;
}

/**
 * Voice-room controls (feature 020): join the (simulated) media room,
 * consent-gate recording, refresh the read-only transcript summary.
 */
export function useVoice(slug: string, incident: string): VoiceController {
  const [joined, setJoined] = useState(false);
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [summary, setSummary] = useState<VoiceSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  return {
    joined,
    consent,
    recording,
    summary,
    message,
    setConsent,
    join: async () => {
      try {
        const t = await joinVoice(slug, incident);
        setJoined(true);
        setMessage(t.simulated ? 'Joined (simulated media room)' : 'Joined');
      } catch (e) {
        setMessage(`Join failed: ${(e as Error).message}`);
      }
    },
    startRec: async () => {
      try {
        await startRecording(slug, incident, consent);
        setRecording(true);
        setMessage('Recording started (consent recorded)');
      } catch {
        setMessage('Recording needs explicit consent');
      }
    },
    stopRec: async () => {
      try {
        await stopRecording(slug, incident);
      } finally {
        setRecording(false);
        setMessage('Recording stopped');
      }
    },
    refresh: async () => {
      try {
        setSummary(await getVoiceSummary(slug, incident));
      } catch {
        /* keep prior summary */
      }
    },
  };
}
