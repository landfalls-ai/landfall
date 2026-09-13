import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getVoiceSummary, joinVoice, startRecording, stopRecording, type VoiceSummary } from '../../api/voice';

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
  /** Resolves `true` on a successful join, `false` on failure — callers (the
   * modal) use this to decide whether to close, rather than re-reading
   * `joined` right after the await, which would still see the pre-click,
   * stale render value (#1050). */
  join: () => Promise<boolean>;
  startRec: () => Promise<void>;
  stopRec: () => Promise<void>;
  /** #1050: a REAL leave, distinct from just closing the dialog — stops an
   * active recording first (that IS server-persisted state, unlike joining
   * itself; see the header comment below), then clears local join state. */
  leave: () => Promise<void>;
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
 *
 * #1050: the CALLER now decides how long this hook lives (WarRoomPage, not
 * VoicePanel) — it used to be called from inside the modal itself, so
 * closing the dialog unmounted it and silently discarded `joined`/`recording`
 * state with no leave of any kind, real or otherwise. `joined` itself has no
 * server-side counterpart to leave from (POST .../voice/token is a stateless
 * simulated-token mint, unlike recording start/stop which appends real
 * voice.recording_started/_stopped timeline events) — so `leave()` is honest
 * about what it actually does: stop a real, server-persisted recording if one
 * is active, then clear the local join flag. Nothing here pretends to call a
 * "leave" endpoint that doesn't exist for state that isn't persisted.
 */
export function useVoice(slug: string, incident: string, options: { autoJoin?: boolean } = {}): VoiceController {
  const queryClient = useQueryClient();
  const [joined, setJoined] = useState(false);
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const autoJoin = options.autoJoin ?? true;
  const left = useRef(false);

  // 2026-09-13 (operator directive: "joining a voice conversation should be
  // the default; I don't want to press the microphone and confirm dialogs"):
  // entering the incident joins the voice room. Joining is a stateless
  // simulated-token mint today, so this costs one request and nothing else;
  // RECORDING stays behind the explicit consent checkbox in the panel. An
  // explicit Leave sets `left`, and the effect does not re-join behind it.
  // No one-shot ref guard: React's StrictMode runs this effect twice in dev
  // and the first run is cancelled, so a guard that remembers the first run
  // would leave the room never joined (observed 2026-09-13).
  useEffect(() => {
    if (!autoJoin || !slug || !incident || left.current) return;
    let cancelled = false;
    void joinVoice(slug, incident)
      .then((t) => {
        if (cancelled) return;
        setJoined(true);
        setMessage(t.simulated ? 'In the voice room (simulated media room)' : 'In the voice room');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setMessage(`Could not join the voice room: ${(e as Error).message}`);
      });
    return () => {
      cancelled = true;
    };
  }, [autoJoin, slug, incident]);

  const doStopRecording = async (): Promise<void> => {
    try {
      await stopRecording(slug, incident);
    } finally {
      setRecording(false);
    }
  };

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
        left.current = false;
        setJoined(true);
        setMessage(t.simulated ? 'Joined (simulated media room)' : 'Joined');
        return true;
      } catch (e) {
        setMessage(`Join failed: ${(e as Error).message}`);
        return false;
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
      await doStopRecording();
      setMessage('Recording stopped');
    },
    leave: async () => {
      if (recording) await doStopRecording();
      left.current = true;
      setJoined(false);
      setMessage('Left the voice room');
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
