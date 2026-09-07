// fake.plugin.ts, 20260906-204144-data-source-sdk (research R9): a deterministic, seeded
// source that needs no credential and no network. It is the reference implementation of
// the kind contract (both capability objects, `WINDOWS`, `canonical` markers, the shape
// adapters) and what the conformance suite, the local harness and a developer's first
// `landfall` connection run against. It reaches a tenant only through the dev-gated
// `FakeSourceIntegrationAdapter` (`LANDFALL_FAKE_SOURCE=1`).
//
// Determinism is the whole point: the same seed, metric and timestamp always produce the
// same value, so a recorded expectation stays valid across runs and across windows.
// RAW passthrough still applies: `invoke()` returns the fake's own native shapes verbatim;
// `toSeries`/`toEntries` are the optional shaped views over them (research R2).

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { epochToIso, type LogEntry, type RawSeries } from '../../model/shapes';
import { registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource, MetricsCapability, MetricsSource } from '../kinds';
import { rawResult } from '../plugin';

export interface FakePluginConfig {
  /** Any string or number; the same seed always yields the same data. Default `landfall`. */
  seed?: string | number;
}

const METRICS: ReadonlyArray<{ name: string; unit: string; base: number; swing: number }> = [
  { name: 'fake_requests_total', unit: 'count', base: 1200, swing: 300 },
  { name: 'fake_latency_ms', unit: 'ms', base: 180, swing: 90 },
  { name: 'fake_error_rate', unit: 'percent', base: 1.5, swing: 1.2 },
];

const STREAMS: ReadonlyArray<{ name: string; service: string }> = [
  { name: 'checkout-api', service: 'checkout' },
  { name: 'payments-worker', service: 'payments' },
  { name: 'edge-proxy', service: 'edge' },
];

const LEVELS = ['info', 'info', 'info', 'warn', 'error'] as const;
const MESSAGES = [
  'request completed',
  'cache miss, fetched from origin',
  'upstream latency above budget',
  'retrying after transient failure',
  'connection reset by peer',
] as const;

/** When the caller gives no window: a fixed hour, so a call with no params is still stable. */
const DEFAULT_END_MS = Date.parse('2026-01-01T01:00:00.000Z');
const DEFAULT_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_STEP_S = 60;
const LOG_INTERVAL_MS = 15_000;
const MAX_POINTS = 720;
const DEFAULT_LOG_LIMIT = 100;
const MAX_LOG_LIMIT = 1000;

/** FNV-1a over the seed's string form; small, dependency-free, stable across platforms. */
function hash32(...parts: Array<string | number>): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const text = String(part);
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= 0x2d;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** A unit-interval number derived from a hash: the same inputs always give the same value. */
function unit(...parts: Array<string | number>): number {
  return hash32(...parts) / 0x100000000;
}

function parseMs(value: unknown, fallback: number): number {
  const iso = epochToIso(value);
  if (!iso) return fallback;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : fallback;
}

function bounds(params: Record<string, unknown>): { fromMs: number; toMs: number } {
  const toMs = parseMs(params['end'], DEFAULT_END_MS);
  const fromMs = parseMs(params['start'], toMs - DEFAULT_WINDOW_MS);
  return fromMs < toMs ? { fromMs, toMs } : { fromMs: toMs - DEFAULT_WINDOW_MS, toMs };
}

function stepSeconds(params: Record<string, unknown>): number {
  const raw = params['step'];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_STEP_S;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Read-only plugin for the `fake` source. Implements BOTH canonical capabilities on top of
 * its four native operations; every canonical call delegates to `invoke()`, so the audit
 * and provenance path is identical whichever door a caller used.
 */
export class FakeSourcePlugin implements MetricsSource, LogsSource {
  readonly source = 'fake';

  /** Per-operation time-range vocabulary, static and registered at module load. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    rangeQuery: { start: 'start', end: 'end', step: 'step', format: 'iso', stepFormat: 'seconds' },
    queryRange: { start: 'start', end: 'end', format: 'iso' },
  };

  readonly metrics: MetricsCapability;
  readonly logs: LogsCapability;

  private readonly seed: string;

  constructor(config: FakePluginConfig = {}) {
    this.seed = String(config.seed ?? 'landfall');
    this.metrics = {
      window: FakeSourcePlugin.WINDOWS['rangeQuery'],
      list: (filter, ctx) => this.invoke('listMetrics', filter.match ? { match: filter.match } : {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'rangeQuery',
          {
            metric: q.expr ?? (isRecord(q.selector) ? q.selector['metric'] : undefined) ?? METRICS[0].name,
            start: new Date(q.window.fromMs).toISOString(),
            end: new Date(q.window.toMs).toISOString(),
            ...(q.step ? { step: q.step } : {}),
          },
          ctx,
        ),
      toSeries: (raw) => FakeSourcePlugin.toSeries(raw),
    };
    this.logs = {
      window: FakeSourcePlugin.WINDOWS['queryRange'],
      streams: (filter, ctx) => this.invoke('listStreams', filter.prefix ? { prefix: filter.prefix } : {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'queryRange',
          {
            query: q.query,
            start: new Date(q.window.fromMs).toISOString(),
            end: new Date(q.window.toMs).toISOString(),
            ...(q.limit ? { limit: q.limit } : {}),
          },
          ctx,
        ),
      toEntries: (raw) => FakeSourcePlugin.toEntries(raw),
    };
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'listMetrics',
        kind: 'metrics',
        canonical: 'list',
        description: 'Fake source: which metric names exist (deterministic, seeded).',
        params: { match: 'optional substring filter on the metric name' },
      },
      {
        operation: 'rangeQuery',
        kind: 'metrics',
        canonical: 'range',
        window: FakeSourcePlugin.WINDOWS['rangeQuery'],
        description: 'Fake source: a seeded series for one metric over a window, as [epochSeconds, value] points.',
        params: {
          metric: 'metric name from listMetrics (default fake_requests_total)',
          start: 'ISO 8601 or epoch range start',
          end: 'ISO 8601 or epoch range end',
          step: 'optional resolution in seconds (default 60)',
        },
      },
      {
        operation: 'listStreams',
        kind: 'logs',
        canonical: 'streams',
        description: 'Fake source: which log streams exist (deterministic, seeded).',
        params: { prefix: 'optional prefix filter on the stream name' },
      },
      {
        operation: 'queryRange',
        kind: 'logs',
        canonical: 'range',
        window: FakeSourcePlugin.WINDOWS['queryRange'],
        description: 'Fake source: seeded log lines over a window, filtered by a substring query on stream or line.',
        params: {
          query: 'optional substring matched against the stream name or the line',
          start: 'ISO 8601 or epoch range start',
          end: 'ISO 8601 or epoch range end',
          limit: 'optional max entries (default 100, max 1000)',
        },
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    return rawResult(this.source, operation, params, this.generate(operation, params));
  }

  /**
   * The synchronous generator behind `invoke()`, public so a test can build an expected
   * raw payload without going through the async envelope. Throws on an unknown operation,
   * exactly as the real plugins do.
   */
  generate(operation: string, params: Record<string, unknown>): unknown {
    switch (operation) {
      case 'listMetrics':
        return this.listMetrics(params);
      case 'rangeQuery':
        return this.rangeQuery(params);
      case 'listStreams':
        return this.listStreams(params);
      case 'queryRange':
        return this.queryRange(params);
      default:
        throw new Error(`Unknown fake operation: ${operation}`);
    }
  }

  /** Shaped view over a `rangeQuery` payload; `undefined` for anything else (raw path). */
  static toSeries(raw: unknown): RawSeries[] | undefined {
    if (!isRecord(raw) || !Array.isArray(raw['points'])) return undefined;
    const points: Array<{ t: string; v: number }> = [];
    for (const p of raw['points'] as unknown[]) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const t = epochToIso(p[0]);
      const v = typeof p[1] === 'number' ? p[1] : Number(p[1]);
      if (t && Number.isFinite(v)) points.push({ t, v });
    }
    points.sort((a, b) => a.t.localeCompare(b.t));
    return [
      {
        label: typeof raw['metric'] === 'string' ? raw['metric'] : 'fake',
        ...(typeof raw['unit'] === 'string' ? { unit: raw['unit'] } : {}),
        points,
      },
    ];
  }

  /** Shaped view over a `queryRange` payload; `undefined` for anything else (raw path). */
  static toEntries(raw: unknown): LogEntry[] | undefined {
    if (!isRecord(raw) || !Array.isArray(raw['entries'])) return undefined;
    const entries: LogEntry[] = [];
    for (const e of raw['entries'] as unknown[]) {
      if (!isRecord(e)) continue;
      const t = epochToIso(e['ts']);
      if (!t || typeof e['line'] !== 'string') continue;
      entries.push({
        t,
        line: e['line'],
        ...(typeof e['stream'] === 'string' ? { stream: e['stream'] } : {}),
        ...(typeof e['level'] === 'string' ? { labels: { level: e['level'] } } : {}),
      });
    }
    entries.sort((a, b) => a.t.localeCompare(b.t));
    return entries;
  }

  private listMetrics(params: Record<string, unknown>): unknown {
    const match = typeof params['match'] === 'string' ? params['match'] : '';
    return {
      status: 'success',
      data: METRICS.filter((m) => !match || m.name.includes(match)).map((m) => m.name),
    };
  }

  private rangeQuery(params: Record<string, unknown>): unknown {
    const name = typeof params['metric'] === 'string' && params['metric'] ? params['metric'] : METRICS[0].name;
    const metric = METRICS.find((m) => m.name === name) ?? { name, unit: 'count', base: 100, swing: 25 };
    const { fromMs, toMs } = bounds(params);
    const step = stepSeconds(params);
    const points: Array<[number, number]> = [];
    const first = Math.ceil(fromMs / 1000 / step) * step;
    for (let t = first; t <= Math.floor(toMs / 1000) && points.length < MAX_POINTS; t += step) {
      const phase = unit(this.seed, metric.name, 'phase') * Math.PI * 2;
      const wave = Math.sin((t / 1800) * Math.PI * 2 + phase);
      const noise = unit(this.seed, metric.name, t) - 0.5;
      const value = metric.base + metric.swing * (0.6 * wave + 0.8 * noise);
      points.push([t, Number(Math.max(0, value).toFixed(3))]);
    }
    return { metric: metric.name, unit: metric.unit, step, points };
  }

  private listStreams(params: Record<string, unknown>): unknown {
    const prefix = typeof params['prefix'] === 'string' ? params['prefix'] : '';
    return {
      streams: STREAMS.filter((s) => !prefix || s.name.startsWith(prefix)).map((s) => ({
        name: s.name,
        labels: { service: s.service },
      })),
    };
  }

  private queryRange(params: Record<string, unknown>): unknown {
    const query = typeof params['query'] === 'string' ? params['query'] : '';
    const rawLimit = typeof params['limit'] === 'number' ? params['limit'] : Number(params['limit']);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), MAX_LOG_LIMIT) : DEFAULT_LOG_LIMIT;
    const { fromMs, toMs } = bounds(params);
    const entries: Array<{ ts: number; stream: string; level: string; line: string }> = [];
    const first = Math.ceil(fromMs / LOG_INTERVAL_MS) * LOG_INTERVAL_MS;
    for (let ts = first; ts <= toMs; ts += LOG_INTERVAL_MS) {
      const stream = STREAMS[hash32(this.seed, 'stream', ts) % STREAMS.length];
      const level = LEVELS[hash32(this.seed, 'level', ts) % LEVELS.length];
      const message = MESSAGES[hash32(this.seed, 'message', ts) % MESSAGES.length];
      const line = `${level.toUpperCase()} ${stream.service}: ${message} (req=${hash32(this.seed, 'req', ts).toString(16)})`;
      if (query && !stream.name.includes(query) && !line.includes(query)) continue;
      entries.push({ ts, stream: stream.name, level, line });
    }
    // Newest-window-first would hide the oldest lines; keep the LAST `limit` so the tail of
    // the window (usually the interesting part in an incident) survives the cap.
    return { query, entries: entries.slice(-limit) };
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('fake', FakeSourcePlugin.WINDOWS);
