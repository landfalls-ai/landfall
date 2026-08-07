// livekit.spec.ts — feature 051, T010: the pure LiveKit token mint. Verifies the
// minted JWT's SIGNATURE (not just its decoded shape) with a test-generated
// secret, asserts least-privilege claims, and proves two organizations' secrets
// never cross-verify (SC-003). Every secret here is generated per run with
// randomBytes (GR-001) — never a constant, never committed.
import { randomBytes } from 'node:crypto';
import { TokenVerifier } from 'livekit-server-sdk';
import { LiveKitMediaServerAdapter, mintLiveKitAdminToken, mintLiveKitToken, type LiveKitConfig } from '../src';

function randomConfig(url = 'wss://livekit.acme.example'): LiveKitConfig {
  return { url, apiKey: `key_${randomBytes(4).toString('hex')}`, apiSecret: randomBytes(32).toString('hex') };
}

describe('mintLiveKitToken (051, T010)', () => {
  it('mints a JWT whose signature verifies under the SAME secret, naming exactly this room + identity', async () => {
    const config = randomConfig();
    const token = await mintLiveKitToken(config, { room: 'acme:inc-1', identity: 'user-42', ttlMs: 60_000 });

    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(token);
    expect(claims.sub).toBe('user-42');
    expect(claims.video).toMatchObject({ room: 'acme:inc-1', roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
    // Least privilege: no administrative grant is present at all — a claim
    // nobody tests is not a claim (spec T010).
    expect(claims.video?.roomAdmin).toBeUndefined();
    expect(claims.video?.roomList).toBeUndefined();
    expect(claims.video?.roomCreate).toBeUndefined();
  });

  it('honours the TTL', async () => {
    const config = randomConfig();
    const before = Math.floor(Date.now() / 1000);
    const token = await mintLiveKitToken(config, { room: 'acme:inc-1', identity: 'user-1', ttlMs: 30_000 });
    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(token);
    expect(claims.exp).toBeGreaterThanOrEqual(before + 29);
    expect(claims.exp).toBeLessThanOrEqual(before + 35);
  });

  it('defaults to the existing 1h TTL when none is given', async () => {
    const config = randomConfig();
    const before = Math.floor(Date.now() / 1000);
    const token = await mintLiveKitToken(config, { room: 'acme:inc-1', identity: 'user-1' });
    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(token);
    expect(claims.exp).toBeGreaterThanOrEqual(before + 3595);
    expect(claims.exp).toBeLessThanOrEqual(before + 3605);
  });

  it('SC-003: two organizations — two secrets — a token minted for one fails verification under the other, and names only its own room', async () => {
    const orgA = randomConfig('wss://livekit.a.example');
    const orgB = randomConfig('wss://livekit.b.example');
    const tokenA = await mintLiveKitToken(orgA, { room: 'a:inc-1', identity: 'alice' });

    await expect(new TokenVerifier(orgA.apiKey, orgA.apiSecret).verify(tokenA)).resolves.toBeTruthy();
    await expect(new TokenVerifier(orgB.apiKey, orgB.apiSecret).verify(tokenA)).rejects.toBeTruthy();

    const claims = await new TokenVerifier(orgA.apiKey, orgA.apiSecret).verify(tokenA);
    expect(claims.video?.room).toBe('a:inc-1');
    expect(claims.video?.room).not.toBe('b:inc-1');
  });

  it('refuses rather than falling back when apiKey/apiSecret are empty (GR-001)', async () => {
    await expect(mintLiveKitToken({ url: 'wss://x', apiKey: '', apiSecret: '' }, { room: 'r', identity: 'i' })).rejects.toThrow(
      /apiKey\/apiSecret are required/,
    );
  });
});

describe('mintLiveKitAdminToken (051, T010)', () => {
  it('carries roomList and NOTHING else, and is short-lived (60s default)', async () => {
    const config = randomConfig();
    const before = Math.floor(Date.now() / 1000);
    const token = await mintLiveKitAdminToken(config);
    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(token);

    expect(claims.video).toEqual({ roomList: true });
    expect(claims.sub).toBeUndefined(); // no identity — never returned to a client
    expect(claims.exp).toBeGreaterThanOrEqual(before + 55);
    expect(claims.exp).toBeLessThanOrEqual(before + 65);
  });
});

describe('LiveKitMediaServerAdapter (051, T008)', () => {
  it('id + simulated flag identify it as the real adapter', () => {
    const adapter = new LiveKitMediaServerAdapter(randomConfig());
    expect(adapter.id).toBe('livekit');
    expect(adapter.simulated).toBe(false);
  });

  it('issueToken returns a real signed token, the connection\'s own url, and simulated: false (FR-003)', async () => {
    const config = randomConfig('wss://livekit.acme.example');
    const adapter = new LiveKitMediaServerAdapter(config);
    const result = await adapter.issueToken({ room: 'acme:inc-1', identity: 'user-9', ttlMs: 45_000 });

    expect(result.simulated).toBe(false);
    expect(result.url).toBe('wss://livekit.acme.example');
    expect(result.room).toBe('acme:inc-1');
    expect(result.identity).toBe('user-9');
    expect(result.token).not.toMatch(/^sim\./); // not the simulated shape

    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(result.token);
    expect(claims.video).toMatchObject({ room: 'acme:inc-1', roomJoin: true });
  });
});
