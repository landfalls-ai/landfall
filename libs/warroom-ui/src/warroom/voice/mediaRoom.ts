// mediaRoom.ts — the browser half of the real media transport (2026-09-14).
// Connects to the SFU with the token core-api signed, publishes the
// microphone, plays every other participant's audio, and reports who the SFU
// hears speaking. `livekit-client` is imported lazily so nothing under test
// (and nothing on the simulated path) ever loads a WebRTC stack.
//
// Identity is the human's actor id (core-api signs the token with
// `req.user.sub`), so the SFU's active-speaker list maps straight onto the
// roster with no name matching.

export interface MediaRoomHandle {
  /** Stop publishing and leave the SFU room. Idempotent. */
  disconnect: () => Promise<void>;
  /** Set when the room connected but the microphone could not be published
   * (denied, absent, or slow): the viewer hears the room and is not heard. */
  microphoneError?: string;
  setMicrophoneEnabled: (on: boolean) => Promise<void>;
  /** The local microphone's MediaStreamTrack, for capture (recording / speech). */
  microphoneTrack: () => MediaStreamTrack | null;
}

export interface ConnectMediaRoomOptions {
  url: string;
  token: string;
  /** Called with the identities the SFU currently hears speaking. */
  onSpeakers: (identities: string[]) => void;
  /** Called with every identity in the SFU room (the local one included)
   * whenever someone joins or leaves. */
  onParticipants?: (identities: string[]) => void;
  onDisconnected?: (reason?: string) => void;
}

export async function connectMediaRoom(opts: ConnectMediaRoomOptions): Promise<MediaRoomHandle> {
  const lk = await import('livekit-client');
  // The SDK logs every connection-state change and signaling attempt at
  // `info`, so a healthy join wrote several console lines and a failing one
  // about twenty. Warnings and errors still come through; failures also reach
  // the viewer through `onDisconnected` and the join's own message.
  lk.setLogLevel('warn');
  const room = new lk.Room({ adaptiveStream: false, dynacast: false });
  const attached = new Set<HTMLMediaElement>();
  room.on(lk.RoomEvent.TrackSubscribed, (track) => {
    if (track.kind !== lk.Track.Kind.Audio) return;
    const el = track.attach();
    el.setAttribute('data-landfall-voice', '1');
    document.body.appendChild(el);
    attached.add(el);
  });
  room.on(lk.RoomEvent.TrackUnsubscribed, (track) => {
    for (const el of track.detach()) {
      el.remove();
      attached.delete(el);
    }
  });
  const reportParticipants = () => {
    const ids = [
      room.localParticipant.identity,
      ...[...room.remoteParticipants.values()].map((p) => p.identity),
    ];
    opts.onParticipants?.(ids.filter((id) => Boolean(id)));
  };
  room.on(lk.RoomEvent.ParticipantConnected, reportParticipants);
  room.on(lk.RoomEvent.ParticipantDisconnected, reportParticipants);
  room.on(lk.RoomEvent.Connected, reportParticipants);
  room.on(lk.RoomEvent.ActiveSpeakersChanged, (speakers) => {
    opts.onSpeakers(speakers.map((p) => p.identity));
  });
  room.on(lk.RoomEvent.Disconnected, (reason) => {
    opts.onSpeakers([]);
    opts.onParticipants?.([]);
    opts.onDisconnected?.(reason === undefined ? undefined : String(reason));
  });
  await room.connect(opts.url, opts.token);
  reportParticipants();
  // The room is live once connected. The microphone is a second step with its
  // own failure: a denied or missing device must leave the person listening,
  // not out of the room (2026-09-14).
  let microphoneError: string | undefined;
  try {
    await Promise.race([
      room.localParticipant.setMicrophoneEnabled(true),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('the microphone did not answer in 8 s')), 8000),
      ),
    ]);
  } catch (e) {
    microphoneError = (e as Error).message || 'microphone unavailable';
  }
  return {
    microphoneError,
    disconnect: async () => {
      for (const el of attached) el.remove();
      attached.clear();
      await room.disconnect();
    },
    setMicrophoneEnabled: async (on) => {
      await room.localParticipant.setMicrophoneEnabled(on);
    },
    microphoneTrack: () => {
      const pub = room.localParticipant.getTrackPublication(lk.Track.Source.Microphone);
      return pub?.track?.mediaStreamTrack ?? null;
    },
  };
}
