// remote-source-adapter.ts, 20260906-204144-data-source-sdk (research R6, T055): the wizard
// door to a hosted data source that implements the Landfall Source Protocol (contracts/
// source-protocol.md). One adapter for both transports: what the organization stores is a
// URL, a transport, a bearer token and (optionally) an mTLS client certificate; what verify()
// learns is the service's capabilities document, returned in `HealthResult.data` so the
// service persists it on the connection (data-model §2) and the signals plugin can answer
// the catalog without the network.
//
// verify() = health, then capabilities, then a protocol-major check. Over HTTP it runs here
// with the injected fetch (this library stays free of the gRPC dependency family); over gRPC
// it needs a probe the platform supplies (`RemoteSourceProbe`, wired by core-api from
// `@landfall/signals`'s `probeRemoteSource`, which also covers HTTP with schema validation).
// Without a probe a gRPC connection fails closed with a clear reason rather than pretending.

import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import { ALLOW_PLAIN_HTTP_PRIVATE_FIELD, allowsPlainHttpToPrivate } from './plain-http-private';

/** The protocol major this adapter accepts; v1 is additive-only. */
export const REMOTE_SOURCE_PROTOCOL_MAJOR = '1';

export type RemoteSourceTransport = 'http' | 'grpc';

/** The connection facts verify() reads from the wizard config. */
export interface RemoteSourceConnection {
  baseUrl: string;
  transport: RemoteSourceTransport;
  bearerToken?: string;
  clientCert?: string;
  clientKey?: string;
  /**
   * The connection's admin-set "plain http to a private address" opt-in. Only
   * meaningful for the `http` transport; a gRPC channel is never made plaintext
   * by it. The address rule itself is enforced by `@landfall/net-policy`.
   */
  allowPlainHttpPrivate?: boolean;
}

/** What a probe must return: the two verify calls, already shaped like the protocol. */
export interface RemoteSourceProbeResult {
  health: { ok: boolean; detail?: string };
  capabilities: { protocolVersion: string; source: string; kinds: string[]; operations: unknown[] };
}

/** A transport-aware verifier the platform injects (core-api: `@landfall/signals`'s `probeRemoteSource`). */
export type RemoteSourceProbe = (connection: RemoteSourceConnection, ctx: VerifyContext) => Promise<RemoteSourceProbeResult>;

/** What verify() stores on the connection through `HealthResult.data` (data-model §2). */
export interface RemoteSourceStoredCapabilities {
  kinds: string[];
  operations: unknown[];
  protocolVersion: string;
  capturedAt: string;
}

/** Read the connection facts out of a wizard config (or a stored row's merged values). */
export function readRemoteSourceConnection(config: IntegrationConfigValues): { ok: true; value: RemoteSourceConnection } | { ok: false; detail: string } {
  const baseUrl = String(config.baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl) return { ok: false, detail: 'baseUrl required' };
  const transport = String(config.transport ?? '').trim().toLowerCase();
  if (transport !== 'http' && transport !== 'grpc') return { ok: false, detail: 'transport must be http or grpc' };
  if (transport === 'http' && !/^https?:\/\//i.test(baseUrl)) return { ok: false, detail: 'baseUrl must be an http(s) URL for the http transport' };
  const bearerToken = String(config.bearerToken ?? '').trim();
  const clientCert = String(config.clientCert ?? '').trim();
  const clientKey = String(config.clientKey ?? '').trim();
  if ((clientCert && !clientKey) || (clientKey && !clientCert)) return { ok: false, detail: 'clientCert and clientKey must be given together' };
  return {
    ok: true,
    value: {
      baseUrl,
      transport,
      ...(bearerToken ? { bearerToken } : {}),
      ...(clientCert ? { clientCert } : {}),
      ...(clientKey ? { clientKey } : {}),
      ...(transport === 'http' && allowsPlainHttpToPrivate(config) ? { allowPlainHttpPrivate: true } : {}),
    },
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The built-in HTTP probe: GET /v1/health then GET /v1/capabilities with the injected fetch. */
async function httpProbe(connection: RemoteSourceConnection, ctx: VerifyContext): Promise<RemoteSourceProbeResult> {
  const f = ctx.fetchImpl ?? globalThis.fetch;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (connection.bearerToken) headers['authorization'] = `Bearer ${connection.bearerToken}`;
  const get = async (path: string): Promise<unknown> => {
    const r = await f(`${connection.baseUrl}${path}`, { headers, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401 || r.status === 403) throw new Error('credentials rejected (401/403)');
    if (!r.ok) throw new Error(`HTTP ${r.status} on ${path}`);
    return r.json();
  };
  const health = await get('/v1/health');
  if (!isRecord(health) || typeof health['ok'] !== 'boolean') throw new Error('/v1/health did not return { ok }');
  const capabilities = await get('/v1/capabilities');
  if (
    !isRecord(capabilities) ||
    typeof capabilities['protocolVersion'] !== 'string' ||
    typeof capabilities['source'] !== 'string' ||
    !Array.isArray(capabilities['kinds']) ||
    !Array.isArray(capabilities['operations'])
  ) {
    throw new Error('/v1/capabilities did not return { protocolVersion, source, kinds, operations }');
  }
  return {
    health: { ok: health['ok'], ...(typeof health['detail'] === 'string' ? { detail: health['detail'] } : {}) },
    capabilities: {
      protocolVersion: capabilities['protocolVersion'],
      source: capabilities['source'],
      kinds: capabilities['kinds'] as string[],
      operations: capabilities['operations'] as unknown[],
    },
  };
}

export class RemoteSourceIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'remote-source';
  readonly name = 'Remote source';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/remote-source';
  readonly configSchema = {
    fields: [
      {
        key: 'baseUrl',
        label: 'Base URL',
        type: 'url' as const,
        required: true,
        help: 'Where the service listens: https://source.example.com for HTTP, or grpcs://source.example.com:443 for gRPC.',
      },
      {
        key: 'transport',
        label: 'Transport',
        type: 'select' as const,
        required: true,
        options: ['http', 'grpc'],
        help: 'Which form of the Landfall Source Protocol the service implements.',
      },
      {
        key: 'bearerToken',
        label: 'Bearer token (optional)',
        type: 'secret' as const,
        required: false,
        help: 'Sent as Authorization: Bearer on every call (gRPC: authorization metadata).',
      },
      {
        key: 'clientCert',
        label: 'Client certificate (optional, PEM)',
        type: 'secret' as const,
        required: false,
        help: 'For mTLS: Landfall presents this certificate to the service. Requires the client key.',
      },
      {
        key: 'clientKey',
        label: 'Client key (optional, PEM)',
        type: 'secret' as const,
        required: false,
        help: 'The private key for the client certificate above.',
      },
      ALLOW_PLAIN_HTTP_PRIVATE_FIELD,
    ],
  };

  /**
   * @param probe the transport-aware verifier the platform supplies; when absent the adapter
   * verifies HTTP itself and refuses gRPC with a clear reason (never a silent success).
   */
  constructor(private readonly probe?: RemoteSourceProbe) {}

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const parsed = readRemoteSourceConnection(config ?? {});
    if (!parsed.ok) return { ok: false, status: 'failed', detail: parsed.detail };
    const connection = parsed.value;
    const probe = this.probe ?? (connection.transport === 'http' ? httpProbe : undefined);
    if (!probe) {
      return { ok: false, status: 'failed', detail: 'gRPC verification is not available in this process' };
    }
    try {
      const { health, capabilities } = await probe(connection, ctx);
      if (!health.ok) {
        return { ok: false, status: 'failed', detail: `remote source reports unhealthy${health.detail ? `: ${health.detail}` : ''}` };
      }
      const major = capabilities.protocolVersion.trim().split('.')[0];
      if (major !== REMOTE_SOURCE_PROTOCOL_MAJOR) {
        return {
          ok: false,
          status: 'failed',
          detail: `remote source speaks protocol version "${capabilities.protocolVersion}"; this Landfall speaks major ${REMOTE_SOURCE_PROTOCOL_MAJOR}`,
        };
      }
      const stored: RemoteSourceStoredCapabilities = {
        kinds: capabilities.kinds,
        operations: capabilities.operations,
        protocolVersion: capabilities.protocolVersion,
        capturedAt: new Date(ctx.nowMs ?? Date.now()).toISOString(),
      };
      return {
        ok: true,
        status: 'connected',
        detail: `${capabilities.source} reachable over ${connection.transport} (${capabilities.kinds.join(', ') || 'no kinds'}, ${capabilities.operations.length} operations)`,
        data: { capabilities: stored, sourceName: capabilities.source },
      };
    } catch (e) {
      return { ok: false, status: 'failed', detail: `Remote source: ${(e as Error).message}` };
    }
  }
}
