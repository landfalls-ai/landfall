// Stakeholder comms (feature 009): status-update drafts + the approval-gated
// (simulated) channel mirror. Nothing leaves the system without approval.
import { fetchJson, incidentPath } from '@landfall/warroom-ui';

export interface StatusUpdateDraft {
  text: string;
  severity: string;
  status: string;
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

export async function draftCommsMessage(
  slug: string,
  incident: string,
  channel: string,
): Promise<CommsDraftResponse> {
  return fetchJson(`${incidentPath(slug, incident)}/comms/messages`, {
    method: 'POST',
    body: { channel },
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
  sent: boolean;
  sentBy?: string;
  simulated?: boolean;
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
