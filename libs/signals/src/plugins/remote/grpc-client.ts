// grpc-client.ts, 20260906-204144-data-source-sdk (research R6, T053): the gRPC form of the
// Landfall Source Protocol over `@grpc/grpc-js`. The package definition comes from the
// embedded descriptor (`protocol/wire.ts`, `fromJSON`), never a .proto path, so this runs in
// the bundle. Channel credentials are `createSsl(rootCerts?, clientKey?, clientCert?)`
// combined with `createFromMetadataGenerator` carrying the bearer, so the token rides every
// call as `authorization` metadata; a plaintext channel is only built for an `insecure`
// connection (tests, the local reference server). Every call carries a deadline.

import {
  credentials,
  status as GrpcStatus,
  type ChannelCredentials,
  type Client,
  type ServiceError,
} from '@grpc/grpc-js';
import { Metadata } from '@grpc/grpc-js';
import {
  CapabilitiesResponseSchema,
  HealthResponseSchema,
  RawResultSchema,
  type CapabilitiesResponse,
  type HealthResponse,
  type InvokeRequest,
  type LogsRangeRequest,
  type LogsStreamsRequest,
  type MetricsListRequest,
  type MetricsRangeRequest,
  type RawResultWire,
} from '../../protocol/schema';
import {
  fromWireCapabilities,
  fromWireHealth,
  fromWireRawResult,
  loadSourceGrpcPackage,
  toWireInvoke,
  toWireLogsRange,
  toWireLogsStreams,
  toWireMetricsList,
  toWireMetricsRange,
  type WireCapabilitiesResponse,
  type WireHealthResponse,
  type WireRawResult,
} from '../../protocol/wire';
import {
  REMOTE_SOURCE_MAX_RESPONSE_BYTES,
  REMOTE_SOURCE_TIMEOUT_MS,
  SourceClientError,
  type SourceClient,
  type SourceClientOptions,
} from './client';

/** The subset of the generated client this file calls: unary, callback-style methods. */
type UnaryMethod = (req: unknown, metadata: Metadata, options: { deadline: Date }, cb: (err: ServiceError | null, res: unknown) => void) => void;
type RawSourceClient = Client & Record<'Capabilities' | 'Health' | 'Invoke' | 'MetricsList' | 'MetricsRange' | 'LogsStreams' | 'LogsRange', UnaryMethod>;

/** `host:port` from the stored URL forms: `grpcs://h:p`, `grpc://h:p`, `https://h:p`, `http://h:p`, or bare `h:p`. */
export function parseGrpcEndpoint(baseUrl: string): { address: string; plaintext: boolean } {
  const match = /^([a-z][a-z0-9+.-]*):\/\/(.+?)\/?$/i.exec(baseUrl.trim());
  if (!match) return { address: baseUrl.trim().replace(/\/+$/, ''), plaintext: true };
  const scheme = match[1].toLowerCase();
  if (scheme === 'grpcs' || scheme === 'https') return { address: match[2], plaintext: false };
  if (scheme === 'grpc' || scheme === 'http') return { address: match[2], plaintext: true };
  throw new SourceClientError('protocol', `unsupported gRPC endpoint scheme "${scheme}://"`);
}

function buildCredentials(options: SourceClientOptions, plaintext: boolean): ChannelCredentials {
  if (plaintext) {
    if (!options.insecure) {
      throw new SourceClientError('protocol', 'remote source gRPC endpoint must be grpcs:// (a plaintext endpoint is allowed only with insecure: true)');
    }
    // A plaintext channel cannot carry call credentials in grpc-js; the bearer goes on each
    // call's metadata instead (see `call()` below), so the local reference server still sees it.
    return credentials.createInsecure();
  }
  const ssl = credentials.createSsl(
    options.rootCerts ? Buffer.from(options.rootCerts) : null,
    options.clientKey ? Buffer.from(options.clientKey) : null,
    options.clientCert ? Buffer.from(options.clientCert) : null,
  );
  if (!options.bearerToken) return ssl;
  const token = options.bearerToken;
  const bearer = credentials.createFromMetadataGenerator((_params, callback) => {
    const metadata = new Metadata();
    metadata.set('authorization', `Bearer ${token}`);
    callback(null, metadata);
  });
  return credentials.combineChannelCredentials(ssl, bearer);
}

export class GrpcSourceClient implements SourceClient {
  private readonly client: RawSourceClient;
  private readonly timeoutMs: number;
  private readonly plaintextBearer?: string;

  constructor(options: SourceClientOptions) {
    const { address, plaintext } = parseGrpcEndpoint(options.baseUrl);
    const channelCredentials = buildCredentials(options, plaintext);
    this.plaintextBearer = plaintext ? options.bearerToken : undefined;
    this.timeoutMs = options.timeoutMs ?? REMOTE_SOURCE_TIMEOUT_MS;
    const { Source } = loadSourceGrpcPackage();
    this.client = new Source(address, channelCredentials, {
      'grpc.max_receive_message_length': REMOTE_SOURCE_MAX_RESPONSE_BYTES,
      'grpc.max_send_message_length': REMOTE_SOURCE_MAX_RESPONSE_BYTES,
    }) as unknown as RawSourceClient;
  }

  private call<TWire>(method: keyof RawSourceClient & string, req: unknown): Promise<TWire> {
    const metadata = new Metadata();
    if (this.plaintextBearer) metadata.set('authorization', `Bearer ${this.plaintextBearer}`);
    const deadline = new Date(Date.now() + this.timeoutMs);
    return new Promise<TWire>((resolvePromise, rejectPromise) => {
      (this.client[method] as UnaryMethod)(req, metadata, { deadline }, (error, res) => {
        if (error) rejectPromise(GrpcSourceClient.toClientError(error, method));
        else resolvePromise(res as TWire);
      });
    });
  }

  private static toClientError(error: ServiceError, method: string): SourceClientError {
    switch (error.code) {
      case GrpcStatus.UNAUTHENTICATED:
      case GrpcStatus.PERMISSION_DENIED:
        return new SourceClientError('credentials-rejected', `remote source refused the credential (${GrpcStatus[error.code]})`, error.code);
      case GrpcStatus.NOT_FOUND:
        return new SourceClientError('not-found', `remote source: ${error.details || error.message}`, error.code);
      case GrpcStatus.RESOURCE_EXHAUSTED:
        return new SourceClientError('too-large', `remote source ${method} response exceeds ${REMOTE_SOURCE_MAX_RESPONSE_BYTES} bytes`, error.code);
      case GrpcStatus.DEADLINE_EXCEEDED:
        return new SourceClientError('timeout', `remote source did not answer ${method} within the deadline`, error.code);
      case GrpcStatus.UNAVAILABLE:
      case GrpcStatus.CANCELLED:
        return new SourceClientError('transport', `remote source unreachable: ${error.details || error.message}`, error.code);
      default:
        return new SourceClientError('transport', `remote source ${method} failed: ${error.details || error.message}`, error.code);
    }
  }

  private static validate<T>(value: unknown, parse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } }, what: string): T {
    const parsed = parse(value);
    if (!parsed.success) throw new SourceClientError('protocol', `remote source ${what} response does not match the protocol: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
    return parsed.data;
  }

  async capabilities(): Promise<CapabilitiesResponse> {
    const wire = await this.call<WireCapabilitiesResponse>('Capabilities', {});
    return GrpcSourceClient.validate(fromWireCapabilities(wire), (v) => CapabilitiesResponseSchema.safeParse(v), 'Capabilities');
  }

  async health(): Promise<HealthResponse> {
    const wire = await this.call<WireHealthResponse>('Health', {});
    return GrpcSourceClient.validate(fromWireHealth(wire), (v) => HealthResponseSchema.safeParse(v), 'Health');
  }

  private async rawCall(method: keyof RawSourceClient & string, req: unknown): Promise<RawResultWire> {
    const wire = await this.call<WireRawResult>(method, req);
    return GrpcSourceClient.validate(fromWireRawResult(wire), (v) => RawResultSchema.safeParse(v), method);
  }

  invoke(req: InvokeRequest): Promise<RawResultWire> {
    return this.rawCall('Invoke', toWireInvoke(req));
  }

  metricsList(req: MetricsListRequest): Promise<RawResultWire> {
    return this.rawCall('MetricsList', toWireMetricsList(req));
  }

  metricsRange(req: MetricsRangeRequest): Promise<RawResultWire> {
    return this.rawCall('MetricsRange', toWireMetricsRange(req));
  }

  logsStreams(req: LogsStreamsRequest): Promise<RawResultWire> {
    return this.rawCall('LogsStreams', toWireLogsStreams(req));
  }

  logsRange(req: LogsRangeRequest): Promise<RawResultWire> {
    return this.rawCall('LogsRange', toWireLogsRange(req));
  }

  close(): void {
    this.client.close();
  }
}
