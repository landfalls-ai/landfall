// schema.ts, 20260906-204144-data-source-sdk (research R5, contracts/source-protocol.md):
// the Landfall Source Protocol v1, defined ONCE as Zod. Everything else about the protocol
// derives from this module: the OpenAPI document (`libs/signals/protocol/
// source-protocol.openapi.yaml`, rendered by `scripts/gen-protocol.mjs`) and the hand-written
// `libs/signals/proto/source.proto`, which `test/protocol-drift.spec.ts` checks field by field
// against these schemas. The wire twin of `SourcePlugin` / `MetricsSource` / `LogsSource`:
// every response is the `RawResult` envelope, optionally carrying the shaped `series` /
// `entries` views a source may offer (research R2).
//
// `.openapi()` metadata rides on the schemas so the generated document names its components
// and explains each field; `extendZodWithOpenApi` installs that method on this library's own
// Zod instance. 20260908-core-api-missing-runtime-dep: `@asteasolutions/zod-to-openapi` used to
// be resolved ONLY via the root package.json's devDependencies, pinned there against a
// DIFFERENT zod major (v4) than this library's own `zod: ^3.25.76` — hence the manual
// `declare module 'zod'` augmentation this comment used to describe, re-declaring `ZodType`
// locally so `.openapi()` would type-check against Zod 3's own shape regardless of which major
// the npm package's own bundled types resolved against. Moving `@asteasolutions/zod-to-openapi`
// into this library's OWN `dependencies` (matching how `@grpc/grpc-js` was already declared
// here — see that commit) makes pnpm resolve it paired against the SAME zod@3.25.76 instance
// this file imports, so the package's own built-in module augmentation now applies directly and
// the hand-rolled one is redundant (and started failing typecheck as an orphaned, non-merging
// declaration once the majors lined up — `ZodTypeDef` reported unused because nothing in that
// dead re-declaration was reachable through the real merge anymore).

import { z } from 'zod';
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';

extendZodWithOpenApi(z);

/** The protocol version this module describes. v1 is additive-only (contract, Versioning). */
export const SOURCE_PROTOCOL_VERSION = '1';

/** The closed kind vocabulary, mirrored from `model/raw.ts` so the wire form cannot drift. */
export const SourceKindSchema = z
  .enum(['metrics', 'logs', 'changes', 'chat'])
  .openapi('SourceKind', { description: 'What kind of signal an operation reads.' });

export const WindowFormatSchema = z
  .enum(['date', 'iso', 'epoch-s', 'epoch-ms', 'epoch-ns', 'grafana'])
  .openapi('WindowFormat', { description: 'How the source wants time bounds encoded.' });

export const WindowSpecSchema = z
  .object({
    start: z.string().min(1).openapi({ description: 'Param name for the range start.' }),
    end: z.string().min(1).openapi({ description: 'Param name for the range end.' }),
    step: z.string().min(1).optional().openapi({ description: 'Param name for the resolution step, when the source takes one.' }),
    format: WindowFormatSchema,
    stepFormat: z.enum(['seconds', 'duration']).optional().openapi({ description: 'Seconds as a number, or a duration string like "30s".' }),
    minStepSeconds: z.number().int().positive().optional().openapi({ description: 'A floor for the step.' }),
  })
  .openapi('WindowSpec', { description: 'How an operation names its time-range params.' });

export const WindowBoundsSchema = z
  .object({
    fromMs: z.number().int().nonnegative().openapi({ description: 'Range start, epoch milliseconds.' }),
    toMs: z.number().int().nonnegative().openapi({ description: 'Range end, epoch milliseconds.' }),
  })
  .openapi('WindowBounds', { description: 'A host-chosen, bounded time window.' });

export const TenantRefSchema = z
  .object({
    ref: z.string().min(1).openapi({ description: 'An opaque per-connection id Landfall sends; never a tenant uuid.' }),
  })
  .openapi('TenantRef');

export const RawSeriesPointSchema = z
  .object({
    t: z.string().datetime({ offset: true }).openapi({ description: 'ISO 8601 timestamp.' }),
    v: z.number().openapi({ description: 'A finite value.' }),
  })
  .openapi('RawSeriesPoint');

export const RawSeriesSchema = z
  .object({
    label: z.string(),
    unit: z.string().optional(),
    points: z.array(RawSeriesPointSchema).openapi({ description: 'Sorted ascending by t.' }),
  })
  .openapi('RawSeries', { description: 'One named series with real timestamps; the shape a chart widget renders.' });

export const LogEntrySchema = z
  .object({
    t: z.string().datetime({ offset: true }).openapi({ description: 'ISO 8601 timestamp.' }),
    line: z.string(),
    labels: z.record(z.string()).optional(),
    stream: z.string().optional(),
  })
  .openapi('LogEntry', { description: 'One log line with its timestamp; the shape a log widget renders.' });

export const RawResultSchema = z
  .object({
    source: z.string().min(1).openapi({ description: "The service's own source tag, echoed." }),
    operation: z.string().min(1),
    params: z.record(z.unknown()).openapi({ description: 'The params the operation ran with (provenance).' }),
    fetchedAt: z.string().datetime({ offset: true }).openapi({ description: 'RFC 3339, when the read completed.' }),
    raw: z.unknown().openapi({ description: 'The verbatim provider payload (a JSON string on gRPC).' }),
    partial: z.boolean().optional().openapi({ description: 'True when the read failed or was truncated.' }),
    error: z.string().optional().openapi({ description: 'What went wrong, present only when partial.' }),
    series: z.array(RawSeriesSchema).optional().openapi({ description: 'Optional shaped form for a metrics read.' }),
    entries: z.array(LogEntrySchema).optional().openapi({ description: 'Optional shaped form for a logs read.' }),
  })
  .openapi('RawResult', { description: 'The provenance envelope every read returns.' });

export const OperationDescriptorSchema = z
  .object({
    operation: z.string().min(1).openapi({ description: 'The name to pass to invoke.' }),
    description: z.string(),
    params: z.record(z.string()).openapi({ description: 'Per-param hints (name to hint), advisory only.' }),
    kind: SourceKindSchema,
    canonical: z.enum(['list', 'range', 'streams']).optional().openapi({ description: 'Marks the native operation behind a canonical call of its kind.' }),
    window: WindowSpecSchema.optional(),
  })
  .openapi('OperationDescriptor', { description: 'One read operation the service accepts through invoke.' });

export const CapabilitiesResponseSchema = z
  .object({
    protocolVersion: z.string().min(1).openapi({ description: 'A string; v1 is additive-only.' }),
    source: z.string().min(1).openapi({ description: "The service's own source tag." }),
    kinds: z.array(SourceKindSchema).openapi({ description: 'A service declaring metrics MUST implement metrics/list and metrics/range; same for logs.' }),
    operations: z.array(OperationDescriptorSchema).openapi({ description: 'MUST list every operation invoke accepts.' }),
  })
  .openapi('CapabilitiesResponse');

export const HealthResponseSchema = z
  .object({
    ok: z.boolean(),
    detail: z.string().optional(),
  })
  .openapi('HealthResponse');

export const InvokeRequestSchema = z
  .object({
    operation: z.string().min(1),
    params: z.record(z.unknown()).openapi({ description: 'Provider-shaped params, passed verbatim (a JSON string on gRPC).' }),
    tenant: TenantRefSchema,
  })
  .openapi('InvokeRequest');

export const MetricsListRequestSchema = z
  .object({
    namespace: z.string().optional(),
    match: z.string().optional(),
    tenant: TenantRefSchema,
  })
  .openapi('MetricsListRequest');

export const MetricsRangeRequestSchema = z
  .object({
    expr: z.string().openapi({ description: 'A query-language expression; may be empty when a selector is given.' }),
    selector: z.record(z.unknown()).optional().openapi({ description: 'Provider-shaped fields for a source that addresses a metric without a query language.' }),
    window: WindowBoundsSchema,
    step: z.number().positive().optional().openapi({ description: 'Resolution in seconds.' }),
    tenant: TenantRefSchema,
  })
  .openapi('MetricsRangeRequest');

export const LogsStreamsRequestSchema = z
  .object({
    prefix: z.string().optional(),
    label: z.string().optional(),
    tenant: TenantRefSchema,
  })
  .openapi('LogsStreamsRequest');

export const LogsRangeRequestSchema = z
  .object({
    query: z.string(),
    window: WindowBoundsSchema,
    limit: z.number().int().positive().optional(),
    tenant: TenantRefSchema,
  })
  .openapi('LogsRangeRequest');

export const SourceTriggerSeveritySchema = z.enum(['sev1', 'sev2', 'sev3', 'sev4']);

/** One link a hosted service sends with its trigger: a runbook, a dashboard, the alert's own
 * page, or a view of the evidence in the service's own product. */
export const SourceTriggerLinkSchema = z
  .object({
    label: z.string().min(1).max(120),
    url: z.string().url().openapi({ description: 'An http(s) URL. Anything else is dropped, never shown.' }),
    kind: z
      .enum(['runbook', 'dashboard', 'alert', 'link'])
      .optional()
      .openapi({ description: "What the link is. A `runbook` is read when the investigation starts. Default `link`." }),
  })
  .openapi('SourceTriggerLink');

/** What a hosted service POSTs to `POST /triggers` to open (or recover) an incident. */
export const SourceTriggerPayloadSchema = z
  .object({
    landfallSource: z.literal('remote').openapi({ description: 'The discriminator that routes the body to the remote branch.' }),
    connectionId: z.string().min(1).openapi({ description: "The organization's connection id for this service." }),
    title: z.string().min(1),
    severity: SourceTriggerSeveritySchema,
    occurredAt: z.string().datetime({ offset: true }).optional(),
    entityHints: z.array(z.string()).optional().openapi({ description: 'key:value hints, e.g. service:checkout.' }),
    dedupKey: z.string().min(1).optional().openapi({ description: 'The alert identity; repeats attach, a recovery with the same key closes the alert.' }),
    summary: z.string().optional(),
    url: z.string().url().optional(),
    kind: z.enum(['trigger', 'recovery']).optional(),
    links: z
      .array(SourceTriggerLinkSchema)
      .max(10)
      .optional()
      .openapi({ description: "Up to 10 links shown on the room's timeline with the alert that opened it." }),
  })
  .openapi('SourceTriggerPayload');

export type SourceKindWire = z.infer<typeof SourceKindSchema>;
export type WindowSpecWire = z.infer<typeof WindowSpecSchema>;
export type WindowBoundsWire = z.infer<typeof WindowBoundsSchema>;
export type TenantRef = z.infer<typeof TenantRefSchema>;
export type RawResultWire = z.infer<typeof RawResultSchema>;
export type OperationDescriptorWire = z.infer<typeof OperationDescriptorSchema>;
export type CapabilitiesResponse = z.infer<typeof CapabilitiesResponseSchema>;
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
export type InvokeRequest = z.infer<typeof InvokeRequestSchema>;
export type MetricsListRequest = z.infer<typeof MetricsListRequestSchema>;
export type MetricsRangeRequest = z.infer<typeof MetricsRangeRequestSchema>;
export type LogsStreamsRequest = z.infer<typeof LogsStreamsRequestSchema>;
export type LogsRangeRequest = z.infer<typeof LogsRangeRequestSchema>;
export type SourceTriggerPayload = z.infer<typeof SourceTriggerPayloadSchema>;
export type SourceTriggerLink = z.infer<typeof SourceTriggerLinkSchema>;

/** One protocol operation: its HTTP form, its gRPC rpc, and the schemas both carry. */
export interface SourceProtocolRoute {
  method: 'GET' | 'POST';
  path: string;
  rpc: string;
  summary: string;
  request?: z.ZodTypeAny;
  requestName?: string;
  response: z.ZodTypeAny;
  responseName: string;
}

/** The seven operations, in the contract's order. The generator and the drift spec both read this. */
export const SOURCE_PROTOCOL_ROUTES: readonly SourceProtocolRoute[] = [
  { method: 'GET', path: '/v1/capabilities', rpc: 'Capabilities', summary: 'What the service can read.', response: CapabilitiesResponseSchema, responseName: 'CapabilitiesResponse' },
  { method: 'GET', path: '/v1/health', rpc: 'Health', summary: 'Whether the service is reachable and healthy.', response: HealthResponseSchema, responseName: 'HealthResponse' },
  { method: 'POST', path: '/v1/invoke', rpc: 'Invoke', summary: 'Run one advertised operation with provider-shaped params.', request: InvokeRequestSchema, requestName: 'InvokeRequest', response: RawResultSchema, responseName: 'RawResult' },
  { method: 'POST', path: '/v1/metrics/list', rpc: 'MetricsList', summary: 'Which metric names exist.', request: MetricsListRequestSchema, requestName: 'MetricsListRequest', response: RawResultSchema, responseName: 'RawResult' },
  { method: 'POST', path: '/v1/metrics/range', rpc: 'MetricsRange', summary: 'A series over a window (may carry series).', request: MetricsRangeRequestSchema, requestName: 'MetricsRangeRequest', response: RawResultSchema, responseName: 'RawResult' },
  { method: 'POST', path: '/v1/logs/streams', rpc: 'LogsStreams', summary: 'Which log streams exist.', request: LogsStreamsRequestSchema, requestName: 'LogsStreamsRequest', response: RawResultSchema, responseName: 'RawResult' },
  { method: 'POST', path: '/v1/logs/range', rpc: 'LogsRange', summary: 'Log lines over a window (may carry entries).', request: LogsRangeRequestSchema, requestName: 'LogsRangeRequest', response: RawResultSchema, responseName: 'RawResult' },
];

/** Every named message schema, by the name the OpenAPI components and the proto messages share. */
export const SOURCE_PROTOCOL_MESSAGES: Readonly<Record<string, z.ZodTypeAny>> = {
  TenantRef: TenantRefSchema,
  WindowBounds: WindowBoundsSchema,
  WindowSpec: WindowSpecSchema,
  RawSeriesPoint: RawSeriesPointSchema,
  RawSeries: RawSeriesSchema,
  LogEntry: LogEntrySchema,
  RawResult: RawResultSchema,
  OperationDescriptor: OperationDescriptorSchema,
  CapabilitiesResponse: CapabilitiesResponseSchema,
  HealthResponse: HealthResponseSchema,
  InvokeRequest: InvokeRequestSchema,
  MetricsListRequest: MetricsListRequestSchema,
  MetricsRangeRequest: MetricsRangeRequestSchema,
  LogsStreamsRequest: LogsStreamsRequestSchema,
  LogsRangeRequest: LogsRangeRequestSchema,
  SourceTriggerPayload: SourceTriggerPayloadSchema,
};

/** True when a reported `protocolVersion` has the major this module speaks (v1 is additive-only). */
export function isSupportedProtocolVersion(version: unknown): boolean {
  if (typeof version !== 'string') return false;
  const major = version.trim().split('.')[0];
  return major === SOURCE_PROTOCOL_VERSION;
}
