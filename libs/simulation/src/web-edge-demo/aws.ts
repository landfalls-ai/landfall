// web-edge-demo AWS writer: every request the demo makes goes through one pacer,
// one retry policy and one per-minute ledger.
//
// The shared sandbox sits behind a Caddy limit of 20 requests per 10 s per IP, and
// the people investigating on camera share that IP budget with this process. So:
//   - a sliding-window pacer (default 8 requests per 10 s, at least 250 ms apart);
//   - SDK-internal retries are off (maxAttempts 1) so every attempt is paced and
//     counted here, and throttling (HTTP 429, ThrottlingException, SlowDown) or a
//     transient 5xx / network error backs off exponentially instead of crashing,
//     pausing the whole pacer, not just the one call;
//   - writes are batched: one PutMetricData per namespace per call (up to 1000
//     datums), one PutLogEvents per log stream.
//
// Dev/demo only: it refuses a real AWS endpoint and only ever talks to LocalStack.

import { CloudWatchClient, PutMetricDataCommand, type MetricDatum, type StandardUnit } from '@aws-sdk/client-cloudwatch';
import {
  CloudWatchLogsClient,
  CreateLogGroupCommand,
  CreateLogStreamCommand,
  DeleteLogGroupCommand,
  PutLogEventsCommand,
  type InputLogEvent,
} from '@aws-sdk/client-cloudwatch-logs';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutBucketPolicyCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { LogEvent, MetricPoint } from './story';

export interface DemoAwsConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface PacingOptions {
  /** Requests allowed in any `windowMs` window (default 8, the sandbox allows 20 per 10 s). */
  maxPerWindow: number;
  windowMs: number;
  /** Minimum spacing between two requests. */
  minGapMs: number;
  /** Attempts per call, including the first. */
  maxAttempts: number;
  /** First backoff; doubles per attempt up to `maxBackoffMs`. */
  baseBackoffMs: number;
  maxBackoffMs: number;
  /** Datums per PutMetricData (the API allows 1000). */
  metricBatch: number;
}

export const DEFAULT_PACING: PacingOptions = {
  maxPerWindow: 8,
  windowMs: 10_000,
  minGapMs: 250,
  maxAttempts: 6,
  baseBackoffMs: 2_000,
  maxBackoffMs: 30_000,
  metricBatch: 1000,
};

export type Sleep = (ms: number) => Promise<void>;
export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sliding-window pacer. `penalize` blocks every caller (the budget is per IP, not per call). */
export class RequestPacer {
  private readonly sent: number[] = [];
  private blockedUntil = 0;

  constructor(
    private readonly opts: Pick<PacingOptions, 'maxPerWindow' | 'windowMs' | 'minGapMs'>,
    private readonly now: () => number = Date.now,
    private readonly sleep: Sleep = realSleep,
  ) {}

  async acquire(): Promise<void> {
    for (;;) {
      const t = this.now();
      while (this.sent.length > 0 && this.sent[0] <= t - this.opts.windowMs) this.sent.shift();
      const last = this.sent[this.sent.length - 1];
      let wait = Math.max(0, this.blockedUntil - t);
      if (last !== undefined) wait = Math.max(wait, last + this.opts.minGapMs - t);
      if (this.sent.length >= this.opts.maxPerWindow) wait = Math.max(wait, this.sent[0] + this.opts.windowMs - t);
      if (wait <= 0) {
        this.sent.push(t);
        return;
      }
      await this.sleep(wait);
    }
  }

  penalize(ms: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + ms);
  }
}

/** Requests per wall-clock minute, per operation, plus throttled/failed attempts. */
export class RequestLedger {
  private readonly minutes = new Map<number, Map<string, number>>();
  throttled = 0;
  failed = 0;
  total = 0;

  record(op: string, at: number): void {
    const minute = Math.floor(at / 60_000) * 60_000;
    let ops = this.minutes.get(minute);
    if (!ops) {
      ops = new Map();
      this.minutes.set(minute, ops);
    }
    ops.set(op, (ops.get(op) ?? 0) + 1);
    this.total += 1;
  }

  /** `[{ minute, total, byOp }]`, oldest first. */
  perMinute(): Array<{ minute: number; total: number; byOp: Record<string, number> }> {
    return [...this.minutes.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([minute, ops]) => ({
        minute,
        total: [...ops.values()].reduce((s, n) => s + n, 0),
        byOp: Object.fromEntries([...ops.entries()].sort()),
      }));
  }

  minute(minute: number): { total: number; byOp: Record<string, number> } {
    const ops = this.minutes.get(minute) ?? new Map<string, number>();
    return { total: [...ops.values()].reduce((s, n) => s + n, 0), byOp: Object.fromEntries([...ops.entries()].sort()) };
  }
}

interface AwsErrorLike {
  name?: string;
  code?: string;
  message?: string;
  $metadata?: { httpStatusCode?: number };
  $response?: { statusCode?: number };
}

function statusOf(error: unknown): number | undefined {
  const e = error as AwsErrorLike;
  return e?.$metadata?.httpStatusCode ?? e?.$response?.statusCode;
}

/** Rate limiting from the sandbox's Caddy (a bare 429) or from the AWS API itself. */
export function isThrottle(error: unknown): boolean {
  const e = error as AwsErrorLike;
  if (statusOf(error) === 429) return true;
  const name = `${e?.name ?? ''} ${e?.code ?? ''}`;
  if (/Throttl|TooManyRequests|SlowDown|RequestLimitExceeded|RateExceeded/i.test(name)) return true;
  return /\b429\b|Too Many Requests|rate limit/i.test(String(e?.message ?? ''));
}

/** Throttling, a transient 5xx, or a dropped connection: worth another paced attempt. */
export function isRetryable(error: unknown): boolean {
  if (isThrottle(error)) return true;
  const status = statusOf(error);
  if (status !== undefined && status >= 500) return true;
  const e = error as AwsErrorLike;
  const text = `${e?.name ?? ''} ${e?.code ?? ''} ${e?.message ?? ''}`;
  return /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|EPIPE|socket hang up|TimeoutError|NetworkingError|ServiceUnavailable|InternalFailure/i.test(text);
}

export function errorName(error: unknown): string {
  const e = error as AwsErrorLike;
  const status = statusOf(error);
  return `${e?.name ?? 'Error'}${status ? ` (HTTP ${status})` : ''}: ${String(e?.message ?? error).slice(0, 200)}`;
}

/** Refuse anything that looks like real AWS: this writer is for LocalStack only. */
export function assertSandboxEndpoint(endpoint: string): void {
  if (!endpoint) throw new Error('AWS_ENDPOINT_URL is required (point it at LocalStack, never real AWS)');
  if (/amazonaws\.com/i.test(endpoint)) throw new Error(`refusing to write to a real AWS endpoint: ${endpoint}`);
}

export type DemoLog = (line: string) => void;

export class DemoAws {
  readonly ledger = new RequestLedger();
  private readonly pacer: RequestPacer;
  private readonly cw: CloudWatchClient;
  private readonly logsClient: CloudWatchLogsClient;
  private readonly s3: S3Client;
  private readonly ensuredStreams = new Set<string>();

  constructor(
    cfg: DemoAwsConfig,
    readonly pacing: PacingOptions = DEFAULT_PACING,
    private readonly log: DemoLog = () => undefined,
    private readonly sleep: Sleep = realSleep,
    private readonly now: () => number = Date.now,
  ) {
    assertSandboxEndpoint(cfg.endpoint);
    const base = {
      endpoint: cfg.endpoint,
      region: cfg.region,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      maxAttempts: 1,
    };
    this.pacer = new RequestPacer(pacing, now, sleep);
    this.cw = new CloudWatchClient(base);
    this.logsClient = new CloudWatchLogsClient(base);
    this.s3 = new S3Client({ ...base, forcePathStyle: true });
  }

  /**
   * One logical call: paced, counted, retried with backoff on throttling or a
   * transient failure. `tolerate` turns an expected error (already exists, not
   * found) into `undefined` instead of a throw.
   */
  async call<T>(op: string, fn: () => Promise<T>, tolerate?: (error: unknown) => boolean): Promise<T | undefined> {
    for (let attempt = 1; ; attempt += 1) {
      await this.pacer.acquire();
      this.ledger.record(op, this.now());
      try {
        return await fn();
      } catch (error) {
        if (tolerate?.(error)) return undefined;
        if (!isRetryable(error) || attempt >= this.pacing.maxAttempts) {
          this.ledger.failed += 1;
          throw error;
        }
        const backoff = Math.min(this.pacing.maxBackoffMs, this.pacing.baseBackoffMs * 2 ** (attempt - 1)) + Math.floor(Math.random() * 500);
        if (isThrottle(error)) {
          this.ledger.throttled += 1;
          this.pacer.penalize(backoff);
        }
        this.log(`[web-edge-demo] ${op} attempt ${attempt} failed (${errorName(error)}); retrying in ${Math.round(backoff / 100) / 10}s`);
        await this.sleep(backoff);
      }
    }
  }

  // ── CloudWatch metrics ──────────────────────────────────────────────────

  /** Write points in as few PutMetricData calls as the API allows: one per namespace per batch. */
  async putMetricPoints(points: MetricPoint[]): Promise<number> {
    const byNs = new Map<string, MetricDatum[]>();
    for (const p of points) {
      const list = byNs.get(p.namespace) ?? [];
      list.push({
        MetricName: p.metricName,
        Unit: p.unit as StandardUnit,
        Dimensions: p.dimensions,
        Timestamp: new Date(p.timestamp),
        Value: p.value,
      });
      byNs.set(p.namespace, list);
    }
    let calls = 0;
    for (const [namespace, data] of byNs) {
      for (let i = 0; i < data.length; i += this.pacing.metricBatch) {
        const batch = data.slice(i, i + this.pacing.metricBatch);
        await this.call('PutMetricData', () => this.cw.send(new PutMetricDataCommand({ Namespace: namespace, MetricData: batch })));
        calls += 1;
      }
    }
    return calls;
  }

  // ── CloudWatch Logs ─────────────────────────────────────────────────────

  async ensureLogStream(group: string, stream: string): Promise<void> {
    const key = `${group}::${stream}`;
    if (this.ensuredStreams.has(key)) return;
    const exists = (e: unknown): boolean => (e as AwsErrorLike)?.name === 'ResourceAlreadyExistsException';
    await this.call('CreateLogGroup', () => this.logsClient.send(new CreateLogGroupCommand({ logGroupName: group })), exists);
    await this.call('CreateLogStream', () => this.logsClient.send(new CreateLogStreamCommand({ logGroupName: group, logStreamName: stream })), exists);
    this.ensuredStreams.add(key);
  }

  async deleteLogGroup(group: string): Promise<void> {
    const missing = (e: unknown): boolean => (e as AwsErrorLike)?.name === 'ResourceNotFoundException';
    await this.call('DeleteLogGroup', () => this.logsClient.send(new DeleteLogGroupCommand({ logGroupName: group })), missing);
    for (const key of [...this.ensuredStreams]) if (key.startsWith(`${group}::`)) this.ensuredStreams.delete(key);
  }

  /** One PutLogEvents per stream (chunked only past the API's 10k events / 1 MB). Returns calls made. */
  async putLogEvents(events: LogEvent[]): Promise<number> {
    const byStream = new Map<string, { group: string; stream: string; events: InputLogEvent[] }>();
    for (const e of events) {
      const key = `${e.group}::${e.stream}`;
      const entry = byStream.get(key) ?? { group: e.group, stream: e.stream, events: [] };
      entry.events.push({ timestamp: e.timestamp, message: e.message });
      byStream.set(key, entry);
    }
    let calls = 0;
    for (const { group, stream, events: list } of byStream.values()) {
      await this.ensureLogStream(group, stream);
      list.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
      for (const chunk of chunkLogEvents(list)) {
        await this.call('PutLogEvents', () =>
          this.logsClient.send(new PutLogEventsCommand({ logGroupName: group, logStreamName: stream, logEvents: chunk })),
        );
        calls += 1;
      }
    }
    return calls;
  }

  // ── S3 ──────────────────────────────────────────────────────────────────

  async ensureBucket(bucket: string): Promise<void> {
    const owned = (e: unknown): boolean => /BucketAlreadyOwnedByYou|BucketAlreadyExists/.test((e as AwsErrorLike)?.name ?? '');
    await this.call('CreateBucket', () => this.s3.send(new CreateBucketCommand({ Bucket: bucket })), owned);
  }

  async enableVersioning(bucket: string): Promise<void> {
    await this.call('PutBucketVersioning', () =>
      this.s3.send(new PutBucketVersioningCommand({ Bucket: bucket, VersioningConfiguration: { Status: 'Enabled' } })),
    );
  }

  async putBucketPolicy(bucket: string, policy: string): Promise<void> {
    await this.call('PutBucketPolicy', () => this.s3.send(new PutBucketPolicyCommand({ Bucket: bucket, Policy: policy })));
  }

  async putObject(bucket: string, key: string, body: string, contentType = 'text/plain', metadata?: Record<string, string>): Promise<void> {
    await this.call('PutObject', () =>
      this.s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, Metadata: metadata })),
    );
  }

  /** The object's text and ETag, or undefined when it does not exist. */
  async getObjectText(bucket: string, key: string): Promise<{ text: string; etag?: string } | undefined> {
    const missing = (e: unknown): boolean => /NoSuchKey|NoSuchBucket|NotFound/.test((e as AwsErrorLike)?.name ?? '');
    return this.call(
      'GetObject',
      async () => {
        const res = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const text = (await res.Body?.transformToString()) ?? '';
        return { text, etag: res.ETag };
      },
      missing,
    );
  }

  /** Remove a bucket and every version of every object in it. A missing bucket is not an error. */
  async deleteBucket(bucket: string): Promise<void> {
    const missing = (e: unknown): boolean => /NoSuchBucket|NotFound/.test((e as AwsErrorLike)?.name ?? '');
    for (let page = 0; page < 20; page += 1) {
      const listed = await this.call('ListObjectVersions', () => this.s3.send(new ListObjectVersionsCommand({ Bucket: bucket })), missing);
      const objects = [...(listed?.Versions ?? []), ...(listed?.DeleteMarkers ?? [])]
        .filter((o) => o.Key !== undefined)
        .map((o) => ({ Key: o.Key as string, VersionId: o.VersionId }));
      if (objects.length === 0) break;
      await this.call('DeleteObjects', () => this.s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } })), missing);
    }
    await this.call('DeleteBucket', () => this.s3.send(new DeleteBucketCommand({ Bucket: bucket })), missing);
  }

  destroy(): void {
    this.cw.destroy();
    this.logsClient.destroy();
    this.s3.destroy();
  }
}

/** Split sorted events into PutLogEvents-sized chunks (10,000 events, about 1 MB, 24 h span). */
export function chunkLogEvents(events: InputLogEvent[], maxEvents = 10_000, maxBytes = 900_000): InputLogEvent[][] {
  const out: InputLogEvent[][] = [];
  let cur: InputLogEvent[] = [];
  let bytes = 0;
  for (const e of events) {
    const size = Buffer.byteLength(e.message ?? '', 'utf8') + 26;
    const spanTooLong = cur.length > 0 && (e.timestamp ?? 0) - (cur[0].timestamp ?? 0) >= 23 * 3_600_000;
    if (cur.length > 0 && (cur.length >= maxEvents || bytes + size > maxBytes || spanTooLong)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(e);
    bytes += size;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}
