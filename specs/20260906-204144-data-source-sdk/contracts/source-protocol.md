# Contract: Landfall Source Protocol v1

The wire twin of `MetricsSource` / `LogsSource` / `SourcePlugin`. Defined once as a Zod schema
(`libs/signals/src/protocol/schema.ts`), rendered as OpenAPI (`libs/signals/protocol/
source-protocol.openapi.yaml`, generated and committed) and as protobuf
(`libs/signals/proto/source.proto`, hand-written, drift-checked by a spec). This document is the
human summary; the schema is authoritative.

## Auth

- HTTP: `Authorization: Bearer <token>`; gRPC: `authorization: Bearer <token>` metadata.
- Optional mTLS: Landfall presents the client certificate stored on the connection.
- A service MUST answer 401/403 (HTTP) or `UNAUTHENTICATED`/`PERMISSION_DENIED` (gRPC) for a bad
  credential; Landfall maps both to a `partial` result with `error: 'credentials rejected'`.

## Shared shapes

```yaml
RawResult:
  source: string           # the service's own tag, echoed
  operation: string
  params: object
  fetchedAt: string        # RFC3339
  raw: any                 # verbatim provider payload (JSON string on gRPC)
  partial?: boolean
  error?: string
  series?: RawSeries[]     # optional shaped form, metrics
  entries?: LogEntry[]     # optional shaped form, logs
RawSeries: { label: string, unit?: string, points: [{ t: string, v: number }] }
LogEntry:  { t: string, line: string, labels?: {string: string}, stream?: string }
OperationDescriptor: { operation, description, params: {string: string}, kind: metrics|logs|changes|chat,
                       canonical?: list|range|streams, window?: WindowSpec }
WindowSpec: { start, end, step?, format: date|iso|epoch-s|epoch-ms|epoch-ns|grafana, stepFormat?, minStepSeconds? }
WindowBounds: { fromMs: integer, toMs: integer }
TenantRef: { ref: string }   # opaque per-connection id Landfall sends; never a tenant uuid
```

## Operations

| HTTP | gRPC rpc | Request | Response |
|---|---|---|---|
| `GET /v1/capabilities` | `Capabilities(Empty)` | | `{ protocolVersion: '1', source, kinds[], operations: OperationDescriptor[] }` |
| `GET /v1/health` | `Health(Empty)` | | `{ ok: boolean, detail?: string }` |
| `POST /v1/invoke` | `Invoke` | `{ operation, params, tenant: TenantRef }` | `RawResult` |
| `POST /v1/metrics/list` | `MetricsList` | `{ namespace?, match?, tenant }` | `RawResult` |
| `POST /v1/metrics/range` | `MetricsRange` | `{ expr, window: WindowBounds, step?, tenant }` | `RawResult` (+ `series?`) |
| `POST /v1/logs/streams` | `LogsStreams` | `{ prefix?, label?, tenant }` | `RawResult` |
| `POST /v1/logs/range` | `LogsRange` | `{ query, window: WindowBounds, limit?, tenant }` | `RawResult` (+ `entries?`) |

Rules:
- `capabilities.operations` MUST list every operation `invoke` accepts; an unknown operation is
  `404` / `NOT_FOUND`, which Landfall records as `partial`.
- A service that declares `kinds: ['metrics']` MUST implement `metrics/list` and `metrics/range`;
  same for logs. Landfall's conformance suite runs against the service before the wizard marks
  it connected.
- Responses larger than 4 MiB are truncated by Landfall into `partial` with `error: 'response too
  large'`; timeouts follow the bundled-source budget.
- `raw` on gRPC is a JSON string (the CXI precedent: `google.protobuf.Struct` is lossy).

## Triggering

A service opens an incident by POSTing `SourceTriggerPayload` to the organization's ingest door
(`POST /triggers`, `Authorization: Bearer <org ingest token>`):

```json
{ "landfallSource": "remote", "connectionId": "acme-metrics", "title": "checkout p99 > 2s",
  "severity": "sev2", "occurredAt": "2026-09-06T18:00:00Z", "entityHints": ["service:checkout"],
  "dedupKey": "checkout-p99-2026-09-06", "summary": "...", "url": "https://...", "kind": "trigger" }
```
`kind: 'recovery'` with the same `dedupKey` closes the alert through the existing recovery path.

## Versioning

`protocolVersion` is a string; v1 is additive-only. A service reporting an unknown major version
is refused at verify with a clear message.
