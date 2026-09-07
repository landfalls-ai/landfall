// reference-server.ts, 20260906-204144-data-source-sdk (research R5, T052): a reference
// implementation of the Landfall Source Protocol serving BOTH transports (Node `http` and
// `@grpc/grpc-js`) over any in-process `SourcePlugin`, by default the deterministic fake
// source. It is what the conformance suite runs the remote plugin against, what a developer
// points a first `remote-source` connection at (quickstart §5), and the executable form of
// contracts/source-protocol.md: every rule there (bearer auth, 404/NOT_FOUND on an unknown
// operation, kinds implying the canonical calls, optional series/entries) is visible here.
//
// The gRPC side loads the embedded descriptor through `fromJSON()` (never the .proto path),
// so this file runs identically under ts-node, Jest and a bundle.

import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Metadata, Server as GrpcServer, ServerCredentials, status as GrpcStatus, type ServerUnaryCall, type sendUnaryData } from '@grpc/grpc-js';
import { kindsOf } from '../registry/registry';
import type { RawResult, TenantContext } from '../model/raw';
import { isLogsSource, isMetricsSource } from '../plugins/kinds';
import type { SourcePlugin } from '../plugins/plugin';
import { FakeSourcePlugin } from '../plugins/fake/fake.plugin';
import {
  InvokeRequestSchema,
  LogsRangeRequestSchema,
  LogsStreamsRequestSchema,
  MetricsListRequestSchema,
  MetricsRangeRequestSchema,
  SOURCE_PROTOCOL_VERSION,
  type CapabilitiesResponse,
  type HealthResponse,
  type InvokeRequest,
  type LogsRangeRequest,
  type LogsStreamsRequest,
  type MetricsListRequest,
  type MetricsRangeRequest,
  type RawResultWire,
} from './schema';
import {
  fromWireInvoke,
  fromWireLogsRange,
  fromWireLogsStreams,
  fromWireMetricsList,
  fromWireMetricsRange,
  loadSourceGrpcPackage,
  toWireCapabilities,
  toWireHealth,
  toWireRawResult,
  type WireInvokeRequest,
  type WireLogsRangeRequest,
  type WireLogsStreamsRequest,
  type WireMetricsListRequest,
  type WireMetricsRangeRequest,
} from './wire';

/** The bearer token the reference server accepts when none is configured (quickstart §5). */
export const REFERENCE_SERVER_DEFAULT_TOKEN = 'dev-token';

/** The largest request body the HTTP side reads (a protocol request is a few hundred bytes). */
const MAX_REQUEST_BYTES = 1024 * 1024;

export interface ReferenceServerOptions {
  /** 0 (default) picks an ephemeral port; `undefined` disables the HTTP transport. */
  httpPort?: number;
  /** 0 (default) picks an ephemeral port; `undefined` disables the gRPC transport. */
  grpcPort?: number;
  /** The bearer token both transports require. Default `dev-token`. */
  token?: string;
  /** The in-process source served over the wire. Default: the fake source. */
  plugin?: SourcePlugin;
  /** Interface to bind. Default loopback. */
  host?: string;
}

export interface ReferenceServer {
  /** `http://host:port` when the HTTP transport is up. */
  httpUrl?: string;
  /** `host:port` when the gRPC transport is up (plaintext; pair it with `insecure: true`). */
  grpcAddress?: string;
  /** The capabilities document both transports serve. */
  capabilities: CapabilitiesResponse;
  stop(): Promise<void>;
}

/** The `unknown operation` refusal both transports map to their not-found status. */
class UnknownOperationError extends Error {}

/**
 * The transport-independent core: the seven protocol operations over one plugin. Each call
 * returns the protocol's `RawResult`; a canonical call also attaches the shaped view when the
 * plugin offers one, which is how a Landfall-side consumer gets `series`/`entries` without
 * knowing the provider payload.
 */
export class ReferenceSourceService {
  readonly capabilities: CapabilitiesResponse;
  private readonly known: Set<string>;

  constructor(private readonly plugin: SourcePlugin = new FakeSourcePlugin({ seed: 'reference' })) {
    const operations = plugin.operations();
    this.known = new Set(operations.map((d) => d.operation));
    this.capabilities = {
      protocolVersion: SOURCE_PROTOCOL_VERSION,
      source: plugin.source,
      kinds: kindsOf(operations),
      operations: operations.map((d) => ({
        operation: d.operation,
        description: d.description,
        params: d.params,
        kind: d.kind,
        ...(d.canonical ? { canonical: d.canonical } : {}),
        ...(d.window ? { window: d.window } : {}),
      })),
    };
  }

  health(): HealthResponse {
    return { ok: true, detail: `${this.plugin.source} reference server` };
  }

  private ctx(ref: string): TenantContext {
    // The ref is opaque to the service; it scopes the read and is audited as the actor.
    return { tenantId: ref, actorId: `remote:${ref}` };
  }

  private static envelope(result: RawResult, extra: Partial<RawResultWire> = {}): RawResultWire {
    return {
      source: result.source,
      operation: result.operation,
      params: result.params,
      fetchedAt: result.fetchedAt,
      raw: result.raw,
      ...(result.partial ? { partial: true } : {}),
      ...(result.error ? { error: result.error } : {}),
      ...extra,
    };
  }

  async invoke(q: InvokeRequest): Promise<RawResultWire> {
    if (!this.known.has(q.operation)) throw new UnknownOperationError(`unknown operation "${q.operation}"`);
    return ReferenceSourceService.envelope(await this.plugin.invoke(q.operation, q.params, this.ctx(q.tenant.ref)));
  }

  async metricsList(q: MetricsListRequest): Promise<RawResultWire> {
    if (!isMetricsSource(this.plugin)) throw new UnknownOperationError('this source declares no metrics kind');
    const filter = { ...(q.namespace ? { namespace: q.namespace } : {}), ...(q.match ? { match: q.match } : {}) };
    return ReferenceSourceService.envelope(await this.plugin.metrics.list(filter, this.ctx(q.tenant.ref)));
  }

  async metricsRange(q: MetricsRangeRequest): Promise<RawResultWire> {
    if (!isMetricsSource(this.plugin)) throw new UnknownOperationError('this source declares no metrics kind');
    const result = await this.plugin.metrics.range(
      { ...(q.expr ? { expr: q.expr } : {}), ...(q.selector ? { selector: q.selector } : {}), window: q.window, ...(q.step ? { step: q.step } : {}) },
      this.ctx(q.tenant.ref),
    );
    const series = this.plugin.metrics.toSeries?.(result.raw);
    return ReferenceSourceService.envelope(result, series && series.length > 0 ? { series } : {});
  }

  async logsStreams(q: LogsStreamsRequest): Promise<RawResultWire> {
    if (!isLogsSource(this.plugin)) throw new UnknownOperationError('this source declares no logs kind');
    const filter = { ...(q.prefix ? { prefix: q.prefix } : {}), ...(q.label ? { label: q.label } : {}) };
    return ReferenceSourceService.envelope(await this.plugin.logs.streams(filter, this.ctx(q.tenant.ref)));
  }

  async logsRange(q: LogsRangeRequest): Promise<RawResultWire> {
    if (!isLogsSource(this.plugin)) throw new UnknownOperationError('this source declares no logs kind');
    const result = await this.plugin.logs.range({ query: q.query, window: q.window, ...(q.limit ? { limit: q.limit } : {}) }, this.ctx(q.tenant.ref));
    const entries = this.plugin.logs.toEntries?.(result.raw);
    return ReferenceSourceService.envelope(result, entries && entries.length > 0 ? { entries } : {});
  }
}

// ---- HTTP transport --------------------------------------------------------------------------

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        rejectPromise(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectPromise);
  });
}

function send(res: ServerResponse, statusCode: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(statusCode, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function bearerOf(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return undefined;
  const [scheme, token] = value.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token.trim() : undefined;
}

function createHttpHandler(service: ReferenceSourceService, token: string) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const route = `${req.method ?? 'GET'} ${url.pathname}`;
    if (bearerOf(req.headers['authorization']) !== token) {
      send(res, 401, { error: 'unauthorized' });
      return;
    }
    try {
      switch (route) {
        case 'GET /v1/capabilities':
          send(res, 200, service.capabilities);
          return;
        case 'GET /v1/health':
          send(res, 200, service.health());
          return;
        case 'POST /v1/invoke':
          send(res, 200, await service.invoke(InvokeRequestSchema.parse(JSON.parse(await readBody(req)))));
          return;
        case 'POST /v1/metrics/list':
          send(res, 200, await service.metricsList(MetricsListRequestSchema.parse(JSON.parse(await readBody(req)))));
          return;
        case 'POST /v1/metrics/range':
          send(res, 200, await service.metricsRange(MetricsRangeRequestSchema.parse(JSON.parse(await readBody(req)))));
          return;
        case 'POST /v1/logs/streams':
          send(res, 200, await service.logsStreams(LogsStreamsRequestSchema.parse(JSON.parse(await readBody(req)))));
          return;
        case 'POST /v1/logs/range':
          send(res, 200, await service.logsRange(LogsRangeRequestSchema.parse(JSON.parse(await readBody(req)))));
          return;
        default:
          send(res, 404, { error: `no such route: ${route}` });
      }
    } catch (error) {
      if (error instanceof UnknownOperationError) {
        send(res, 404, { error: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      // A body that does not parse, or fails the schema, is the caller's error; anything the
      // plugin threw is the service's.
      const isCaller = error instanceof SyntaxError || (error as { issues?: unknown }).issues !== undefined || message === 'request body too large';
      send(res, isCaller ? 400 : 500, { error: message });
    }
  };
}

// ---- gRPC transport --------------------------------------------------------------------------

function grpcError(error: unknown): { code: GrpcStatus; message: string } {
  if (error instanceof UnknownOperationError) return { code: GrpcStatus.NOT_FOUND, message: error.message };
  const message = error instanceof Error ? error.message : String(error);
  return { code: (error as { issues?: unknown }).issues !== undefined ? GrpcStatus.INVALID_ARGUMENT : GrpcStatus.INTERNAL, message };
}

function createGrpcImplementation(service: ReferenceSourceService, token: string) {
  const authorized = (metadata: Metadata): boolean => {
    const value = metadata.get('authorization')[0];
    return typeof value === 'string' && bearerOf(value) === token;
  };
  const unary =
    <Req, Res>(handler: (req: Req) => Promise<Res> | Res) =>
    (call: ServerUnaryCall<Req, Res>, callback: sendUnaryData<Res>): void => {
      if (!authorized(call.metadata)) {
        callback({ code: GrpcStatus.UNAUTHENTICATED, message: 'unauthorized' } as never, null);
        return;
      }
      Promise.resolve()
        .then(() => handler(call.request))
        .then((res) => callback(null, res))
        .catch((error: unknown) => callback(grpcError(error) as never, null));
    };
  return {
    Capabilities: unary(() => toWireCapabilities(service.capabilities)),
    Health: unary(() => toWireHealth(service.health())),
    Invoke: unary((req: WireInvokeRequest) => service.invoke(InvokeRequestSchema.parse(fromWireInvoke(req))).then(toWireRawResult)),
    MetricsList: unary((req: WireMetricsListRequest) => service.metricsList(MetricsListRequestSchema.parse(fromWireMetricsList(req))).then(toWireRawResult)),
    MetricsRange: unary((req: WireMetricsRangeRequest) => service.metricsRange(MetricsRangeRequestSchema.parse(fromWireMetricsRange(req))).then(toWireRawResult)),
    LogsStreams: unary((req: WireLogsStreamsRequest) => service.logsStreams(LogsStreamsRequestSchema.parse(fromWireLogsStreams(req))).then(toWireRawResult)),
    LogsRange: unary((req: WireLogsRangeRequest) => service.logsRange(LogsRangeRequestSchema.parse(fromWireLogsRange(req))).then(toWireRawResult)),
  };
}

// ---- lifecycle -----------------------------------------------------------------------------

function listenHttp(server: HttpServer, host: string, port: number): Promise<number> {
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(port, host, () => resolvePromise((server.address() as AddressInfo).port));
  });
}

function bindGrpc(server: GrpcServer, address: string): Promise<number> {
  return new Promise((resolvePromise, rejectPromise) => {
    server.bindAsync(address, ServerCredentials.createInsecure(), (error, port) => (error ? rejectPromise(error) : resolvePromise(port)));
  });
}

/** Start the reference server on both transports (each on an ephemeral port by default). */
export async function startReferenceServer(options: ReferenceServerOptions = {}): Promise<ReferenceServer> {
  const host = options.host ?? '127.0.0.1';
  const token = options.token ?? REFERENCE_SERVER_DEFAULT_TOKEN;
  const service = new ReferenceSourceService(options.plugin);
  const httpPort = 'httpPort' in options ? options.httpPort : 0;
  const grpcPort = 'grpcPort' in options ? options.grpcPort : 0;

  let httpServer: HttpServer | undefined;
  let httpUrl: string | undefined;
  if (httpPort !== undefined) {
    const handler = createHttpHandler(service, token);
    httpServer = createServer((req, res) => void handler(req, res));
    const port = await listenHttp(httpServer, host, httpPort);
    httpUrl = `http://${host}:${port}`;
  }

  let grpcServer: GrpcServer | undefined;
  let grpcAddress: string | undefined;
  if (grpcPort !== undefined) {
    grpcServer = new GrpcServer();
    grpcServer.addService(loadSourceGrpcPackage().Source.service, createGrpcImplementation(service, token));
    const port = await bindGrpc(grpcServer, `${host}:${grpcPort}`);
    grpcAddress = `${host}:${port}`;
  }

  return {
    ...(httpUrl ? { httpUrl } : {}),
    ...(grpcAddress ? { grpcAddress } : {}),
    capabilities: service.capabilities,
    async stop() {
      await Promise.all([
        new Promise<void>((resolvePromise) => (httpServer ? httpServer.close(() => resolvePromise()) : resolvePromise())),
        new Promise<void>((resolvePromise) => (grpcServer ? grpcServer.tryShutdown(() => resolvePromise()) : resolvePromise())),
      ]);
      grpcServer?.forceShutdown();
    },
  };
}

/**
 * CLI entry (quickstart §5): `ts-node libs/signals/src/protocol/reference-server.ts` or, once
 * built, `node reference-server.js`. Env: `HTTP_PORT` (default 8787), `GRPC_PORT` (default
 * 50051), `SOURCE_TOKEN` (default `dev-token`), `FAKE_SEED`.
 */
if (require.main === module) {
  void startReferenceServer({
    httpPort: Number(process.env['HTTP_PORT'] ?? 8787),
    grpcPort: Number(process.env['GRPC_PORT'] ?? 50051),
    token: process.env['SOURCE_TOKEN'] ?? REFERENCE_SERVER_DEFAULT_TOKEN,
    host: process.env['HOST'] ?? '127.0.0.1',
    plugin: new FakeSourcePlugin({ seed: process.env['FAKE_SEED'] ?? 'reference' }),
  }).then((server) => {
    process.stdout.write(`Landfall reference source: http ${server.httpUrl ?? '-'}  grpc ${server.grpcAddress ?? '-'}  (bearer ${process.env['SOURCE_TOKEN'] ? 'from SOURCE_TOKEN' : REFERENCE_SERVER_DEFAULT_TOKEN})\n`);
    const shutdown = () => void server.stop().then(() => process.exit(0));
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}
