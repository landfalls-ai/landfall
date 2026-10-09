// types.ts — the CXI-1 wire shapes (data-model.md). Pure TS, no NestJS/Prisma/
// Redis import — matches @landfall/context-frame's purity discipline. These
// are the driver's OWN vocabulary, distinct from (and mapped explicitly to,
// never passed straight through — see research.md R10) @landfall/context-frame's
// ContextFrame/FrameDelta fields.

/** Everything a driver call is scoped to. Opaque to the driver beyond these two
 * ids — no slug, no org object, no session (research.md R9; architecture doc
 * §5: "the driver receives an opaque handle... and never learns what a tenant
 * *is*"). */
export interface ContextScope {
  readonly tenantId: string;
  readonly incidentId: string;
}

/** A durable event, as read from or appended to the driver. `seq` is absent on
 * an event being appended (the driver assigns it) and always present on a
 * `read()` result. `actorType` legitimately includes `'system'` on READ (the
 * full timeline includes events this driver's own `append()` never wrote —
 * research.md R1/R11) even though this feature's one caller only ever appends
 * `'human'`-attributed events. */
export interface DriverEvent {
  readonly seq?: number;
  readonly type: string;
  readonly actorType?: 'human' | 'system';
  readonly actorId?: string;
  readonly occurredAt?: string; // ISO 8601
  readonly payload: Record<string, unknown>;
}

export interface AppendResult {
  readonly seq: number;
  readonly version: number; // == seq at the driver level (data-model.md field notes)
}

export interface HeadResult {
  readonly seq: number; // -1 when the scope has no durable events yet
  readonly version: number;
  readonly freshnessMs: number; // now - last event's occurredAt; 0 when there are no events
}

export type { ParticipantKind } from '@landfall/edge-consolidation';
import type { ParticipantKind } from '@landfall/edge-consolidation';

export interface PresenceRecord {
  readonly humanActorId: string;
  readonly agentInstanceId: string;
  readonly displayName: string;
  readonly kind: ParticipantKind;
  readonly edgeAgentLabel?: string;
  readonly doing?: string;
  readonly lastActiveMs: number;
}

export interface DriverCapabilities {
  readonly logConditionalAppend: boolean; // expectedSeq optimistic-concurrency support
  readonly presence: boolean;
  readonly nativeTenantIsolation: boolean; // false ⇒ app-level ContextScope check is load-bearing
}
