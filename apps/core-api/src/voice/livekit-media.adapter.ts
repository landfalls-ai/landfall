// livekit-media.adapter.ts — the real media transport behind the voice room's
// `MediaServerAdapter` port (feature 020's "adopted OSS WebRTC SFU", wired
// 2026-09-14). Landfall still hand-rolls no media: this class signs a room
// token with the SFU's API key pair and hands the browser the SFU's URL; the
// audio itself never touches core-api.
//
// Chosen by config (`VOICE_MEDIA_PROVIDER=livekit`), never by the presence of
// a credential, so tests and the autopilot keep the simulated adapter (feature
// 020 SC-003). The key pair reaches this class through the constructor from
// `AppConfigService.voiceProviders`; nothing here reads the environment.
import { AccessToken } from 'livekit-server-sdk';
import type { IssueTokenOptions, MediaServerAdapter, VoiceRoomToken } from '@landfall/voice';

export interface LiveKitMediaOptions {
  /** The websocket URL the BROWSER connects to (ws://localhost:7880 locally). */
  url: string;
  apiKey: string;
  apiSecret: string;
}

export class LiveKitMediaServerAdapter implements MediaServerAdapter {
  readonly id = 'livekit';
  readonly simulated = false;

  constructor(private readonly opts: LiveKitMediaOptions) {
    if (!opts.url || !opts.apiKey || !opts.apiSecret) {
      throw new Error(
        'VOICE_MEDIA_PROVIDER=livekit needs LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET',
      );
    }
  }

  async issueToken(o: IssueTokenOptions): Promise<VoiceRoomToken> {
    const now = o.nowMs ?? Date.now();
    const ttlMs = o.ttlMs ?? 60 * 60 * 1000;
    const at = new AccessToken(this.opts.apiKey, this.opts.apiSecret, {
      identity: o.identity,
      ttl: Math.floor(ttlMs / 1000),
    });
    // Audio only, this room only. No data channel, no room admin: the browser
    // gets exactly what a participant in one war room's voice room needs.
    at.addGrant({
      roomJoin: true,
      room: o.room,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
    });
    const token = await at.toJwt();
    return {
      room: o.room,
      identity: o.identity,
      token,
      url: this.opts.url,
      expiresAt: new Date(now + ttlMs).toISOString(),
      simulated: false,
    };
  }
}
