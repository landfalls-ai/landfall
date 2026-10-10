import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  getVoiceCapabilities,
  joinVoiceRoom,
  startRecordingWithLedger,
  stopRecording,
  transcribeRecording,
  type VoiceCapabilities,
} from '../../api/voice';
import { connectMediaRoom, type MediaRoomHandle } from '../voice/mediaRoom';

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

// Kept as plain key builders (not tied to a query this hook runs itself) —
// useLiveRoom's socket handler pushes `voice.partial` revisions and
// invalidates on `voice.segment` through these same keys.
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
 * 2026-09-19: nothing produces a `voice.partial` broadcast by default any
 * more (no live captions — see the header comment below), so this stays
 * `null` in practice; kept only as a fallback speaker hint for whatever
 * still emits one.
 */
export const voicePartialKey = (slug: string, incident: string): [string, string, string] => [
  'voice-partial',
  slug,
  incident,
];

export const voiceCapabilitiesKey = (slug: string, incident: string): [string, string, string] => [
  'voice-capabilities',
  slug,
  incident,
];

export interface VoiceController {
  joined: boolean;
  message: string | null;
  /** Live, still-being-spoken transcription hypothesis — untrusted, ephemeral,
   * and normally absent (see the module header comment). */
  partial: VoicePartial | null;
  /** Click the mic: joins the voice conversation if not yet in it, otherwise
   * toggles this viewer's own mute. No dialog either way. */
  onMicClick: () => Promise<void>;
  join: () => Promise<boolean>;
  // ---- 2026-09-14: real voice ---------------------------------------------
  /** What the server has configured: simulated vs a real SFU, and whether a
   * speech engine can transcribe a stored recording. */
  capabilities: VoiceCapabilities | null;
  /** True while audio actually flows through an SFU (never on the simulated path). */
  mediaConnected: boolean;
  /** Human actor ids the SFU currently hears speaking (identity = actor id). */
  speakingIdentities: string[];
  /** Everyone in the SFU room right now, this viewer included (actor ids). */
  voiceParticipants: string[];
  micMuted: boolean;
  toggleMic: () => Promise<void>;
  /** A background recording of the WHOLE room is currently active. Automatic
   * (see the module header comment) — there is no user-facing control for it. */
  recording: boolean;
}

export interface UseVoiceOptions {
  autoJoin?: boolean;
  /** The name any eventual batch transcript is attributed to. */
  speakerName?: string | null;
}

/**
 * Voice-room controls: join the media room and surface who's in it and who's
 * speaking. No modal, no join confirmation, no consent checkbox.
 *
 * 2026-09-19 (operator directive, `specs/20260919-voice-passive-presence/`):
 * voice exists to connect humans during an incident, not to transcribe them —
 * clicking the mic (`onMicClick`) joins immediately, and the ONLY UI it drives
 * is "who's connected" + "who's speaking" (rendered by CrewFilter from
 * `voiceParticipants`/`speakingIdentities`). Speech-to-text is a secondary,
 * fully background feature: once two or more people are in the room, this
 * hook tells the server to start recording; when the room drops back below
 * two people (or this browser leaves), it tells the server to stop, and the
 * finished recording is handed to the batch speech engine, best-effort, for
 * later analysis. None of this blocks joining, is user-visible, or requires
 * a consent step — see `libs/voice/src/media.ts`'s ACCEPTED DEVIATION note
 * for why the previous per-call consent gate (GR-002) was removed.
 *
 * 2026-09-19, all-participants recording: the actual audio capture is a
 * server-side LiveKit Room Composite Egress job mixing every published
 * microphone in the room (`apps/core-api/src/voice/voice-recording.service.ts`)
 * — this hook only tells the server WHEN to start/stop it. It used to also
 * run a browser MediaRecorder and upload chunks (whichever browser won the
 * start race captured ITS OWN mic only); that path is gone, because it could
 * never record more than one participant.
 *
 * #1050: the CALLER decides how long this hook lives (WarRoomPage /
 * IncidentPage, not a modal) so navigating within the incident never tears
 * down the connection or silently abandons an in-flight recording.
 *
 * 2026-09-14, real voice. When the server's token is not simulated, joining
 * connects the browser to the SFU (incoming audio and active speakers reported
 * by the SFU itself). The microphone is published only after the viewer clicks it.
 */
export function useVoice(
  slug: string,
  incident: string,
  options: UseVoiceOptions = {},
): VoiceController {
  const [joined, setJoined] = useState(false);
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [mediaConnected, setMediaConnected] = useState(false);
  const [speakingIdentities, setSpeakingIdentities] = useState<string[]>([]);
  const [voiceParticipants, setVoiceParticipants] = useState<string[]>([]);
  const [micMuted, setMicMuted] = useState(true);
  const autoJoin = options.autoJoin ?? true;
  const left = useRef(false);
  const media = useRef<MediaRoomHandle | null>(null);
  const simulatedRef = useRef(false);
  const connecting = useRef<Promise<MediaRoomHandle> | null>(null);
  const attemptRef = useRef<object | null>(null);
  const speakerName = useRef<string>(options.speakerName ?? '');
  speakerName.current = options.speakerName ?? speakerName.current;
  // Mirrors of state read from the unmount cleanup, whose closure otherwise
  // only ever sees mount-time values.
  const recordingRef = useRef(false);
  const lastRecordingIdRef = useRef<string | null>(null);
  const startingRecording = useRef(false);
  const participantsCountRef = useRef(0);
  participantsCountRef.current = voiceParticipants.length;

  const { data: capabilities } = useQuery({
    queryKey: voiceCapabilitiesKey(slug, incident),
    queryFn: () => getVoiceCapabilities(slug, incident),
    enabled: Boolean(slug && incident),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const disconnectMedia = async (): Promise<void> => {
    const m = media.current;
    media.current = null;
    attemptRef.current = null;
    setMediaConnected(false);
    setSpeakingIdentities([]);
    setVoiceParticipants([]);
    if (m) await m.disconnect().catch(() => undefined);
  };

  /** Tells the server to start recording the whole room (LiveKit Egress)
   * once it has 2+ people. Never blocks or surfaces anything to the UI —
   * best-effort, secondary. Every connected browser races to call this the
   * moment it sees 2+ participants; the server's 409 `recording_already_active`
   * (with the winning `recordingId`) is not a failure — every browser adopts
   * it, so whichever one is still around when the room drops below 2 can
   * correctly tell the server to stop. */
  const startBackgroundRecording = async (): Promise<void> => {
    if (startingRecording.current) return;
    startingRecording.current = true;
    try {
      const started = await startRecordingWithLedger(slug, incident);
      recordingRef.current = true;
      lastRecordingIdRef.current = started.recordingId ?? null;
      setRecording(true);
    } catch {
      // No engine configured, or a transient failure — voice itself is
      // unaffected either way.
    } finally {
      startingRecording.current = false;
    }
  };

  /** Tells the server to stop recording and, best-effort, hands the result
   * to the speech engine for later analysis (2026-09-19: the secondary,
   * post-conversation half of voice — never awaited by a caller). */
  const stopBackgroundRecording = async (): Promise<void> => {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    const recId = lastRecordingIdRef.current;
    lastRecordingIdRef.current = null;
    setRecording(false);
    try {
      await stopRecording(slug, incident);
    } catch {
      /* best effort */
    }
    if (recId) {
      void transcribeRecording(slug, incident, recId, speakerName.current || 'me').catch(() => undefined);
    }
  };

  // Once 2+ people are in the voice room, quietly start the server-side
  // recording; once it drops back below 2, stop and hand it off to be
  // transcribed. Re-runs on `recording` too so it settles rather than
  // double-firing while the async start/stop above is in flight.
  useEffect(() => {
    if (!joined) return;
    if (voiceParticipants.length >= 2 && !recording) void startBackgroundRecording();
    else if (voiceParticipants.length < 2 && recording) void stopBackgroundRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, voiceParticipants.length, recording]);

  /** Join: mint the token; that alone makes the viewer a member of the voice
   * room. On a real SFU token the audio connection then proceeds in the
   * background and reports through `mediaConnected` and `message`, so a slow
   * or failing media path never blocks the join itself.
   *
   * One connection at a time: React StrictMode runs the join effect twice in
   * dev, and two connections under one identity make the SFU evict the first,
   * whose disconnect must not wipe the second's state (observed 2026-09-14). */
  const connect = async (): Promise<string> => {
    const t = await joinVoiceRoom(slug, incident);
    simulatedRef.current = t.simulated;
    if (t.simulated) {
      await disconnectMedia();
      return 'In the voice room (simulated media room)';
    }
    if (media.current) return 'In the voice room';
    if (!connecting.current) {
      const attempt = {};
      attemptRef.current = attempt;
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('the media server did not answer in 20 s')), 20_000),
      );
      connecting.current = Promise.race([
        connectMediaRoom({
          url: t.url,
          token: t.token,
          onSpeakers: (ids) => {
            if (attemptRef.current === attempt) setSpeakingIdentities(ids);
          },
          onParticipants: (ids) => {
            if (attemptRef.current === attempt) setVoiceParticipants(ids);
          },
          onDisconnected: () => {
            if (attemptRef.current !== attempt) return;
            media.current = null;
            setMediaConnected(false);
            setMessage('Audio disconnected from the media server');
          },
        }),
        timeout,
      ]).finally(() => {
        connecting.current = null;
      });
      void connecting.current
        .then((handle) => {
          if (attemptRef.current !== attempt) {
            void handle.disconnect();
            return;
          }
          media.current = handle;
          setMediaConnected(true);
          // Joined listening: the microphone opens on the viewer's click.
          setMicMuted(true);
          setMessage('In the voice room, listening · click the microphone to talk');
        })
        .catch((e: unknown) => {
          if (attemptRef.current === attempt)
            setMessage(`In the room, but no audio: ${(e as Error).message}`);
        });
    }
    return 'In the voice room, connecting audio…';
  };

  // Entering the incident joins the voice room LISTENING (2026-10-10: the
  // microphone is never opened on entry; it opens when the viewer clicks it).
  // No confirm dialog (2026-09-13
  // operator directive, sharpened 2026-09-19: there is no dialog at all any
  // more). An explicit leave (unmounting) sets `left`, and the effect does not
  // re-join behind it. No one-shot ref guard: React's StrictMode runs this
  // effect twice in dev and the first run is cancelled, so a guard that
  // remembers the first run would leave the room never joined (observed
  // 2026-09-13).
  useEffect(() => {
    if (!autoJoin || !slug || !incident || left.current) return;
    let cancelled = false;
    void connect()
      .then((msg) => {
        if (cancelled) return;
        setJoined(true);
        setMessage(msg);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setMessage(`Could not join the voice room: ${(e as Error).message}`);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoJoin, slug, incident]);

  // Leaving the page leaves the SFU. If this browser was recording and looks
  // like the last one here, also tell the server to stop the (server-side)
  // recording and hand it off for transcription — best-effort; see the
  // module header comment on the inherent race when the last two
  // participants disconnect at once.
  useEffect(() => {
    return () => {
      void disconnectMedia();
      if (recordingRef.current && participantsCountRef.current <= 1) {
        const recId = lastRecordingIdRef.current;
        void stopRecording(slug, incident).catch(() => undefined);
        if (recId) void transcribeRecording(slug, incident, recId, speakerName.current || 'me').catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Mute or unmute. Unmuting is the first time the browser asks for the
   * microphone; a refusal leaves the person muted and says why. */
  const toggleMic = async (): Promise<void> => {
    const m = media.current;
    if (!m) {
      // Simulated media has no device to open; the flag alone is the state.
      if (simulatedRef.current) setMicMuted((v) => !v);
      return;
    }
    const unmute = micMuted;
    try {
      await m.setMicrophoneEnabled(unmute);
      setMicMuted(!unmute);
      if (unmute) setMessage('In the voice room, microphone on');
    } catch (e) {
      setMessage(`Microphone unavailable: ${(e as Error).message}`);
    }
  };

  const { data: partial } = useQuery<VoicePartial | null>({
    queryKey: voicePartialKey(slug, incident),
    queryFn: () => null,
    enabled: false,
    initialData: null,
    staleTime: Infinity,
  });

  return {
    joined,
    message,
    partial: partial ?? null,
    join: async () => {
      try {
        const msg = await connect();
        left.current = false;
        setJoined(true);
        setMessage(msg);
        return true;
      } catch (e) {
        setMessage(`Join failed: ${(e as Error).message}`);
        return false;
      }
    },
    onMicClick: async () => {
      if (!joined) {
        await connect()
          .then((msg) => {
            left.current = false;
            setJoined(true);
            setMessage(msg);
          })
          .catch((e: unknown) => setMessage(`Could not join the voice room: ${(e as Error).message}`));
        return;
      }
      await toggleMic();
    },
    capabilities: capabilities ?? null,
    mediaConnected,
    speakingIdentities,
    voiceParticipants,
    micMuted,
    toggleMic,
    recording,
  };
}
