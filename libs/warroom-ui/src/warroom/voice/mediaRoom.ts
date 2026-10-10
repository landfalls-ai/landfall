// mediaRoom.ts — the browser half of the real media transport (2026-09-14).
// Connects to the SFU with the token core-api signed, plays every other
// participant's audio, and reports who the SFU hears speaking. It never opens
// the microphone on its own: the viewer joins listening, and the microphone is
// requested only when they click it (`setMicrophoneEnabled(true)`). `livekit-client` is imported lazily so nothing under test
// (and nothing on the simulated path) ever loads a WebRTC stack.
//
// Identity is the human's actor id (core-api signs the token with
// `req.user.sub`), so the SFU's active-speaker list maps straight onto the
// roster with no name matching.

export interface MediaRoomHandle {
  /** Stop publishing and leave the SFU room. Idempotent. */
  disconnect: () => Promise<void>;
  /** Publish (true) or stop publishing (false) the microphone. Rejects when the
   * device is denied, absent, or does not answer in 8 s. */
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
  return {
    disconnect: async () => {
      for (const el of attached) el.remove();
      attached.clear();
      await room.disconnect();
    },
    setMicrophoneEnabled: async (on) => {
      // A denied or missing device must leave the person listening, not out of
      // the room; the caller reports the rejection.
      await Promise.race([
        room.localParticipant.setMicrophoneEnabled(on),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('the microphone did not answer in 8 s')), 8000),
        ),
      ]);
    },
    microphoneTrack: () => {
      const pub = room.localParticipant.getTrackPublication(lk.Track.Source.Microphone);
      return pub?.track?.mediaStreamTrack ?? null;
    },
  };
}
