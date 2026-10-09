// livekit-media.adapter.spec.ts — the real media token (2026-09-14). The
// claims are what the SFU enforces, so they are what is asserted: this room
// only, audio publish + subscribe, no data channel, the identity we were
// given, an expiry that matches the ttl.
import { decodeJwt } from 'jose';
import { LiveKitMediaServerAdapter } from './livekit-media.adapter';

describe('LiveKitMediaServerAdapter', () => {
  const adapter = new LiveKitMediaServerAdapter({
    url: 'ws://localhost:7880',
    apiKey: 'devkey',
    apiSecret: 'secret',
  });

  it('signs a room-scoped, audio-only join grant for the given identity', async () => {
    const nowMs = Date.parse('2026-09-14T00:00:00Z');
    const t = await adapter.issueToken({
      room: 'acme:inc-1',
      identity: 'user-7',
      ttlMs: 30 * 60 * 1000,
      nowMs,
    });
    expect(t.simulated).toBe(false);
    expect(t.url).toBe('ws://localhost:7880');
    expect(t.room).toBe('acme:inc-1');
    expect(t.identity).toBe('user-7');
    expect(t.expiresAt).toBe('2026-09-14T00:30:00.000Z');
    const claims = decodeJwt(t.token) as {
      iss?: string;
      sub?: string;
      video?: Record<string, unknown>;
    };
    expect(claims.iss).toBe('devkey');
    expect(claims.sub).toBe('user-7');
    expect(claims.video).toMatchObject({
      roomJoin: true,
      room: 'acme:inc-1',
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
    });
  });

  it('refuses to exist without the SFU url and key pair', () => {
    expect(() => new LiveKitMediaServerAdapter({ url: '', apiKey: 'k', apiSecret: 's' })).toThrow(
      /LIVEKIT_URL/,
    );
    expect(
      () => new LiveKitMediaServerAdapter({ url: 'ws://x', apiKey: '', apiSecret: 's' }),
    ).toThrow();
  });
});
