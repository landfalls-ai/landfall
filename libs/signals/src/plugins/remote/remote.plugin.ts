// remote.plugin.ts, 20260906-204144-data-source-sdk (research R6, T054): the generic `remote`
// source. One plugin class serves any service that implements the Landfall Source Protocol
// (`protocol/schema.ts`) over either transport; what distinguishes two services is the
// connection (its baseUrl, transport, credential and the capabilities captured at verify
// time), exactly as two AWS accounts are two connections of one `cloudwatch` source.
//
// `operations()` is the STORED capabilities document, not a live call: the catalog must be
// answerable without the network, and an operation absent from that list is refused before
// any request is made (data-model §2). `metrics` / `logs` exist only when the stored kinds
// include them, so `isMetricsSource`/`isLogsSource` answer truthfully. `toSeries` /
// `toEntries` read the optional `series` / `entries` the service sent with its last
// response: they accept either the `RawResult` envelope this plugin returned (which keeps
// them as extra fields) or the bare `raw` payload (looked up by identity), so a consumer
// holding only `result.raw` still gets the shaped view.

import { createHash } from 'node:crypto';
import type { OperationDescriptor, RawResult, SourceKind, TenantContext } from '../../model/raw';
import type { LogEntry, RawSeries } from '../../model/shapes';
import { registerWindows, type WindowSpec } from '../../model/window';
import {
  CapabilitiesResponseSchema,
  isSupportedProtocolVersion,
  type CapabilitiesResponse,
  type HealthResponse,
  type RawResultWire,
} from '../../protocol/schema';
import type { LogsCapability, MetricsCapability } from '../kinds';
import type { SourcePlugin } from '../plugin';
import { REMOTE_SOURCE_TIMEOUT_MS, SourceClientError, type SourceClient, type SourceClientOptions } from './client';
import { GrpcSourceClient } from './grpc-client';
import { HttpSourceClient } from './http-client';

export type RemoteTransport = 'http' | 'grpc';

export interface RemotePluginConfig {
  baseUrl: string;
  transport: RemoteTransport;
  bearerToken?: string;
  clientCert?: string;
  clientKey?: string;
  rootCerts?: string;
  /** The capabilities captured when the connection was verified (stored in `nonSecrets`). */
  capabilities: CapabilitiesResponse;
  /** Per-call deadline; default {@link REMOTE_SOURCE_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** HTTP only: an injected fetch (tests). */
  fetchImpl?: typeof fetch;
  /** Allow a plaintext endpoint (tests, the local reference server). */
  insecure?: boolean;
  /** The connection id, folded into the opaque tenant ref sent to the service. */
  connectionId?: string;
  /** A fixed tenant ref, overriding the derived one (tests). */
  tenantRef?: string;
}

/** The envelope this plugin returns: `RawResult` plus the optional shaped views from the wire. */
export interface RemoteRawResult extends RawResult {
  series?: RawSeries[];
  entries?: LogEntry[];
}

/** The window table for the `remote` source, merged across connections (see `registerRemoteWindows`). */
const REMOTE_WINDOWS: Record<string, WindowSpec> = {};

/**
 * Register a connection's per-operation windows under the `remote` source. The static lookup
 * (`windowDescriptorFor`) is keyed by source only, while a remote descriptor is per
 * connection: the table is merged, and two connections advertising the same operation name
 * with different windows resolve to whichever registered last. The canonical `metrics.range`
 * / `logs.range` calls never consult that lookup (they apply the connection's own window
 * spec), so only the raw-invoke windowing path of the dashboard engine is affected.
 */
function registerRemoteWindows(operations: readonly OperationDescriptor[]): void {
  for (const d of operations) if (d.window) REMOTE_WINDOWS[d.operation] = d.window;
  registerWindows('remote', REMOTE_WINDOWS);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isIso(t: unknown): t is string {
  return typeof t === 'string' && Number.isFinite(Date.parse(t));
}

/** Keep only well-formed points, ISO-normalized and sorted, so a consumer never sees a bad one. */
function normalizeSeries(input: unknown): RawSeries[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out: RawSeries[] = [];
  for (const s of input) {
    if (!isRecord(s) || typeof s['label'] !== 'string' || !Array.isArray(s['points'])) continue;
    const points: Array<{ t: string; v: number }> = [];
    for (const p of s['points'] as unknown[]) {
      if (!isRecord(p) || !isIso(p['t'])) continue;
      const v = typeof p['v'] === 'number' ? p['v'] : Number(p['v']);
      if (Number.isFinite(v)) points.push({ t: new Date(p['t']).toISOString(), v });
    }
    points.sort((a, b) => a.t.localeCompare(b.t));
    out.push({ label: s['label'], ...(typeof s['unit'] === 'string' ? { unit: s['unit'] } : {}), points });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeEntries(input: unknown): LogEntry[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out: LogEntry[] = [];
  for (const e of input) {
    if (!isRecord(e) || !isIso(e['t']) || typeof e['line'] !== 'string') continue;
    const labels = isRecord(e['labels'])
      ? Object.fromEntries(Object.entries(e['labels']).filter((kv): kv is [string, string] => typeof kv[1] === 'string'))
      : undefined;
    out.push({
      t: new Date(e['t']).toISOString(),
      line: e['line'],
      ...(labels && Object.keys(labels).length > 0 ? { labels } : {}),
      ...(typeof e['stream'] === 'string' ? { stream: e['stream'] } : {}),
    });
  }
  out.sort((a, b) => a.t.localeCompare(b.t));
  return out.length > 0 ? out : undefined;
}

/** Build the transport client a connection's config asks for. */
export function createSourceClient(transport: RemoteTransport, options: SourceClientOptions): SourceClient {
  return transport === 'grpc' ? new GrpcSourceClient(options) : new HttpSourceClient(options);
}

/**
 * The opaque per-connection ref the protocol sends as `tenant.ref`: a hash over the tenant
 * and connection ids, never the tenant uuid itself (contract, TenantRef). Stable, so a
 * service can key its own scoping on it; unlinkable, so it reveals nothing about Landfall.
 */
export function remoteTenantRef(tenantId: string, connectionId = 'default'): string {
  return createHash('sha256').update(`landfall-remote|${tenantId}|${connectionId}`).digest('hex').slice(0, 32);
}

/**
 * Read-only plugin for the `remote` source. Implements the canonical capability objects
 * conditionally on the stored kinds; every canonical call goes through the protocol's own
 * canonical route (`metrics/range`, ...) rather than `invoke`, because that is where the
 * service attaches its shaped `series`/`entries`.
 */
export class RemoteSourcePlugin implements SourcePlugin {
  readonly source = 'remote';
  readonly metrics?: MetricsCapability;
  readonly logs?: LogsCapability;

  private readonly client: SourceClient;
  private readonly descriptors: OperationDescriptor[];
  private readonly known: Set<string>;
  private readonly kinds: SourceKind[];
  /** Shaped views by the identity of the raw payload they arrived with. */
  private readonly seriesByRaw = new WeakMap<object, RawSeries[]>();
  private readonly entriesByRaw = new WeakMap<object, LogEntry[]>();
  private lastSeries?: RawSeries[];
  private lastEntries?: LogEntry[];

  constructor(private readonly config: RemotePluginConfig) {
    const capabilities = CapabilitiesResponseSchema.parse(config.capabilities);
    this.descriptors = capabilities.operations.map((d) => ({ ...d }));
    this.known = new Set(this.descriptors.map((d) => d.operation));
    this.kinds = capabilities.kinds;
    registerRemoteWindows(this.descriptors);
    this.client = createSourceClient(config.transport, {
      baseUrl: config.baseUrl,
      bearerToken: config.bearerToken,
      clientCert: config.clientCert,
      clientKey: config.clientKey,
      rootCerts: config.rootCerts,
      timeoutMs: config.timeoutMs ?? REMOTE_SOURCE_TIMEOUT_MS,
      insecure: config.insecure,
      fetchImpl: config.fetchImpl,
    });

    if (this.kinds.includes('metrics')) {
      const range = this.descriptors.find((d) => d.kind === 'metrics' && d.canonical === 'range');
      this.metrics = {
        window: range?.window ?? { start: 'fromMs', end: 'toMs', format: 'epoch-ms' },
        list: (filter, ctx) =>
          this.guarded(() =>
            this.client.metricsList({
              ...(filter.namespace ? { namespace: filter.namespace } : {}),
              ...(filter.match ? { match: filter.match } : {}),
              tenant: this.tenant(ctx),
            }),
          ),
        range: (q, ctx) =>
          this.guarded(() =>
            this.client.metricsRange({
              expr: q.expr ?? '',
              ...(q.selector ? { selector: q.selector } : {}),
              window: q.window,
              ...(q.step ? { step: q.step } : {}),
              tenant: this.tenant(ctx),
            }),
          ),
        toSeries: (raw) => this.toSeries(raw),
      };
    }
    if (this.kinds.includes('logs')) {
      const range = this.descriptors.find((d) => d.kind === 'logs' && d.canonical === 'range');
      this.logs = {
        window: range?.window ?? { start: 'fromMs', end: 'toMs', format: 'epoch-ms' },
        streams: (filter, ctx) =>
          this.guarded(() =>
            this.client.logsStreams({
              ...(filter.prefix ? { prefix: filter.prefix } : {}),
              ...(filter.label ? { label: filter.label } : {}),
              tenant: this.tenant(ctx),
            }),
          ),
        range: (q, ctx) =>
          this.guarded(() => this.client.logsRange({ query: q.query, window: q.window, ...(q.limit ? { limit: q.limit } : {}), tenant: this.tenant(ctx) })),
        toEntries: (raw) => this.toEntries(raw),
      };
    }
  }

  /** The service's own source tag, for labels. */
  get sourceName(): string {
    return this.config.capabilities.source;
  }

  operations(): OperationDescriptor[] {
    return this.descriptors.map((d) => ({ ...d }));
  }

  async invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult> {
    // Refused before the network: the stored capabilities are the whole of what this
    // connection may be asked (data-model §2).
    if (!this.known.has(operation)) throw new Error(`unknown operation "${operation}" for remote source ${this.sourceName}`);
    return this.guarded(() => this.client.invoke({ operation, params, tenant: this.tenant(ctx) }));
  }

  /** Shaped series for a `RawResult` this plugin returned, or for its bare `raw` payload. */
  toSeries(input: unknown): RawSeries[] | undefined {
    // Identity first: a raw payload may itself carry a `series` key in the provider's own
    // shape, which is not the protocol's.
    if (typeof input === 'object' && input !== null) {
      const hit = this.seriesByRaw.get(input);
      if (hit) return hit;
    }
    if (isRecord(input) && Array.isArray(input['series'])) return normalizeSeries(input['series']);
    return this.lastSeries;
  }

  /** Shaped entries for a `RawResult` this plugin returned, or for its bare `raw` payload. */
  toEntries(input: unknown): LogEntry[] | undefined {
    if (typeof input === 'object' && input !== null) {
      const hit = this.entriesByRaw.get(input);
      if (hit) return hit;
    }
    if (isRecord(input) && Array.isArray(input['entries'])) return normalizeEntries(input['entries']);
    return this.lastEntries;
  }

  /** Release the transport (the credential resolver drops a plugin when its cache entry expires). */
  close(): void {
    this.client.close();
  }

  private tenant(ctx: TenantContext): { ref: string } {
    return { ref: this.config.tenantRef ?? remoteTenantRef(ctx.tenantId, ctx.connectionId ?? this.config.connectionId) };
  }

  /**
   * Run one wire call and translate its outcome into the envelope contract: a failure is
   * thrown as an Error carrying the contract's message (the registry folds it into a
   * `partial` result); a success keeps the wire's optional shaped views on the envelope and
   * remembers them by payload identity for `toSeries`/`toEntries`.
   */
  private async guarded(call: () => Promise<RawResultWire>): Promise<RemoteRawResult> {
    let wire: RawResultWire;
    try {
      wire = await call();
    } catch (error) {
      if (error instanceof SourceClientError) throw new Error(error.contractMessage);
      throw error instanceof Error ? error : new Error(String(error));
    }
    const series = normalizeSeries(wire.series);
    const entries = normalizeEntries(wire.entries);
    if (typeof wire.raw === 'object' && wire.raw !== null) {
      if (series) this.seriesByRaw.set(wire.raw, series);
      if (entries) this.entriesByRaw.set(wire.raw, entries);
    }
    if (series) this.lastSeries = series;
    if (entries) this.lastEntries = entries;
    return {
      // The envelope's `source` is Landfall's tag for the plugin, so audit and catalogs stay
      // consistent; the service's own tag is `sourceName`.
      source: this.source,
      operation: wire.operation,
      params: wire.params,
      fetchedAt: wire.fetchedAt,
      raw: wire.raw,
      ...(wire.partial ? { partial: true } : {}),
      ...(wire.error ? { error: wire.error } : {}),
      ...(series ? { series } : {}),
      ...(entries ? { entries } : {}),
    };
  }
}

/** What `probeRemoteSource` returns: the two verify calls, in the order they were made. */
export interface RemoteSourceProbeResult {
  health: HealthResponse;
  capabilities: CapabilitiesResponse;
}

/**
 * The verify sequence the integration adapter runs (research R6): `health` then
 * `capabilities`, over the connection's own transport, refusing an unsupported protocol
 * major with a clear message. Throws a `SourceClientError` (or a plain Error for the
 * version refusal) so the adapter can report the detail.
 */
export async function probeRemoteSource(
  config: Omit<RemotePluginConfig, 'capabilities'>,
): Promise<RemoteSourceProbeResult> {
  const client = createSourceClient(config.transport, {
    baseUrl: config.baseUrl,
    bearerToken: config.bearerToken,
    clientCert: config.clientCert,
    clientKey: config.clientKey,
    rootCerts: config.rootCerts,
    timeoutMs: config.timeoutMs ?? REMOTE_SOURCE_TIMEOUT_MS,
    insecure: config.insecure,
    fetchImpl: config.fetchImpl,
  });
  try {
    const health = await client.health();
    const capabilities = await client.capabilities();
    if (!isSupportedProtocolVersion(capabilities.protocolVersion)) {
      throw new Error(`remote source speaks protocol version "${capabilities.protocolVersion}"; this Landfall speaks major 1`);
    }
    return { health, capabilities };
  } finally {
    client.close();
  }
}
