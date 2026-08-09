import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getVoiceSummary,
  joinVoice,
  startRecording,
  stopRecording,
  type VoiceSummary,
} from '../../../api';

// Local type rather than importing @landfall/voice — mirrors every other file
// under features/warroom/api (apps/web never imports server-side `@landfall/*`
// packages; see apps/web/src/widgets/types.ts's header for why). Shape mirrors
// libs/voice/src/types.ts's VoicePartial + the `engine` field
// realtime.publisher.ts adds on broadcast.
export interface VoicePartial {
  utteranceId: string;
  revision: number;
  speaker: string;
  startMs: number;
  endMs: number;
  text: string;
  lang: string;
  confidence?: number;
  engine: string;
}

export const voiceSummaryKey = (slug: string, incident: string): [string, string, string] => [
  'voice-summary',
  slug,
  incident,
];

/**
 * #1030: the latest ephemeral `voice.partial` broadcast (feature 048),
 * pushed here by `useLiveRoom`'s socket handler via `setQueryData` — this
 * hook never fetches it, only reads whatever was last pushed. `null` once a
 * partial's utterance finalizes into a `voice.segment` (useLiveRoom clears it).
 */
export const voicePartialKey = (slug: string, incident: string): [string, string, string] => [
  'voice-partial',
  slug,
  incident,
];

export interface VoiceController {
  joined: boolean;
  consent: boolean;
  recording: boolean;
  summary: VoiceSummary | null;
  /** Live, still-being-spoken transcription hypothesis — untrusted, ephemeral. */
  partial: VoicePartial | null;
  message: string | null;
  setConsent: (v: boolean) => void;
  join: () => Promise<void>;
  startRec: () => Promise<void>;
  stopRec: () => Promise<void>;
  refresh: () => Promise<void>;
}

/**
 * Voice-room controls (feature 020): join the (simulated) media room,
 * consent-gate recording, and surface the transcript live.
 *
 * #1030: this used to hold `summary` in local state, refetched ONLY on an
 * explicit "Refresh transcript" click — so a finalized `voice.segment` or an
 * in-progress `voice.partial` never appeared until someone thought to press
 * it. `summary` is now a query `useLiveRoom` invalidates the instant a
 * `voice.segment` lands on this incident's socket, and `partial` reads the
 * live cache `useLiveRoom` pushes `voice.partial` revisions into — both ride
 * the SAME realtime connection the rest of the war room already uses, no
 * second socket.
 */
export function useVoice(slug: string, incident: string): VoiceController {
  const queryClient = useQueryClient();
  const [joined, setJoined] = useState(false);
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const { data: summary } = useQuery({
    queryKey: voiceSummaryKey(slug, incident),
    queryFn: () => getVoiceSummary(slug, incident),
    enabled: joined,
  });
  const { data: partial } = useQuery<VoicePartial | null>({
    queryKey: voicePartialKey(slug, incident),
    queryFn: () => null,
    enabled: false,
    initialData: null,
    staleTime: Infinity,
  });

  return {
    joined,
    consent,
    recording,
    summary: summary ?? null,
    partial: partial ?? null,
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
        await queryClient.invalidateQueries({ queryKey: voiceSummaryKey(slug, incident) });
      } catch {
        /* keep prior summary */
      }
    },
  };
}
