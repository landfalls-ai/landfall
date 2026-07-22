// Trigger gateway transport (feature 002, US3, T028).
//
// `fireTrigger` must hit the REAL trigger gateway (`POST /triggers`) with the
// tenant ingest token so war-room creation is exercised, never shortcut
// (FR-016). The runner depends only on this narrow transport so the CLI can back
// it with `fetch` against a live URL and integration tests can back it with the
// booted app's URL — both still exercise the real controller/guard/normalizer.

import type { TriggerFireResult } from '../model';

/** Fires a CloudWatch-alarm-shaped payload at the real trigger gateway. */
export interface TriggerGateway {
  fire(payload: Record<string, unknown>): Promise<TriggerFireResult>;
}

/** The subset of the WHATWG `fetch` signature the gateway uses (injectable). */
export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Posts to `POST {baseUrl}/triggers` with `Authorization: Bearer <ingestToken>`.
 * This is the actual production ingest path — the guard resolves the tenant from
 * the token, the payload is normalized + resolved, and an incident is created.
 */
export class HttpTriggerGateway implements TriggerGateway {
  private readonly url: string;

  constructor(
    baseUrl: string,
    private readonly ingestToken: string,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
  ) {
    this.url = `${baseUrl.replace(/\/$/, '')}/triggers`;
  }

  async fire(payload: Record<string, unknown>): Promise<TriggerFireResult> {
    const res = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.ingestToken}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`trigger gateway rejected the fire: HTTP ${res.status}`);
    }
    return (await res.json()) as TriggerFireResult;
  }
}
