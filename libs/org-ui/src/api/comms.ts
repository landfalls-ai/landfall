// Stakeholder comms (feature 009): status-update drafts + the approval-gated
// channel mirror. Nothing leaves the system without a person's approval, and
// with no channel connected an approved message is recorded in the room only.
import { fetchJson, incidentPath } from '@landfall/warroom-ui';

/** Whether an approved message to the tab's channel reaches anyone. */
export interface CommsDelivery {
  channel: string;
  /** False when no channel is connected: the message is recorded in the room
   * and not delivered anywhere. */
  connected: boolean;
}

/** The server's draft, built from the incident's current state. */
export interface StatusUpdateDraft {
  text: string;
  title?: string;
  /** `SEV-2` etc., or null when the incident has no severity yet. */
  severity: string | null;
  /** investigating | identified | monitoring | resolved */
  status: string;
  cause?: string | null;
  nextUpdate?: string;
  /** Absent from an older server; the page then says nothing about delivery. */
  delivery?: CommsDelivery;
}

export interface CommsDraftResponse {
  messageId: string;
  version: string;
}

export interface CommsSendResult {
  status: string;
  simulated?: boolean;
  output?: string;
  reason?: string;
}

export async function getStatusUpdateDraft(
  slug: string,
  incident: string,
): Promise<StatusUpdateDraft> {
  return fetchJson(`${incidentPath(slug, incident)}/comms/status-update`);
}

/**
 * Record a draft. `body` is the text the person is looking at (and may have
 * edited): the approval that follows is bound to exactly this text. Without
 * it the server builds the body from the incident's state itself.
 */
export async function draftCommsMessage(
  slug: string,
  incident: string,
  channel: string,
  body?: string,
): Promise<CommsDraftResponse> {
  return fetchJson(`${incidentPath(slug, incident)}/comms/messages`, {
    method: 'POST',
    body: body !== undefined ? { channel, body } : { channel },
  });
}

export async function approveCommsMessage(
  slug: string,
  incident: string,
  messageId: string,
  version: string,
): Promise<void> {
  await fetchJson(
    `${incidentPath(slug, incident)}/comms/messages/${encodeURIComponent(messageId)}/approve`,
    { method: 'POST', body: { version } },
  );
}

export async function sendCommsMessage(
  slug: string,
  incident: string,
  messageId: string,
): Promise<CommsSendResult> {
  return fetchJson(
    `${incidentPath(slug, incident)}/comms/messages/${encodeURIComponent(messageId)}/send`,
    { method: 'POST' },
  );
}

export interface ContactChoice {
  preferred: 'slack' | 'email' | 'phone';
  used: 'slack' | 'email';
  note?: 'phone-unsupported';
}

/** An outbound message folded from the comms event timeline. */
export interface OutboundMessage {
  messageId: string;
  version: string;
  channel: string;
  body: string;
  kind: string; // status-update | milestone
  status: string; // drafted | approved | sent | …
  approvedByHuman: boolean;
  approvedVersion?: string;
  approvedBy?: string;
  /** The approver's display name; absent on messages approved before it was recorded. */
  approvedByName?: string;
  sent: boolean;
  sentBy?: string;
  simulated?: boolean;
  /** Page drafts to a native responder (oncall-contact-details M4): kinds only. */
  contactChoice?: ContactChoice;
  result?: { ok: boolean; simulated: boolean; output?: string };
}

export async function listCommsMessages(
  slug: string,
  incident: string,
): Promise<OutboundMessage[]> {
  const r = await fetchJson<{ items?: OutboundMessage[] }>(
    `${incidentPath(slug, incident)}/comms/messages`,
  );
  return r.items ?? [];
}
