// driver.ts — the ContextDriver contract (CXI-1, in-process TypeScript form;
// see contracts/cxi-driver-interface.md for the full behavioral contract each
// method must satisfy, verified by ../conformance/conformance-suite.ts against
// every implementation). No gRPC, no .proto — that transport is CXI-2, out of
// scope for this feature (FR-014).
import type { ContextScope, DriverEvent, AppendResult, HeadResult, PresenceRecord, DriverCapabilities } from './types';

/** A stale `expectedSeq` on a conditional append (contracts doc: "Conditional
 * append"). Distinguishable by `instanceof`, never by message string — a
 * future out-of-process driver (CXI-2) translating gRPC codes into JS errors
 * does not need to match today's exact text. */
export class ContextDriverConflictError extends Error {
  constructor(scope: ContextScope, expectedSeq: number) {
    super(`context driver conflict: expectedSeq ${expectedSeq} is stale for incident ${scope.incidentId}`);
    this.name = 'ContextDriverConflictError';
  }
}

/** An `append`/`read`/`head` call scoped to an incidentId that does not exist
 * under `scope.tenantId` — uniformly for "genuinely unknown" and "belongs to
 * a different tenant" (research.md R9). This is a NORMAL, expected outcome a
 * caller must handle, not a driver bug — contracts doc's Errors section. */
export class ContextDriverNotFoundError extends Error {
  constructor(scope: ContextScope) {
    super(`no context scope for incident ${scope.incidentId} under tenant ${scope.tenantId}`);
    this.name = 'ContextDriverNotFoundError';
  }
}

/** CXI-2 (feature 118): the driver could not be reached at all — distinct from
 * both errors above, which mean "the driver evaluated this request and
 * refused it." Thrown by an out-of-process driver (e.g. GrpcContextDriver)
 * on a connection failure, a gRPC UNAVAILABLE/DEADLINE_EXCEEDED/CANCELLED
 * status, or any response carrying no gRPC status at all — never for a
 * request the driver actually processed (research.md R4). An in-process
 * driver never throws this, since there is no transport to fail. */
export class ContextDriverUnavailableError extends Error {
  constructor(scope: ContextScope, cause?: unknown) {
    super(
      `context driver unavailable for incident ${scope.incidentId} under tenant ${scope.tenantId}` +
        (cause instanceof Error ? `: ${cause.message}` : ''),
    );
    this.name = 'ContextDriverUnavailableError';
  }
}

export interface ContextDriver {
  /** 'postgres' | 'memory' — identifies which driver a log line/Probe came from. */
  readonly name: string;

  capabilities(): DriverCapabilities;

  /**
   * Record a new durable event. `idempotencyKey` REQUIRED (FR-004) — a repeat
   * call with the same `(scope, idempotencyKey)` returns the ORIGINAL
   * {seq, version}, never a second row, including under genuine concurrency
   * (SC-003) — a driver satisfies this by SERIALIZING concurrent same-key
   * calls (e.g. a per-key lock held for the whole check-then-write operation),
   * never by a plain check-then-write-then-reconcile ordering (research.md R3
   * documents the exact race that shape produces). `expectedSeq`, when
   * supplied and the driver declares `logConditionalAppend`, is the seq THIS
   * event must land at — i.e. `head(scope).seq + 1` at call time, NOT the
   * seq of an event the caller already saw (documented explicitly post-merge,
   * Fable review — an earlier version of this doc left the semantics
   * implicit and undertested). A value other than the current `head.seq + 1`
   * MUST be rejected with `ContextDriverConflictError`. Throws
   * `ContextDriverNotFoundError` for a scope whose incidentId does not exist
   * under scope.tenantId.
   */
  append(scope: ContextScope, event: DriverEvent, idempotencyKey: string, expectedSeq?: number): Promise<AppendResult>;

  /**
   * The scope's timeline, strictly seq-ordered — NOT necessarily dense (a
   * driver whose scope receives events from write paths other than this
   * driver's own `append()`, e.g. the Postgres driver in production, will
   * show gaps; that is correct, not a defect — contracts doc, research.md
   * R1/R6). `opts.sinceSeq` supplied ⇒ only `seq > sinceSeq`. `opts.types`
   * supplied ⇒ only events whose `type` is in the list — an OPTIMIZATION
   * hint, not a behavioral change: `read(scope, {types: ['x']})` MUST return
   * exactly the same events as `read(scope)` filtered to `type === 'x'`
   * client-side, just cheaper for a driver that can push the filter down
   * (Postgres: a WHERE clause; in-memory: an Array.filter either way). Added
   * post-merge (Fable review, research.md R13) to restore feature 116's own
   * targeted-query optimization for EdgeService.grant()'s join-grant check,
   * which R12c's driver-routing fix had accidentally widened into a full-
   * timeline read on every heartbeat/contribute. Throws
   * `ContextDriverNotFoundError` for an unknown/cross-tenant scope —
   * reserving an empty array for a scope that genuinely exists with zero (or
   * zero matching) events (research.md R9; preserves feature 116's existing
   * 404 behavior).
   */
  read(scope: ContextScope, opts?: { sinceSeq?: number; types?: readonly string[] }): Promise<DriverEvent[]>;

  /** How current the durable log is — version/freshness only, never touched by
   * a presence write (FR-006/FR-007). Same NotFound behavior as `read()`. */
  head(scope: ContextScope): Promise<HeadResult>;

  /** Best-effort; MUST NOT throw on a transient store failure (FR-007; 116's
   * "fail-as-miss, never fail-closed" precedent). No existence check — presence
   * never had one (research.md R9) and is namespaced by scope in the key
   * itself, so cross-scope leakage is structurally impossible regardless. */
  setPresence(scope: ContextScope, record: PresenceRecord, ttlMs: number): Promise<void>;
  listPresence(scope: ContextScope): Promise<PresenceRecord[]>;
}
