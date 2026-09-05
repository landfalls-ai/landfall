// relay-client.ts — the one port through which anything in Landfall talks to a
// Buzz relay (feature 20260905-104436-buzz-acp-integration,
// contracts/buzz-relay-events.md "Endpoints used").
//
// `RelayClient` is what the comms adapter, the signals plugin and the connection
// service depend on; `FetchRelayClient` is the only implementation that touches
// the network, and tests replace it with a fake. Every call is NIP-98
// authenticated; `publish` is the only write.
import type { Event } from 'nostr-tools';
import { authHeaderFor } from './nip98';

/** NIP-01 filter, as the relay's `POST /query` and `POST /count` accept it. */
export interface RelayFilter {
  ids?: string[];
  authors?: string[];
  kinds?: number[];
  since?: number;
  until?: number;
  limit?: number;
  [tag: `#${string}`]: string[] | undefined;
}

export interface PublishResult {
  ok: boolean;
  id?: string;
  message?: string;
}

export interface RelayClient {
  publish(event: Event): Promise<PublishResult>;
  query(filters: RelayFilter[]): Promise<Event[]>;
  count(filters: RelayFilter[]): Promise<number>;
}

export type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export interface FetchRelayClientOptions {
  fetchImpl?: FetchLike;
  /** Every relay call is aborted after this long (the codebase's outbound convention). */
  timeoutMs?: number;
  /** Accept an `http:` relay on localhost/127.0.0.1 only (the MockServer relay from `pnpm dev:up`). */
  allowInsecureLoopback?: boolean;
}

/** The default relay timeout: well under the delivery lease, over a slow relay's p99. */
export const RELAY_TIMEOUT_MS = 15_000;

/**
 * NIP-98 puts a signed token in the Authorization header; sent over plain HTTP it
 * is replayable within its validity window by anyone on the path. Only the local
 * mock relay may be reached without TLS.
 */
export function assertRelayUrl(relayUrl: string, allowInsecureLoopback = true): URL {
  let url: URL;
  try {
    url = new URL(relayUrl);
  } catch {
    throw new Error(`buzz relay url is not a URL: ${relayUrl}`);
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && allowInsecureLoopback)) {
    throw new Error(`buzz relay url must be https (got ${url.protocol}//${url.hostname})`);
  }
  return url;
}

export class RelayHttpError extends Error {
  constructor(readonly status: number, readonly path: string, body: string) {
    super(`buzz relay ${path} responded ${status}: ${body.slice(0, 200)}`);
  }
}

export class FetchRelayClient implements RelayClient {
  private readonly base: string;

  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(relayUrl: string, private readonly secretKey: string, options: FetchLike | FetchRelayClientOptions = {}) {
    const opts: FetchRelayClientOptions = typeof options === 'function' ? { fetchImpl: options } : options;
    assertRelayUrl(relayUrl, opts.allowInsecureLoopback ?? true);
    this.base = relayUrl.replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.timeoutMs = opts.timeoutMs ?? RELAY_TIMEOUT_MS;
  }

  async publish(event: Event): Promise<PublishResult> {
    const data = await this.post('/events', event);
    if (data && typeof data === 'object') {
      const d = data as { ok?: boolean; id?: string; message?: string };
      return { ok: d.ok !== false, id: d.id ?? event.id, message: d.message };
    }
    return { ok: true, id: event.id };
  }

  async query(filters: RelayFilter[]): Promise<Event[]> {
    const data = await this.post('/query', filters);
    return Array.isArray(data) ? (data as Event[]) : [];
  }

  async count(filters: RelayFilter[]): Promise<number> {
    const data = await this.post('/count', filters);
    const d = data as { count?: number };
    return typeof d?.count === 'number' ? d.count : 0;
  }

  private async post(path: string, payload: unknown): Promise<unknown> {
    const url = `${this.base}${path}`;
    const { body, authorization } = await authHeaderFor(url, 'POST', payload, this.secretKey);
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization },
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new RelayHttpError(res.status, path, text);
    if (!text) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }
}
