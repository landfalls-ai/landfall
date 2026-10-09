// cxi-grpc-server.controller.ts — the gRPC-to-ContextDriver adapter (CXI-2,
// feature 118): five @GrpcMethod handlers delegating to the EXISTING
// PostgresContextDriver, never reimplementing its idempotency/concurrency/
// isolation logic (FR-002). Wire<->domain conversion lives in
// @landfall/cxi's wire-codec.ts, shared verbatim with the client
// (grpc-context-driver.ts) so the two sides can never silently drift.
//
// Error handling (found and fixed during implementation, not just planned):
// reading @nestjs/microservices' own BaseRpcExceptionFilter.catch() directly
// (the DEFAULT filter, applied when no custom one is registered) shows its
// fallback branch for anything that is NOT an `instanceof RpcException`
// replaces the message with a GENERIC "Unknown exception" text — it does NOT
// forward the real error message. So "everything else stays a plain Error,
// never relabeled" (research.md R4) is implemented here by ALWAYS throwing an
// RpcException with an explicit {code, message}, even for the unmapped case
// (UNKNOWN code, the real message preserved) — this is what makes the
// default filter forward `{code, message}` verbatim (it checks `instanceof
// RpcException` and, when true, returns `exception.getError()` as-is) rather
// than falling into that generic branch, which would have silently discarded
// the message error-codes.ts's client-side fromGrpcFailure() needs to
// reconstruct a faithful plain Error.
import { Controller } from '@nestjs/common';
import { GrpcMethod, RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import {
  toGrpcStatus,
  fromWireScope,
  fromWireEvent,
  toWireEvent,
  fromWirePresence,
  toWirePresence,
  toWireCapabilities,
  type WireScope,
  type WireEvent,
  type WirePresence,
  type WireDriverCapabilities,
} from '@landfall/cxi';
import { PostgresContextDriver } from './postgres-context-driver';
import { errorMessage } from '../common/error-message';

interface AppendRequest {
  scope: WireScope;
  event: WireEvent;
  idempotency_key: string;
  expected_seq?: number;
}
interface AppendResponse {
  seq: number;
  version: number;
}
interface ReadRequest {
  scope: WireScope;
  since_seq?: number;
  types?: string[];
}
interface ReadResponse {
  events: WireEvent[];
}
interface HeadRequest {
  scope: WireScope;
}
interface HeadResponse {
  seq: number;
  version: number;
  freshness_ms: number;
}
interface SetPresenceRequest {
  scope: WireScope;
  record: WirePresence;
  ttl_ms: number;
}
interface ListPresenceRequest {
  scope: WireScope;
}
interface ListPresenceResponse {
  records: WirePresence[];
}

/** See this file's header comment: never relies on GrpcExceptionFilter's own
 * fallback for an unmapped error, which discards the real message. */
function throwMapped(e: unknown): never {
  const mapped = toGrpcStatus(e);
  if (mapped) throw new RpcException(mapped);
  throw new RpcException({ code: GrpcStatus.UNKNOWN, message: errorMessage(e) });
}

@Controller()
export class ContextDriverGrpcController {
  constructor(private readonly driver: PostgresContextDriver) {}

  @GrpcMethod('ContextDriverService', 'Append')
  async append(data: AppendRequest): Promise<AppendResponse> {
    try {
      const result = await this.driver.append(
        fromWireScope(data.scope),
        fromWireEvent(data.event),
        data.idempotency_key,
        data.expected_seq,
      );
      return { seq: result.seq, version: result.version };
    } catch (e) {
      throwMapped(e);
    }
  }

  @GrpcMethod('ContextDriverService', 'Read')
  async read(data: ReadRequest): Promise<ReadResponse> {
    try {
      const events = await this.driver.read(fromWireScope(data.scope), {
        sinceSeq: data.since_seq,
        types: data.types?.length ? data.types : undefined,
      });
      return { events: events.map(toWireEvent) };
    } catch (e) {
      throwMapped(e);
    }
  }

  @GrpcMethod('ContextDriverService', 'Head')
  async head(data: HeadRequest): Promise<HeadResponse> {
    try {
      const result = await this.driver.head(fromWireScope(data.scope));
      return { seq: result.seq, version: result.version, freshness_ms: result.freshnessMs };
    } catch (e) {
      throwMapped(e);
    }
  }

  // setPresence/listPresence: PostgresContextDriver's own methods already
  // "MUST NOT throw" (driver.ts's documented contract) — they catch and
  // log/degrade internally. Nothing here needs its own error mapping; a
  // failure inside the driver itself already resolved before reaching here.
  @GrpcMethod('ContextDriverService', 'SetPresence')
  async setPresence(data: SetPresenceRequest): Promise<Record<string, never>> {
    await this.driver.setPresence(fromWireScope(data.scope), fromWirePresence(data.record), data.ttl_ms);
    return {};
  }

  @GrpcMethod('ContextDriverService', 'ListPresence')
  async listPresence(data: ListPresenceRequest): Promise<ListPresenceResponse> {
    const records = await this.driver.listPresence(fromWireScope(data.scope));
    return { records: records.map(toWirePresence) };
  }

  @GrpcMethod('ContextDriverService', 'GetCapabilities')
  getCapabilities(): WireDriverCapabilities {
    return toWireCapabilities(this.driver.capabilities());
  }
}
