// voice-provider-adapters.spec.ts — feature 051, T019/T025: the LiveKit + Whisper
// WIZARD adapters (schema shape, secret-field declarations, verify() outcomes)
// against an injected fake fetch. No network, no real credential — every secret
// used here is generated per run with randomBytes (GR-001).
import { randomBytes } from 'node:crypto';
import { TokenVerifier } from 'livekit-server-sdk';
import { LiveKitIntegrationAdapter, WhisperIntegrationAdapter } from '../src';

function fakeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): typeof fetch {
  return (async (input: unknown, init?: RequestInit) => handler(String(input), init)) as unknown as typeof fetch;
}

function jsonResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('LiveKitIntegrationAdapter (051, FR-005)', () => {
  const apiKey = `key_${randomBytes(4).toString('hex')}`;
  const apiSecret = randomBytes(32).toString('hex');
  const config = { url: 'wss://livekit.acme.example', apiKey, apiSecret };

  it('declares capability "media" and a schema with apiSecret as a secret field', () => {
    const adapter = new LiveKitIntegrationAdapter();
    expect(adapter.id).toBe('livekit');
    expect(adapter.capabilities).toEqual(['media']);
    const fields = adapter.configSchema.fields;
    expect(fields.map((f) => f.key)).toEqual(['url', 'apiKey', 'apiSecret']);
    expect(fields.find((f) => f.key === 'apiSecret')?.type).toBe('secret');
    expect(fields.every((f) => f.required)).toBe(true);
  });

  it('verify(): 2xx -> connected, calling ListRooms over https with a roomList-only admin token bearing that secret', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fakeFetch((url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, { rooms: [] });
    });
    const result = await new LiveKitIntegrationAdapter().verify(config, { tenantId: 't-1', fetchImpl });

    expect(result).toMatchObject({ ok: true, status: 'connected' });
    expect(result.detail).toContain('livekit.acme.example');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://livekit.acme.example/twirp/livekit.RoomService/ListRooms');
    const auth = String((calls[0].init?.headers as Record<string, string>).Authorization);
    const token = auth.replace(/^Bearer /, '');
    const claims = await new TokenVerifier(apiKey, apiSecret).verify(token);
    expect(claims.video).toEqual({ roomList: true }); // least privilege, never returned to a client
  });

  it('verify(): 401/403 -> a distinguishable "rejected" failure', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(401));
    const result = await new LiveKitIntegrationAdapter().verify(config, { tenantId: 't', fetchImpl });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toMatch(/rejected/i);
  });

  it('verify(): other non-2xx -> failed with the HTTP status', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(500));
    const result = await new LiveKitIntegrationAdapter().verify(config, { tenantId: 't', fetchImpl });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toContain('500');
  });

  it('verify(): a transport error -> failed, never throws', async () => {
    const fetchImpl = fakeFetch(() => {
      throw new Error('ECONNREFUSED');
    });
    const result = await new LiveKitIntegrationAdapter().verify(config, { tenantId: 't', fetchImpl });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toContain('ECONNREFUSED');
  });

  it('verify(): missing required fields -> failed, no network call', async () => {
    const calls: string[] = [];
    const fetchImpl = fakeFetch((url) => {
      calls.push(url);
      return jsonResponse(200);
    });
    const result = await new LiveKitIntegrationAdapter().verify({ url: 'wss://x' }, { tenantId: 't', fetchImpl });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('WhisperIntegrationAdapter (051, FR-006)', () => {
  it('declares capability "transcription" and a schema where apiKey is OPTIONAL (self-hosted, no credential)', () => {
    const adapter = new WhisperIntegrationAdapter();
    expect(adapter.id).toBe('whisper');
    expect(adapter.capabilities).toEqual(['transcription']);
    const fields = adapter.configSchema.fields;
    expect(fields.map((f) => f.key)).toEqual(['baseUrl', 'apiKey', 'model']);
    expect(fields.find((f) => f.key === 'baseUrl')?.required).toBe(true);
    const apiKeyField = fields.find((f) => f.key === 'apiKey')!;
    expect(apiKeyField.type).toBe('secret');
    expect(apiKeyField.required).toBe(false);
    expect(fields.find((f) => f.key === 'model')?.required).toBe(false);
  });

  it('verify(): sends a synthesized silent WAV (valid RIFF header, no fixture file) + 2xx -> connected', async () => {
    let capturedBody: FormData | undefined;
    const fetchImpl = fakeFetch((_url, init) => {
      capturedBody = init?.body as FormData;
      return jsonResponse(200, { language: 'en', segments: [] });
    });
    const result = await new WhisperIntegrationAdapter().verify(
      { baseUrl: 'http://whisper.internal:8000/v1' },
      { tenantId: 't', fetchImpl },
    );
    expect(result).toMatchObject({ ok: true, status: 'connected' });

    const file = capturedBody?.get('file') as Blob;
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect(Buffer.from(bytes.slice(0, 4)).toString('ascii')).toBe('RIFF');
    expect(Buffer.from(bytes.slice(8, 12)).toString('ascii')).toBe('WAVE');
  });

  it('verify(): omits Authorization when apiKey is blank (self-hosted)', async () => {
    let seenAuth: string | undefined;
    const fetchImpl = fakeFetch((_url, init) => {
      seenAuth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      return jsonResponse(200, { language: 'en', segments: [] });
    });
    await new WhisperIntegrationAdapter().verify({ baseUrl: 'http://whisper.internal:8000/v1' }, { tenantId: 't', fetchImpl });
    expect(seenAuth).toBeUndefined();
  });

  it('verify(): sends Authorization: Bearer when apiKey is set', async () => {
    let seenAuth: string | undefined;
    const fetchImpl = fakeFetch((_url, init) => {
      seenAuth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      return jsonResponse(200, { language: 'en', segments: [] });
    });
    await new WhisperIntegrationAdapter().verify(
      { baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' },
      { tenantId: 't', fetchImpl },
    );
    expect(seenAuth).toBe('Bearer sk-test');
  });

  it('verify(): 401/403 -> a distinguishable credential failure', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(401));
    const result = await new WhisperIntegrationAdapter().verify({ baseUrl: 'https://api.openai.com/v1' }, { tenantId: 't', fetchImpl });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toMatch(/rejected/i);
  });

  it('verify(): other non-2xx -> failed with the HTTP status', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(503));
    const result = await new WhisperIntegrationAdapter().verify({ baseUrl: 'https://api.openai.com/v1' }, { tenantId: 't', fetchImpl });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toContain('503');
  });

  it('verify(): a transport error -> failed, never throws', async () => {
    const fetchImpl = fakeFetch(() => {
      throw new Error('getaddrinfo ENOTFOUND');
    });
    const result = await new WhisperIntegrationAdapter().verify({ baseUrl: 'https://nowhere.invalid/v1' }, { tenantId: 't', fetchImpl });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toContain('ENOTFOUND');
  });

  it('verify(): missing baseUrl -> failed, no network call', async () => {
    const calls: string[] = [];
    const fetchImpl = fakeFetch((url) => {
      calls.push(url);
      return jsonResponse(200);
    });
    const result = await new WhisperIntegrationAdapter().verify({}, { tenantId: 't', fetchImpl });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
