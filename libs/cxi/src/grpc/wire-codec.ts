// wire-codec.ts — ContextScope/DriverEvent/PresenceRecord/DriverCapabilities
// <-> their cxi.proto wire shapes (keepCase: true — snake_case field names
// ARE the JS property names, see loader-options.ts). Shared verbatim by both
// the server (cxi-grpc-server.controller.ts) and the client
// (grpc-context-driver.ts) so the two sides can never silently drift.
import { encodePayload, decodePayload } from './payload-codec';
import type { ContextScope, DriverEvent, PresenceRecord, DriverCapabilities, ParticipantKind } from '../types';

export interface WireScope {
  tenant_id: string;
  incident_id: string;
}
export interface WireEvent {
  seq?: number;
  type: string;
  actor_type?: string;
  actor_id?: string;
  occurred_at?: string;
  payload_json: string;
}
export interface WirePresence {
  human_actor_id: string;
  agent_instance_id: string;
  display_name: string;
  kind: string;
  edge_agent_label?: string;
  doing?: string;
  last_active_ms: number;
}
export interface WireDriverCapabilities {
  log_conditional_append: boolean;
  presence: boolean;
  native_tenant_isolation: boolean;
}

export function toWireScope(s: ContextScope): WireScope {
  return { tenant_id: s.tenantId, incident_id: s.incidentId };
}

export function fromWireScope(w: WireScope): ContextScope {
  return { tenantId: w.tenant_id, incidentId: w.incident_id };
}

export function toWireEvent(e: DriverEvent): WireEvent {
  return {
    seq: e.seq,
    type: e.type,
    actor_type: e.actorType,
    actor_id: e.actorId,
    occurred_at: e.occurredAt,
    payload_json: encodePayload(e.payload),
  };
}

export function fromWireEvent(w: WireEvent): DriverEvent {
  return {
    seq: w.seq,
    type: w.type,
    actorType: w.actor_type === 'human' || w.actor_type === 'system' ? w.actor_type : undefined,
    actorId: w.actor_id,
    occurredAt: w.occurred_at,
    payload: decodePayload(w.payload_json),
  };
}

export function toWirePresence(r: PresenceRecord): WirePresence {
  return {
    human_actor_id: r.humanActorId,
    agent_instance_id: r.agentInstanceId,
    display_name: r.displayName,
    kind: r.kind,
    edge_agent_label: r.edgeAgentLabel,
    doing: r.doing,
    last_active_ms: r.lastActiveMs,
  };
}

export function fromWirePresence(w: WirePresence): PresenceRecord {
  return {
    humanActorId: w.human_actor_id,
    agentInstanceId: w.agent_instance_id,
    displayName: w.display_name,
    kind: w.kind as ParticipantKind,
    edgeAgentLabel: w.edge_agent_label,
    doing: w.doing,
    lastActiveMs: w.last_active_ms,
  };
}

export function toWireCapabilities(c: DriverCapabilities): WireDriverCapabilities {
  return {
    log_conditional_append: c.logConditionalAppend,
    presence: c.presence,
    native_tenant_isolation: c.nativeTenantIsolation,
  };
}

export function fromWireCapabilities(w: WireDriverCapabilities): DriverCapabilities {
  return {
    logConditionalAppend: w.log_conditional_append,
    presence: w.presence,
    nativeTenantIsolation: w.native_tenant_isolation,
  };
}
