// types.ts — stakeholder comms model (feature 009). Outbound is the ONLY egress,
// so every message is draft → human approval (version-bound) → send-at-most-once
// via an adapter; the default adapter is dry-run/simulation (no real external send).

export interface IncidentStateInput {
  severity?: string;      // e.g. SEV-2
  impact?: string;        // human-readable impact
  status?: string;        // e.g. investigating | mitigating | resolved
  entity?: string;        // affected entity
  nextUpdateMins?: number; // minutes until the next promised update
}

export interface StatusUpdateDraft {
  severity: string;
  impact: string;
  status: string;
  nextUpdate: string;
  text: string;
}

export type MessageStatus = 'drafted' | 'approved' | 'sent' | 'failed';

export interface OutboundMessage {
  messageId: string;
  version: string;
  channel: string;
  body: string;
  kind: string; // status-update | milestone
  status: MessageStatus;
  approvedByHuman: boolean;
  approvedVersion?: string;
  approvedBy?: string;
  sent: boolean;
  sentBy?: string;
  simulated?: boolean;
  result?: CommsAdapterResult;
}

export interface CommsAdapterResult {
  ok: boolean;
  simulated: boolean;
  output?: string;
  error?: string;
}

export interface SendGuardDecision {
  ok: boolean;
  reason?: 'not-approved' | 'approver-not-human' | 'version-mismatch' | 'already-sent' | 'no-adapter' | 'unknown-message';
}

export interface CommsEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  occurredAt?: string;
  payload: Record<string, unknown>;
}

export const COMMS_EVENT_TYPES = {
  drafted: 'comms.message.drafted',
  approved: 'comms.message.approved',
  sent: 'comms.message.sent',
  failed: 'comms.message.failed',
  inbound: 'comms.inbound',
} as const;
