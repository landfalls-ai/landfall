// livekit-client.ts — the Edge renderer's stand-in for `livekit-client`
// (specs/20260914-090029-edge-desktop-parity; found by `renderer-bundle.spec.ts`
// after dev's voice work (PR #2236) landed).
//
// The shared war-room surface opens a LiveKit media room through a dynamic
// `import('livekit-client')` (`libs/warroom-ui/src/warroom/voice/mediaRoom.ts`).
// In this renderer the CSP is `connect-src 'none'` and every network call goes
// through the daemon, so a WebSocket to a media server can never open here:
// bundling the real client would ship a transport that cannot work
// (transport-seam §7) and the bundle spec forbids it. This stub takes its
// place (`electron.vite.config.ts` renderer alias): the voice panel's media
// connect rejects with one honest sentence and the rest of voice — the
// transcript, the roster, the partials over `room.events` — keeps working.
export const RoomEvent = {} as Record<string, string>;
export const Track = { Kind: { Audio: 'audio' } } as const;
// `mediaRoom.ts` quiets the SDK's logger before it constructs a Room.
export function setLogLevel(): void {}

export class Room {
  constructor() {
    throw new Error('Voice media is not available in Landfall Edge; use the web app for the voice room.');
  }
}
