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

export type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export class RelayHttpError extends Error {
  constructor(readonly status: number, readonly path: string, body: string) {
    super(`buzz relay ${path} responded ${status}: ${body.slice(0, 200)}`);
  }
}

export class FetchRelayClient implements RelayClient {
  private readonly base: string;

  constructor(relayUrl: string, private readonly secretKey: string, private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike) {
    this.base = relayUrl.replace(/\/+$/, '');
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
