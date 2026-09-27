// grpc-context-driver.ts — the CXI-2 out-of-process driver's CLIENT side
// (feature 118): implements the SAME ContextDriver interface every in-process
// driver implements, so RoomStateService/EdgeService need zero code change
// (FR-003/FR-011). Talks to a real ContextDriverGrpcController over gRPC.
//
// Async construction (research.md R5, an Opus-review-corrected design — B2):
// `capabilities()` on the ContextDriver interface is SYNCHRONOUS, but the
// only way to know it is a real async RPC (GetCapabilities). A plain
// constructor cannot await anything, so this class has a PRIVATE constructor
// and the only way to obtain a working instance is the async `connect()`
// factory, which performs that one RPC before returning — this is also what
// proves the endpoint is reachable at all (FR-008: a caller awaiting
// connect() on an unreachable endpoint gets a rejected promise, not a
// half-working object that fails confusingly on first real use).
import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { credentials, loadPackageDefinition, type ServiceError } from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import {
  ContextDriverUnavailableError,
  CXI_PROTO_LOADER_OPTIONS,
  resolveCxiProtoPath,
  fromGrpcFailure,
  toWireScope,
  toWireEvent,
  fromWireEvent,
  toWirePresence,
  fromWirePresence,
  fromWireCapabilities,
  type GrpcFailure,
  type ContextDriver,
  type ContextScope,
  type DriverEvent,
  type AppendResult,
  type HeadResult,
  type PresenceRecord,
  type DriverCapabilities,
  type WireEvent,
  type WirePresence,
  type WireDriverCapabilities,
} from '@landfall/cxi';
import { errorMessage } from '../common/error-message';

const MAX_MESSAGE_BYTES = 16 * 1024 * 1024; // matches the server's own channel options (research.md R4)

/** The subset of the generated gRPC client's shape this file actually calls —
 * every method is unary, callback-style (the @grpc/grpc-js default). */
interface RawGrpcClient {
  Append(req: unknown, cb: (err: ServiceError | null, res: unknown) => void): void;
  Read(req: unknown, cb: (err: ServiceError | null, res: unknown) => void): void;
  Head(req: unknown, cb: (err: ServiceError | null, res: unknown) => void): void;
  SetPresence(req: unknown, cb: (err: ServiceError | null, res: unknown) => void): void;
  ListPresence(req: unknown, cb: (err: ServiceError | null, res: unknown) => void): void;
  GetCapabilities(req: unknown, cb: (err: ServiceError | null, res: unknown) => void): void;
  close(): void;
}

function buildRawClient(endpoint: string): RawGrpcClient {
  const packageDefinition = loadSync(resolveCxiProtoPath(), CXI_PROTO_LOADER_OPTIONS);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const proto = loadPackageDefinition(packageDefinition) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ServiceCtor = proto.cxi.v1.ContextDriverService as new (
    address: string,
    creds: ReturnType<typeof credentials.createInsecure>,
    options: Record<string, number>,
  ) => RawGrpcClient;
  return new ServiceCtor(endpoint, credentials.createInsecure(), {
    'grpc.max_send_message_length': MAX_MESSAGE_BYTES,
    'grpc.max_receive_message_length': MAX_MESSAGE_BYTES,
  });
}

function call<TRes>(client: RawGrpcClient, method: keyof RawGrpcClient, req: unknown): Promise<TRes> {
  return new Promise((resolvePromise, rejectPromise) => {
    (client[method] as RawGrpcClient['Append'])(req, (err, res) => {
      if (err) rejectPromise(err);
      else resolvePromise(res as TRes);
    });
  });
}

/** A gRPC ServiceError is always a real Error instance in production, but a
 * defensive fallback matters here too — this is a LOG line, not a control
 * path, and a rejection that isn't a proper Error should still produce a
 * useful message rather than "[object Object]". */
function describeError(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message?: unknown }).message === 'string') {
    return (e as { message: string }).message;
  }
  return String(e);
}

function toFailure(e: unknown): GrpcFailure {
  if (e && typeof e === 'object' && 'code' in e) {
    const se = e as ServiceError;
    return { code: typeof se.code === 'number' ? se.code : undefined, message: se.message };
  }
  return { message: errorMessage(e) };
}

export class GrpcContextDriver implements ContextDriver, OnModuleDestroy {
  readonly name = 'grpc';
  private readonly logger = new Logger(GrpcContextDriver.name);
  private cachedCapabilities?: DriverCapabilities;

  private constructor(private readonly client: RawGrpcClient) {}

  /** Closes the underlying gRPC channel — NestJS calls this automatically on
   * shutdown for any provider instance implementing OnModuleDestroy,
   * including a value returned from a useFactory (found by a post-merge
   * Fable review: nothing was closing this channel before). Also callable
   * directly by a test harness that constructs a driver outside DI. */
  onModuleDestroy(): void {
    this.client.close();
  }

  /** The ONLY way to obtain a working instance — performs the one real RPC
   * (GetCapabilities) that both proves the endpoint is reachable (FR-008)
   * and populates capabilities()'s synchronous cache. Rejects with
   * ContextDriverUnavailableError on any failure. */
  static async connect(endpoint: string): Promise<GrpcContextDriver> {
    const client = buildRawClient(endpoint);
    const driver = new GrpcContextDriver(client);
    driver.cachedCapabilities = await driver.fetchCapabilities();
    return driver;
  }

  capabilities(): DriverCapabilities {
    if (!this.cachedCapabilities) {
      throw new Error('GrpcContextDriver.capabilities() called before connect() resolved');
    }
    return this.cachedCapabilities;
  }

  private async fetchCapabilities(): Promise<DriverCapabilities> {
    try {
      const res = await call<WireDriverCapabilities>(this.client, 'GetCapabilities', {});
      return fromWireCapabilities(res);
    } catch (e) {
      // No incident/tenant scope exists yet at connect() time — this is the
      // one call site where ContextDriverUnavailableError is constructed
      // with an empty scope, since "the endpoint itself is unreachable" is
      // not scoped to any particular incident.
      throw new ContextDriverUnavailableError({ tenantId: '', incidentId: '' }, e instanceof Error ? e : undefined);
    }
  }

  async append(scope: ContextScope, event: DriverEvent, idempotencyKey: string, expectedSeq?: number): Promise<AppendResult> {
    // Wire-encoding happens OUTSIDE the try block, deliberately (found by a
    // post-merge Fable review): a local, deterministic failure here — e.g. a
    // payload that cannot be JSON.stringify'd, a circular reference or a
    // BigInt — must propagate as ITSELF, never as `ContextDriverUnavailableError`
    // (a request that never left this process was not "unreachable"; FR-007's
    // refused-vs-unreached distinction only makes sense for requests the
    // driver actually attempted to send). Only the RPC call itself is guarded
    // by fromGrpcFailure's mapping.
    const wireEvent = toWireEvent(event);
    try {
      const res = await call<{ seq: number; version: number }>(this.client, 'Append', {
        scope: toWireScope(scope),
        event: wireEvent,
        idempotency_key: idempotencyKey,
        expected_seq: expectedSeq,
      });
      return { seq: res.seq, version: res.version };
    } catch (e) {
      throw fromGrpcFailure(toFailure(e), scope, expectedSeq);
    }
  }

  async read(scope: ContextScope, opts?: { sinceSeq?: number; types?: readonly string[] }): Promise<DriverEvent[]> {
    let wireEvents: WireEvent[];
    try {
      const res = await call<{ events: WireEvent[] }>(this.client, 'Read', {
        scope: toWireScope(scope),
        since_seq: opts?.sinceSeq,
        types: opts?.types?.length ? [...opts.types] : undefined,
      });
      wireEvents = res.events;
    } catch (e) {
      throw fromGrpcFailure(toFailure(e), scope);
    }
    // Decoding happens OUTSIDE the try (same reasoning as append() above): a
    // malformed payload_json in the RESPONSE is a local decode failure, not
    // a transport failure, and must not be mislabeled as one.
    return wireEvents.map(fromWireEvent);
  }

  async head(scope: ContextScope): Promise<HeadResult> {
    try {
      const res = await call<{ seq: number; version: number; freshness_ms: number }>(this.client, 'Head', {
        scope: toWireScope(scope),
      });
      return { seq: res.seq, version: res.version, freshnessMs: res.freshness_ms };
    } catch (e) {
      throw fromGrpcFailure(toFailure(e), scope);
    }
  }

  /** MUST NOT throw (driver.ts's own contract, data-model.md's B4 fix) — a
   * transient gRPC failure here is logged and swallowed, exactly like
   * PostgresContextDriver.setPresence's own "log and swallow" behavior. */
  async setPresence(scope: ContextScope, record: PresenceRecord, ttlMs: number): Promise<void> {
    try {
      await call(this.client, 'SetPresence', { scope: toWireScope(scope), record: toWirePresence(record), ttl_ms: ttlMs });
    } catch (e) {
      this.logger.warn(`presence write failed for ${scope.incidentId} over gRPC: ${describeError(e)}`);
    }
  }

  /** MUST NOT throw (same contract) — resolves [] on any failure, matching
   * "presence unknown, not nobody active." */
  async listPresence(scope: ContextScope): Promise<PresenceRecord[]> {
    try {
      const res = await call<{ records: WirePresence[] }>(this.client, 'ListPresence', { scope: toWireScope(scope) });
      return res.records.map(fromWirePresence);
    } catch (e) {
      this.logger.warn(`presence read failed for ${scope.incidentId} over gRPC, treating as unknown: ${describeError(e)}`);
      return [];
    }
  }
}
