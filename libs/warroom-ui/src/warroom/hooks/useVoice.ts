import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  closeVoiceStream,
  getVoiceCapabilities,
  getVoiceSummary,
  joinVoiceRoom,
  openVoiceStream,
  pushAudioChunk,
  pushVoiceStreamChunk,
  startRecordingWithLedger,
  stopRecording,
  transcribeRecording,
  type VoiceCapabilities,
  type VoiceSummary,
} from '../../api/voice';
import { connectMediaRoom, type MediaRoomHandle } from '../voice/mediaRoom';
import {
  isBrowserSpeechAvailable,
  startBrowserSpeech,
  type BrowserSpeechHandle,
} from '../voice/browserSpeech';
import {
  isAudioCaptureAvailable,
  startAudioCapture,
  type AudioCaptureHandle,
} from '../voice/audioCapture';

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

export const voiceCapabilitiesKey = (slug: string, incident: string): [string, string, string] => [
  'voice-capabilities',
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
  /** Whether this browser can produce live captions itself (Web Speech API). */
  browserSpeech: boolean;
  /** The last recording this browser captured audio for, if any. */
  lastRecordingId: string | null;
  /** Ask the configured server engine to transcribe the last recording. */
  transcribeLast: () => Promise<void>;
}

export interface UseVoiceOptions {
  autoJoin?: boolean;
  /** The name the speaker's own captions and batch segments are attributed to. */
  speakerName?: string | null;
  /** BCP-47 tag for the browser's speech engine (defaults to the browser's language). */
  speechLang?: string;
}

/**
 * Voice-room controls (feature 020): join the media room, consent-gate
 * recording, and surface the transcript live.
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
 * state with no leave of any kind, real or otherwise.
 *
 * 2026-09-14, real voice. When the server's token is not simulated, joining
 * connects the browser to the SFU (audio in both directions, microphone
 * published, active speakers reported by the SFU itself). Recording, still
 * behind the consent checkbox, then does three real things: the browser's own
 * speech engine streams partials and finals into the room's stream endpoints
 * (live captions with no server engine and no credential); the microphone is
 * captured into the recording's audio chunk store when the server keeps
 * audio; and, where the browser has no speech engine, the stored recording
 * can be transcribed afterwards by the server's configured engine. On the
 * simulated path none of this runs, exactly as before.
 */
export function useVoice(
  slug: string,
  incident: string,
  options: UseVoiceOptions = {},
): VoiceController {
  const queryClient = useQueryClient();
  const [joined, setJoined] = useState(false);
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [mediaConnected, setMediaConnected] = useState(false);
  const [speakingIdentities, setSpeakingIdentities] = useState<string[]>([]);
  const [voiceParticipants, setVoiceParticipants] = useState<string[]>([]);
  const [micMuted, setMicMuted] = useState(false);
  const [lastRecordingId, setLastRecordingId] = useState<string | null>(null);
  const autoJoin = options.autoJoin ?? true;
  const left = useRef(false);
  const media = useRef<MediaRoomHandle | null>(null);
  const speech = useRef<BrowserSpeechHandle | null>(null);
  const capture = useRef<AudioCaptureHandle | null>(null);
  const streamSession = useRef<string | null>(null);
  const ownedTracks = useRef<MediaStreamTrack[]>([]);
  const connecting = useRef<Promise<MediaRoomHandle> | null>(null);
  const attemptRef = useRef<object | null>(null);
  const speakerName = useRef<string>(options.speakerName ?? '');
  speakerName.current = options.speakerName ?? speakerName.current;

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
          setMicMuted(false);
          setMessage(
            handle.microphoneError
              ? `In the voice room, listening only (no microphone: ${handle.microphoneError})`
              : 'In the voice room, audio live',
          );
        })
        .catch((e: unknown) => {
          if (attemptRef.current === attempt)
            setMessage(`In the room, but no audio: ${(e as Error).message}`);
        });
    }
    return 'In the voice room, connecting audio…';
  };

  // 2026-09-13 (operator directive: "joining a voice conversation should be
  // the default; I don't want to press the microphone and confirm dialogs"):
  // entering the incident joins the voice room. RECORDING stays behind the
  // explicit consent checkbox in the panel. An explicit Leave sets `left`,
  // and the effect does not re-join behind it. No one-shot ref guard:
  // React's StrictMode runs this effect twice in dev and the first run is
  // cancelled, so a guard that remembers the first run would leave the room
  // never joined (observed 2026-09-13).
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

  // Leaving the page leaves the SFU; the microphone must not outlive the room.
  useEffect(() => {
    return () => {
      speech.current?.stop();
      void capture.current?.stop();
      void disconnectMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopCapture = async (): Promise<void> => {
    speech.current?.stop();
    speech.current = null;
    const c = capture.current;
    capture.current = null;
    if (c) await c.stop().catch(() => undefined);
    for (const t of ownedTracks.current) t.stop();
    ownedTracks.current = [];
    const session = streamSession.current;
    streamSession.current = null;
    if (session) await closeVoiceStream(slug, incident, session).catch(() => undefined);
  };

  const doStopRecording = async (): Promise<void> => {
    try {
      await stopCapture();
      await stopRecording(slug, incident);
    } finally {
      setRecording(false);
    }
  };

  /** Everything a real recording does in the browser, once the server said yes. */
  const startCapture = async (recordingId: string | undefined): Promise<string[]> => {
    const notes: string[] = [];
    const startedAtMs = Date.now();
    const speaker = speakerName.current || 'me';
    if (isBrowserSpeechAvailable()) {
      try {
        const { sessionId } = await openVoiceStream(slug, incident);
        streamSession.current = sessionId;
        speech.current = startBrowserSpeech({
          idPrefix: `${speaker.replace(/[^A-Za-z0-9_-]/g, '')}-${startedAtMs}`,
          startedAtMs,
          lang: options.speechLang,
          onChunk: (c) => {
            void pushVoiceStreamChunk(slug, incident, sessionId, { ...c, speaker }).catch(
              () => undefined,
            );
          },
          onError: (m) => setMessage(`Live captions stopped: ${m}`),
        });
        notes.push('live captions from this browser');
      } catch (e) {
        notes.push(`no live captions (${(e as Error).message})`);
      }
    } else {
      notes.push('this browser has no speech engine; the recording can be transcribed after');
    }
    // The SFU's published microphone when audio is live; otherwise ask the
    // browser for one directly, so a recording keeps audio even where the
    // media room is simulated.
    let track = media.current?.microphoneTrack() ?? null;
    if (recordingId && !track && isAudioCaptureAvailable()) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        track = stream.getAudioTracks()[0] ?? null;
        ownedTracks.current.push(...stream.getTracks());
      } catch (e) {
        notes.push(`no microphone (${(e as Error).message})`);
      }
    }
    if (recordingId && track && isAudioCaptureAvailable()) {
      capture.current = startAudioCapture({
        track,
        onChunk: async (blob, contentType) => {
          const buf = new Uint8Array(await blob.arrayBuffer());
          let bin = '';
          for (let i = 0; i < buf.length; i += 0x8000)
            bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
          await pushAudioChunk(slug, incident, recordingId, contentType, btoa(bin));
        },
        onError: (m) => setMessage(`Audio capture stopped: ${m}`),
      });
      if (capture.current) notes.push('audio kept');
    }
    return notes;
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
    startRec: async () => {
      let started: { recordingId?: string };
      try {
        started = await startRecordingWithLedger(slug, incident, consent);
      } catch (e) {
        // The server's own reason: consent missing, a recording already
        // active, or anything else; never one fixed guess.
        setMessage(`Could not start recording: ${(e as Error).message || 'unknown error'}`);
        return;
      }
      setRecording(true);
      if (started.recordingId) setLastRecordingId(started.recordingId);
      const notes = await startCapture(started.recordingId);
      setMessage(
        `Recording started (consent recorded)${notes.length ? `: ${notes.join(', ')}` : ''}`,
      );
    },
    stopRec: async () => {
      await doStopRecording();
      setMessage('Recording stopped');
    },
    leave: async () => {
      if (recording) await doStopRecording();
      left.current = true;
      await disconnectMedia();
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
    capabilities: capabilities ?? null,
    mediaConnected,
    speakingIdentities,
    voiceParticipants,
    micMuted,
    toggleMic: async () => {
      const m = media.current;
      if (!m) return;
      const next = !micMuted;
      await m.setMicrophoneEnabled(!next);
      setMicMuted(next);
    },
    browserSpeech: isBrowserSpeechAvailable(),
    lastRecordingId,
    transcribeLast: async () => {
      if (!lastRecordingId) return;
      try {
        const r = await transcribeRecording(
          slug,
          incident,
          lastRecordingId,
          speakerName.current || 'me',
        );
        setMessage(
          `Transcribed with ${r.engine}: ${r.appended} segment${r.appended === 1 ? '' : 's'}`,
        );
        await queryClient.invalidateQueries({ queryKey: voiceSummaryKey(slug, incident) });
      } catch (e) {
        setMessage(`Transcription failed: ${(e as Error).message}`);
      }
    },
  };
}
