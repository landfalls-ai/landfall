// livekit-adapter.ts — LiveKit integration (feature 051, FR-005). The WIZARD/
// VERIFY half only — schema + verify(); the real media orchestration
// (LiveKitMediaServerAdapter, the token mint) lives in @landfall/voice
// (research.md D6: libs/integrations depends on the pure domain library, not the
// other way around, so libs/voice never drags this library's heavier deps in).
//
// verify() proves AUTHENTICATION, not authorization (research.md D11, same
// posture as 046's AWS GetCallerIdentity choice): a ListRooms Twirp RPC call with
// a 60-second, roomList-ONLY admin token. It needs no room to exist and creates
// nothing. Real credentials are user-supplied at configure-time and passed in by
// the caller; this file never reads one from anywhere else (GR-001).
import { mintLiveKitAdminToken } from '@landfall/voice';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

/** `wss://…` -> `https://…`, `ws://…` -> `http://…` — LiveKit serves its Twirp/
 * REST API on the same host as the websocket signaling endpoint. */
function toHttpBase(url: string): string {
  const u = new URL(url);
  if (u.protocol === 'wss:') u.protocol = 'https:';
  else if (u.protocol === 'ws:') u.protocol = 'http:';
  else if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error(`unsupported LiveKit url protocol "${u.protocol}"`);
  }
  return u.toString().replace(/\/+$/, '');
}

export class LiveKitIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'livekit';
  readonly name = 'LiveKit';
  readonly capabilities = ['media'] as const;
  readonly configSchema = {
    fields: [
      { key: 'url', label: 'Server URL', type: 'url' as const, required: true, help: 'Your LiveKit server (wss://…)' },
      { key: 'apiKey', label: 'API key', type: 'text' as const, required: true, help: 'LiveKit API key' },
      { key: 'apiSecret', label: 'API secret', type: 'secret' as const, required: true, help: 'LiveKit API secret' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const url = String(config.url ?? '');
    const apiKey = String(config.apiKey ?? '');
    const apiSecret = String(config.apiSecret ?? '');
    if (!url || !apiKey || !apiSecret) {
      return { ok: false, status: 'failed', detail: 'url/apiKey/apiSecret required' };
    }

    let httpBase: string;
    let host: string;
    try {
      httpBase = toHttpBase(url);
      host = new URL(url).host;
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }

    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const token = await mintLiveKitAdminToken({ apiKey, apiSecret }, { ttlMs: 60_000 });
      const r = await f(`${httpBase}/twirp/livekit.RoomService/ListRooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({}),
      });
      if (r.ok) return { ok: true, status: 'connected', detail: `LiveKit credentials accepted (${host})` };
      if (r.status === 401 || r.status === 403) return { ok: false, status: 'failed', detail: 'LiveKit rejected the API key/secret' };
      return { ok: false, status: 'failed', detail: `LiveKit HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
