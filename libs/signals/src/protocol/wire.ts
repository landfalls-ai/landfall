// wire.ts, 20260906-204144-data-source-sdk (research R5): the gRPC wire codec of the Landfall
// Source Protocol, shared verbatim by the client (`plugins/remote/grpc-client.ts`) and the
// reference server so the two sides cannot drift. Loader options follow the CXI precedent
// (`libs/cxi/src/grpc/loader-options.ts`): `keepCase: true` makes source.proto's snake_case
// names the JS property names, `longs: Number` makes the millisecond bounds plain numbers,
// and this module is the one place snake_case and the JSON-string fields (`*_json`) are
// translated to and from the protocol's camelCase shapes (`schema.ts`).
//
// The package definition is built from the embedded descriptor (`source-proto.json.ts`) with
// `fromJSON()`, never from the .proto on disk, so the same code runs under ts-node, Jest and
// the webpack bundle without an asset step.

import { loadPackageDefinition, type ServiceClientConstructor, type ServiceDefinition } from '@grpc/grpc-js';
import { fromJSON, type Options } from '@grpc/proto-loader';
import type { INamespace } from 'protobufjs';
import { SOURCE_PROTO_JSON } from './source-proto.json';
import type {
  CapabilitiesResponse,
  HealthResponse,
  InvokeRequest,
  LogsRangeRequest,
  LogsStreamsRequest,
  MetricsListRequest,
  MetricsRangeRequest,
  OperationDescriptorWire,
  RawResultWire,
  WindowSpecWire,
} from './schema';

export const SOURCE_PROTO_LOADER_OPTIONS: Options = {
  keepCase: true,
  longs: Number,
  enums: String,
  defaults: true,
  oneofs: true,
};

/** The generated `landfall.source.v1` package: the `Source` client constructor and its service definition. */
export interface SourceGrpcPackage {
  Source: ServiceClientConstructor & { service: ServiceDefinition };
}

/** Build the package definition from the embedded descriptor. Cheap enough to call per client. */
export function loadSourceGrpcPackage(): SourceGrpcPackage {
  const definition = fromJSON(SOURCE_PROTO_JSON as unknown as INamespace, SOURCE_PROTO_LOADER_OPTIONS);
  const loaded = loadPackageDefinition(definition) as unknown as { landfall: { source: { v1: SourceGrpcPackage } } };
  return loaded.landfall.source.v1;
}

// ---- wire shapes (keepCase: snake_case, JSON strings) ---------------------------------------

export interface WireTenantRef {
  ref: string;
}
export interface WireWindowBounds {
  from_ms: number;
  to_ms: number;
}
export interface WireWindowSpec {
  start: string;
  end: string;
  step?: string;
  format: string;
  step_format?: string;
  min_step_seconds?: number;
}
export interface WireOperationDescriptor {
  operation: string;
  description: string;
  params: Record<string, string>;
  kind: string;
  canonical?: string;
  window?: WireWindowSpec | null;
}
export interface WireCapabilitiesResponse {
  protocol_version: string;
  source: string;
  kinds: string[];
  operations: WireOperationDescriptor[];
}
export interface WireHealthResponse {
  ok: boolean;
  detail?: string;
}
export interface WireRawResult {
  source: string;
  operation: string;
  params_json: string;
  fetched_at: string;
  raw_json: string;
  partial?: boolean;
  error?: string;
  series_json?: string;
  entries_json?: string;
}
export interface WireInvokeRequest {
  operation: string;
  params_json: string;
  tenant: WireTenantRef;
}
export interface WireMetricsListRequest {
  namespace?: string;
  match?: string;
  tenant: WireTenantRef;
}
export interface WireMetricsRangeRequest {
  expr: string;
  window: WireWindowBounds;
  step?: number;
  tenant: WireTenantRef;
  selector_json?: string;
}
export interface WireLogsStreamsRequest {
  prefix?: string;
  label?: string;
  tenant: WireTenantRef;
}
export interface WireLogsRangeRequest {
  query: string;
  window: WireWindowBounds;
  limit?: number;
  tenant: WireTenantRef;
}

// ---- codec ---------------------------------------------------------------------------------

/** `undefined` and the proto3 default `''` both mean "absent" for an optional string. */
function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value !== 0 ? value : undefined;
}

function defined<T extends Record<string, unknown>>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined)) as T;
}

/** Encode a free-form value as the wire's JSON string. `undefined` encodes as `"null"`. */
export function encodeJson(value: unknown): string {
  return value === undefined ? 'null' : JSON.stringify(value);
}

/** Decode a wire JSON string; empty or absent decodes to `undefined`. */
export function decodeJson(json: string | undefined): unknown {
  if (!json) return undefined;
  return JSON.parse(json) as unknown;
}

function decodeRecord(json: string | undefined): Record<string, unknown> {
  const value = decodeJson(json);
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function toWireWindowSpec(w: WindowSpecWire): WireWindowSpec {
  return defined({
    start: w.start,
    end: w.end,
    step: w.step,
    format: w.format,
    step_format: w.stepFormat,
    min_step_seconds: w.minStepSeconds,
  });
}

export function fromWireWindowSpec(w: WireWindowSpec): WindowSpecWire {
  return defined({
    start: w.start,
    end: w.end,
    step: optionalString(w.step),
    format: w.format as WindowSpecWire['format'],
    stepFormat: optionalString(w.step_format) as WindowSpecWire['stepFormat'],
    minStepSeconds: optionalNumber(w.min_step_seconds),
  });
}

export function toWireDescriptor(d: OperationDescriptorWire): WireOperationDescriptor {
  return defined({
    operation: d.operation,
    description: d.description,
    params: d.params,
    kind: d.kind,
    canonical: d.canonical,
    window: d.window ? toWireWindowSpec(d.window) : undefined,
  });
}

export function fromWireDescriptor(d: WireOperationDescriptor): OperationDescriptorWire {
  return defined({
    operation: d.operation,
    description: d.description ?? '',
    params: d.params ?? {},
    kind: d.kind as OperationDescriptorWire['kind'],
    canonical: optionalString(d.canonical) as OperationDescriptorWire['canonical'],
    window: d.window ? fromWireWindowSpec(d.window) : undefined,
  });
}

export function toWireCapabilities(c: CapabilitiesResponse): WireCapabilitiesResponse {
  return {
    protocol_version: c.protocolVersion,
    source: c.source,
    kinds: c.kinds,
    operations: c.operations.map(toWireDescriptor),
  };
}

export function fromWireCapabilities(c: WireCapabilitiesResponse): CapabilitiesResponse {
  return {
    protocolVersion: c.protocol_version,
    source: c.source,
    kinds: (c.kinds ?? []) as CapabilitiesResponse['kinds'],
    operations: (c.operations ?? []).map(fromWireDescriptor),
  };
}

export function toWireHealth(h: HealthResponse): WireHealthResponse {
  return defined({ ok: h.ok, detail: h.detail });
}

export function fromWireHealth(h: WireHealthResponse): HealthResponse {
  return defined({ ok: Boolean(h.ok), detail: optionalString(h.detail) });
}

export function toWireRawResult(r: RawResultWire): WireRawResult {
  return defined({
    source: r.source,
    operation: r.operation,
    params_json: encodeJson(r.params),
    fetched_at: r.fetchedAt,
    raw_json: encodeJson(r.raw),
    partial: r.partial,
    error: r.error,
    series_json: r.series ? encodeJson(r.series) : undefined,
    entries_json: r.entries ? encodeJson(r.entries) : undefined,
  });
}

export function fromWireRawResult(r: WireRawResult): RawResultWire {
  const series = decodeJson(r.series_json);
  const entries = decodeJson(r.entries_json);
  return defined({
    source: r.source,
    operation: r.operation,
    params: decodeRecord(r.params_json),
    fetchedAt: r.fetched_at,
    raw: decodeJson(r.raw_json),
    partial: r.partial ? true : undefined,
    error: optionalString(r.error),
    series: Array.isArray(series) ? (series as RawResultWire['series']) : undefined,
    entries: Array.isArray(entries) ? (entries as RawResultWire['entries']) : undefined,
  });
}

export function toWireInvoke(q: InvokeRequest): WireInvokeRequest {
  return { operation: q.operation, params_json: encodeJson(q.params), tenant: { ref: q.tenant.ref } };
}

export function fromWireInvoke(q: WireInvokeRequest): InvokeRequest {
  return { operation: q.operation, params: decodeRecord(q.params_json), tenant: { ref: q.tenant?.ref ?? '' } };
}

export function toWireMetricsList(q: MetricsListRequest): WireMetricsListRequest {
  return defined({ namespace: q.namespace, match: q.match, tenant: { ref: q.tenant.ref } });
}

export function fromWireMetricsList(q: WireMetricsListRequest): MetricsListRequest {
  return defined({ namespace: optionalString(q.namespace), match: optionalString(q.match), tenant: { ref: q.tenant?.ref ?? '' } });
}

export function toWireMetricsRange(q: MetricsRangeRequest): WireMetricsRangeRequest {
  return defined({
    expr: q.expr,
    window: { from_ms: q.window.fromMs, to_ms: q.window.toMs },
    step: q.step,
    tenant: { ref: q.tenant.ref },
    selector_json: q.selector ? encodeJson(q.selector) : undefined,
  });
}

export function fromWireMetricsRange(q: WireMetricsRangeRequest): MetricsRangeRequest {
  const selector = decodeJson(q.selector_json);
  return defined({
    expr: q.expr ?? '',
    selector: selector !== null && typeof selector === 'object' ? (selector as Record<string, unknown>) : undefined,
    window: { fromMs: Number(q.window?.from_ms ?? 0), toMs: Number(q.window?.to_ms ?? 0) },
    step: optionalNumber(q.step),
    tenant: { ref: q.tenant?.ref ?? '' },
  });
}

export function toWireLogsStreams(q: LogsStreamsRequest): WireLogsStreamsRequest {
  return defined({ prefix: q.prefix, label: q.label, tenant: { ref: q.tenant.ref } });
}

export function fromWireLogsStreams(q: WireLogsStreamsRequest): LogsStreamsRequest {
  return defined({ prefix: optionalString(q.prefix), label: optionalString(q.label), tenant: { ref: q.tenant?.ref ?? '' } });
}

export function toWireLogsRange(q: LogsRangeRequest): WireLogsRangeRequest {
  return defined({
    query: q.query,
    window: { from_ms: q.window.fromMs, to_ms: q.window.toMs },
    limit: q.limit,
    tenant: { ref: q.tenant.ref },
  });
}

export function fromWireLogsRange(q: WireLogsRangeRequest): LogsRangeRequest {
  return defined({
    query: q.query ?? '',
    window: { fromMs: Number(q.window?.from_ms ?? 0), toMs: Number(q.window?.to_ms ?? 0) },
    limit: optionalNumber(q.limit),
    tenant: { ref: q.tenant?.ref ?? '' },
  });
}
