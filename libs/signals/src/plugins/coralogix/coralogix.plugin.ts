// Coralogix read-only source plugin (story #277).
//
// Backs both operations with Coralogix's documented DataPrime query endpoint,
// `POST {apiBase}/api/v1/dataprime/query` (research.md R1) — the same host the
// integrations wizard's `verify()` already calls (`coralogix-adapter.ts`), so no
// new credential-handling shape is introduced. `discover` is a platform-built
// DataPrime query surfacing recent application/subsystem activity (research.md
// R2 — Coralogix has no separate metadata-catalog endpoint); `query` passes the
// caller's own DataPrime/Lucene string straight through.
//
// RAW passthrough: both operations return Coralogix's JSON response verbatim as
// `RawResult.raw` — no normalization into a common shape (feature 013 FR-005).

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { epochToIso, type LogEntry } from '../../model/shapes';
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource } from '../kinds';
import { rawResult } from '../plugin';
import { asArray, isRecord, sortEntries } from '../shape-utils';

/** Base URL (derived from the stored `domain`) + the stored, already-verified API key. */
export interface CoralogixPluginConfig {
  apiBase: string;
  apiKey: string;
}

const DEFAULT_LOOKBACK_MINUTES = 60;

/** Coralogix's own syntax enum values for `metadata.syntax` (dataprime | lucene). */
const SYNTAX_MAP: Record<string, string> = {
  dataprime: 'QUERY_SYNTAX_DATAPRIME',
  lucene: 'QUERY_SYNTAX_LUCENE',
};

/** Coralogix's own tier enum values for `metadata.tier` (archive | frequent). */
const TIER_MAP: Record<string, string> = {
  archive: 'TIER_ARCHIVE',
  frequent: 'TIER_FREQUENT_SEARCH',
};

/** A DataPrime `[{ key, value }]` list as a string map (non-string values stringified). */
function keyValues(list: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kv of asArray(list)) {
    if (!isRecord(kv) || typeof kv['key'] !== 'string') continue;
    const value = kv['value'];
    if (typeof value === 'string') out[kv['key']] = value;
    else if (typeof value === 'number' || typeof value === 'boolean') out[kv['key']] = String(value);
  }
  return out;
}

/** DataPrime `userData` is a JSON string of the log record; an object is accepted as is. */
function parseUserData(value: unknown): unknown {
  if (isRecord(value)) return value;
  if (typeof value !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function toIsoString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value;
  if (value instanceof Date) return value.toISOString();
  return undefined;
}

/**
 * Read-only plugin for the `coralogix` source. OWNS the credentialed `apiKey`;
 * it is never exposed to callers. Operations return Coralogix's DataPrime query
 * response verbatim.
 */
export class CoralogixPlugin implements LogsSource {
  readonly source = 'coralogix';

  /** 20260906-204144-data-source-sdk: per-operation time-range vocabulary (research R1),
   * static and registered at module load so `windowDescriptorFor` needs no instance. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    query: { start: 'startDate', end: 'endDate', format: 'iso' },
  };

  /** 20260906-204144-data-source-sdk (T032): the canonical logs capability; every call
   * delegates to `invoke()`. `streams` is the platform-built activity `discover` query;
   * `range` takes `query` as DataPrime (the operation's default syntax). Metrics are
   * deliberately not declared: Coralogix's query surface is logs-shaped (data-model §1). */
  readonly logs: LogsCapability;

  private readonly apiBase: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: CoralogixPluginConfig, fetchImpl: typeof fetch = fetch) {
    this.logs = {
      window: CoralogixPlugin.WINDOWS['query'],
      toEntries: (raw) => CoralogixPlugin.toEntries(raw),
      streams: (_filter, ctx) => this.invoke('discover', {}, ctx),
      range: (q, ctx) => this.invoke('query', applyWindow(this.logs.window, { query: q.query }, q.window), ctx),
    };
    this.apiBase = config.apiBase;
    this.apiKey = config.apiKey;
    this.fetchImpl = fetchImpl;
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'discover',
        kind: 'logs',
        canonical: 'streams',
        description:
          'DataPrime query surfacing recent application/subsystem activity — DISCOVER what exists to query.',
        params: {
          lookbackMinutes: 'optional window to scan for recent activity (default: 60)',
        },
      },
      {
        operation: 'query',
        kind: 'logs',
        canonical: 'range',
        window: CoralogixPlugin.WINDOWS['query'],
        description: 'Coralogix DataPrime/Lucene query — run a query against Coralogix log data.',
        params: {
          query: 'DataPrime or Lucene query string',
          syntax: "optional: 'dataprime' | 'lucene' (default: 'dataprime')",
          startDate: 'optional ISO 8601 start bound',
          endDate: 'optional ISO 8601 end bound',
          tier: "optional: 'archive' | 'frequent' (default provider-side)",
        },
      },
    ];
  }

  /**
   * 20260906-204144-data-source-sdk (research R2, T040): best-effort shaped view over a
   * DataPrime query batch (`result.results[]`, each with `metadata: [{key,value}]`,
   * `labels: [{key,value}]` and a JSON `userData`). The timestamp comes from the
   * `timestamp` metadata entry (or the user data's own `timestamp`); the line is the
   * user data's `message` / `log` / `msg` / `text`, else the raw user data string.
   * `undefined` when the payload is not recognized, so the consumer keeps the raw path.
   */
  static toEntries(raw: unknown): LogEntry[] | undefined {
    if (!isRecord(raw)) return undefined;
    const container = isRecord(raw['result']) ? raw['result'] : raw;
    if (!Array.isArray(container['results'])) return undefined;
    const entries: LogEntry[] = [];
    for (const item of asArray(container['results'])) {
      if (!isRecord(item)) continue;
      const metadata = keyValues(item['metadata']);
      const labels = keyValues(item['labels']);
      const user = parseUserData(item['userData']);
      const t = epochToIso(metadata['timestamp'] ?? (isRecord(user) ? user['timestamp'] : undefined));
      if (!t) continue;
      const line = isRecord(user)
        ? ['message', 'log', 'msg', 'text'].map((k) => user[k]).find((v): v is string => typeof v === 'string') ?? JSON.stringify(user)
        : typeof item['userData'] === 'string'
          ? item['userData']
          : undefined;
      if (line === undefined) continue;
      const stream = labels['applicationname'] ?? labels['subsystemname'];
      entries.push({ t, line, ...(Object.keys(labels).length ? { labels } : {}), ...(stream ? { stream } : {}) });
    }
    return sortEntries(entries);
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  /** Route to Coralogix's DataPrime query endpoint and return its response verbatim. */
  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'discover':
        return this.query(this.discoverQuery(params), params);
      case 'query':
        return this.query(String(params['query'] ?? ''), params);
      default:
        throw new Error(`Unknown coralogix operation: ${operation}`);
    }
  }

  /** DataPrime query surfacing recent application/subsystem activity (research.md R2). */
  private discoverQuery(_params: Record<string, unknown>): string {
    return (
      'source logs | groupby $l.applicationname as application, $l.subsystemname as subsystem ' +
      'aggregate count() as count | orderby count desc'
    );
  }

  private async query(queryString: string, params: Record<string, unknown>): Promise<unknown> {
    const lookbackMinutes =
      typeof params['lookbackMinutes'] === 'number' ? params['lookbackMinutes'] : DEFAULT_LOOKBACK_MINUTES;
    const now = Date.now();
    const startDate = toIsoString(params['startDate']) ?? new Date(now - lookbackMinutes * 60_000).toISOString();
    const endDate = toIsoString(params['endDate']) ?? new Date(now).toISOString();
    const syntaxKey = typeof params['syntax'] === 'string' ? params['syntax'] : 'dataprime';
    const tierKey = typeof params['tier'] === 'string' ? params['tier'] : undefined;

    const body: Record<string, unknown> = {
      query: queryString,
      metadata: {
        syntax: SYNTAX_MAP[syntaxKey] ?? SYNTAX_MAP['dataprime'],
        startDate,
        endDate,
        ...(tierKey ? { tier: TIER_MAP[tierKey] } : {}),
      },
    };

    const res = await this.fetchImpl(`${this.apiBase}/api/v1/dataprime/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`Coralogix HTTP ${res.status}`);
    }
    return res.json();
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('coralogix', CoralogixPlugin.WINDOWS);
