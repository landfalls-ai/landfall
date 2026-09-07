// client.ts, 20260906-204144-data-source-sdk (research R6, T053): the transport-neutral
// `SourceClient` the remote plugin talks to, implemented once per wire form
// (`http-client.ts`, `grpc-client.ts`). Both map a bad credential to `credentials-rejected`
// and an oversized response to `too-large` so the plugin can surface the contract's exact
// error strings ("credentials rejected", "response too large") whichever transport is in use.

import type {
  CapabilitiesResponse,
  HealthResponse,
  InvokeRequest,
  LogsRangeRequest,
  LogsStreamsRequest,
  MetricsListRequest,
  MetricsRangeRequest,
  RawResultWire,
} from '../../protocol/schema';

/**
 * The per-call and per-connection budget for a remote read, in milliseconds. The bundled
 * sources share the signals-data-proxy's budget for a widget read; that proxy carries no
 * named constant of its own (the sandbox bounds the module, the SDK clients bound the read),
 * so this is the one place the number is written down. A hosted source that cannot answer
 * inside it is recorded as `partial`, never awaited further.
 */
export const REMOTE_SOURCE_TIMEOUT_MS = 30_000;

/** Responses above this are refused as `partial` with error `response too large` (contract). */
export const REMOTE_SOURCE_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export type SourceClientErrorKind =
  | 'credentials-rejected'
  | 'not-found'
  | 'too-large'
  | 'timeout'
  | 'transport'
  | 'protocol';

/** A typed failure from either transport; the plugin turns it into the envelope's `error`. */
export class SourceClientError extends Error {
  constructor(
    readonly kind: SourceClientErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'SourceClientError';
  }

  /** The contract's error string for this failure, as Landfall records it. */
  get contractMessage(): string {
    switch (this.kind) {
      case 'credentials-rejected':
        return 'credentials rejected';
      case 'too-large':
        return 'response too large';
      default:
        return this.message;
    }
  }
}

export interface SourceClientOptions {
  /** `https://host[:port]` (HTTP) or `host:port` / `grpcs://host:port` (gRPC). */
  baseUrl: string;
  bearerToken?: string;
  /** PEM client certificate and key for mTLS, when the connection stores them. */
  clientCert?: string;
  clientKey?: string;
  /** PEM root certificates; absent means the platform's trust store. */
  rootCerts?: string;
  /** Per-call deadline; default {@link REMOTE_SOURCE_TIMEOUT_MS}. */
  timeoutMs?: number;
  /**
   * Allow a plaintext channel (`http://`, `grpc://`, or a bare `host:port`). For tests and a
   * developer's local reference server only; a production connection stores an https/grpcs URL.
   */
  insecure?: boolean;
  /** HTTP only: an injected fetch (tests). */
  fetchImpl?: typeof fetch;
}

/** The seven protocol operations, one method each, plus a way to release the transport. */
export interface SourceClient {
  capabilities(): Promise<CapabilitiesResponse>;
  health(): Promise<HealthResponse>;
  invoke(req: InvokeRequest): Promise<RawResultWire>;
  metricsList(req: MetricsListRequest): Promise<RawResultWire>;
  metricsRange(req: MetricsRangeRequest): Promise<RawResultWire>;
  logsStreams(req: LogsStreamsRequest): Promise<RawResultWire>;
  logsRange(req: LogsRangeRequest): Promise<RawResultWire>;
  close(): void;
}
