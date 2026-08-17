// in-memory-driver.ts — InMemoryContextDriver (feature 117, research.md R5).
// Test-only: refuses to construct in a production configuration, mirroring
// InMemorySecretsBackend's exact precedent (feature 041, in-memory-secrets-
// backend.ts). Deliberately has NO native cross-tenant partitioning of its
// own — isolation here is a pure side effect of always keying by the full
// (tenantId, incidentId) compound, so the conformance suite's isolation
// battery proves the APPLICATION-level ContextScope discipline is what
// actually prevents leakage, not a driver-side guard that could hide a real
// gap (research.md R5's own rationale).
import { ContextDriverConflictError, ContextDriverNotFoundError, type ContextDriver } from './driver';
import type { AppendResult, ContextScope, DriverCapabilities, DriverEvent, HeadResult, PresenceRecord } from './types';

function scopeKey(scope: ContextScope): string {
  return `${scope.tenantId}:${scope.incidentId}`;
}

interface Scope {
  events: DriverEvent[];
  idempotency: Map<string, number>; // idempotencyKey -> seq
  presence: Map<string, { record: PresenceRecord; expiresAtMs: number }>;
}

export class InMemoryContextDriver implements ContextDriver {
  readonly name = 'memory';
  private readonly scopes = new Map<string, Scope>();

  constructor(nodeEnv: string | undefined = process.env.NODE_ENV) {
    if (nodeEnv === 'production') {
      throw new Error('InMemoryContextDriver must never be used in production (FR-014)');
    }
  }

  capabilities(): DriverCapabilities {
    return { logConditionalAppend: true, presence: true, nativeTenantIsolation: false };
  }

  /** A scope exists once anything has been written to it (append or presence)
   * — CXI-1 has no explicit "CreateSpace" provisioning call (contracts doc:
   * "exactly one space per incident, created implicitly on first write"). */
  private getOrCreateScope(scope: ContextScope): Scope {
    const key = scopeKey(scope);
    let s = this.scopes.get(key);
    if (!s) {
      s = { events: [], idempotency: new Map(), presence: new Map() };
      this.scopes.set(key, s);
    }
    return s;
  }

  /** Throws NotFound for a scope nothing has ever written to — the read-side
   * counterpart of `getOrCreateScope` (research.md R9's uniform refusal). */
  private requireScope(scope: ContextScope): Scope {
    const s = this.scopes.get(scopeKey(scope));
    if (!s) throw new ContextDriverNotFoundError(scope);
    return s;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async append(scope: ContextScope, event: DriverEvent, idempotencyKey: string, expectedSeq?: number): Promise<AppendResult> {
    const s = this.getOrCreateScope(scope);

    const existingSeq = s.idempotency.get(idempotencyKey);
    if (existingSeq !== undefined) return { seq: existingSeq, version: existingSeq };

    const nextSeq = s.events.length ? (s.events[s.events.length - 1].seq ?? -1) + 1 : 0;
    if (typeof expectedSeq === 'number' && expectedSeq !== nextSeq) {
      throw new ContextDriverConflictError(scope, expectedSeq);
    }

    const seq = nextSeq;
    s.events.push({ ...event, seq });
    s.idempotency.set(idempotencyKey, seq);
    return { seq, version: seq };
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async read(scope: ContextScope, opts?: { sinceSeq?: number; types?: readonly string[] }): Promise<DriverEvent[]> {
    const s = this.requireScope(scope);
    const since = opts?.sinceSeq;
    const types = opts?.types;
    let events = typeof since === 'number' ? s.events.filter((e) => (e.seq ?? -1) > since) : [...s.events];
    if (types && types.length) events = events.filter((e) => types.includes(e.type));
    return events;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async head(scope: ContextScope): Promise<HeadResult> {
    const s = this.requireScope(scope);
    if (!s.events.length) return { seq: -1, version: -1, freshnessMs: 0 };
    const last = s.events[s.events.length - 1];
    const occurredMs = last.occurredAt ? Date.parse(last.occurredAt) : NaN;
    const freshnessMs = Number.isFinite(occurredMs) ? Math.max(0, Date.now() - occurredMs) : 0;
    return { seq: last.seq ?? -1, version: last.seq ?? -1, freshnessMs };
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async setPresence(scope: ContextScope, record: PresenceRecord, ttlMs: number): Promise<void> {
    const s = this.getOrCreateScope(scope);
    s.presence.set(`${record.humanActorId}::${record.agentInstanceId}`, { record, expiresAtMs: Date.now() + ttlMs });
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async listPresence(scope: ContextScope): Promise<PresenceRecord[]> {
    const s = this.scopes.get(scopeKey(scope));
    if (!s) return [];
    const now = Date.now();
    const out: PresenceRecord[] = [];
    for (const { record, expiresAtMs } of s.presence.values()) {
      if (expiresAtMs > now) out.push(record);
    }
    return out;
  }
}
