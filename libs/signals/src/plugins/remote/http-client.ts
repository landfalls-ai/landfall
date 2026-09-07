// http-client.ts, 20260906-204144-data-source-sdk (research R6, T053): the HTTP form of the
// Landfall Source Protocol over `fetch`. Bearer auth, a per-call deadline through
// `AbortSignal.timeout`, and a byte-counted body read that stops at the 4 MiB cap before the
// whole payload is buffered. Every response body is validated against the protocol schema, so
// a service that answers with the wrong shape is a `protocol` failure, not a runtime surprise
// deeper in the widget planner.

import { z } from 'zod';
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
  REMOTE_SOURCE_MAX_RESPONSE_BYTES,
  REMOTE_SOURCE_TIMEOUT_MS,
  SourceClientError,
  type SourceClient,
  type SourceClientOptions,
} from './client';

/** Read a response body up to the cap, or throw `too-large` as soon as it is exceeded. */
async function readCapped(response: Response, cap: number): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > cap) throw new SourceClientError('too-large', `response body ${declared} bytes exceeds ${cap}`);
  const body = response.body;
  if (body && typeof (body as { getReader?: unknown }).getReader === 'function') {
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        size += value.byteLength;
        if (size > cap) {
          await reader.cancel().catch(() => undefined);
          throw new SourceClientError('too-large', `response body exceeds ${cap} bytes`);
        }
        chunks.push(value);
      }
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > cap) throw new SourceClientError('too-large', `response body exceeds ${cap} bytes`);
  return text;
}

export class HttpSourceClient implements SourceClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly headers: Record<string, string>;

  constructor(private readonly options: SourceClientOptions) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && options.insecure)) {
      throw new SourceClientError('protocol', `remote source baseUrl must be https:// (got ${url.protocol}//); http:// is allowed only with insecure: true`);
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? REMOTE_SOURCE_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.headers = {
      accept: 'application/json',
      ...(options.bearerToken ? { authorization: `Bearer ${options.bearerToken}` } : {}),
    };
    if (!this.fetchImpl) throw new SourceClientError('transport', 'no fetch implementation available');
  }

  private async call<T>(method: 'GET' | 'POST', path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: body === undefined ? this.headers : { ...this.headers, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new SourceClientError('timeout', `remote source did not answer ${path} within ${this.timeoutMs} ms`);
      }
      throw new SourceClientError('transport', `remote source unreachable: ${(error as Error).message}`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new SourceClientError('credentials-rejected', `remote source refused the credential (HTTP ${response.status})`, response.status);
    }
    if (response.status === 404) {
      throw new SourceClientError('not-found', `remote source: ${await this.errorDetail(response)}`, 404);
    }
    if (!response.ok) {
      throw new SourceClientError('transport', `remote source HTTP ${response.status}: ${await this.errorDetail(response)}`, response.status);
    }
    const text = await readCapped(response, REMOTE_SOURCE_MAX_RESPONSE_BYTES);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new SourceClientError('protocol', `remote source ${path} did not return JSON`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new SourceClientError('protocol', `remote source ${path} response does not match the protocol: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
    }
    return parsed.data;
  }

  private async errorDetail(response: Response): Promise<string> {
    try {
      const text = await readCapped(response, 64 * 1024);
      const json = JSON.parse(text) as { error?: unknown };
      return typeof json.error === 'string' ? json.error : text.slice(0, 200);
    } catch {
      return `HTTP ${response.status}`;
    }
  }

  capabilities(): Promise<CapabilitiesResponse> {
    return this.call('GET', '/v1/capabilities', CapabilitiesResponseSchema);
  }

  health(): Promise<HealthResponse> {
    return this.call('GET', '/v1/health', HealthResponseSchema);
  }

  invoke(req: InvokeRequest): Promise<RawResultWire> {
    return this.call('POST', '/v1/invoke', RawResultSchema, req);
  }

  metricsList(req: MetricsListRequest): Promise<RawResultWire> {
    return this.call('POST', '/v1/metrics/list', RawResultSchema, req);
  }

  metricsRange(req: MetricsRangeRequest): Promise<RawResultWire> {
    return this.call('POST', '/v1/metrics/range', RawResultSchema, req);
  }

  logsStreams(req: LogsStreamsRequest): Promise<RawResultWire> {
    return this.call('POST', '/v1/logs/streams', RawResultSchema, req);
  }

  logsRange(req: LogsRangeRequest): Promise<RawResultWire> {
    return this.call('POST', '/v1/logs/range', RawResultSchema, req);
  }

  close(): void {
    // fetch holds no connection state of ours.
    void this.options;
  }
}
