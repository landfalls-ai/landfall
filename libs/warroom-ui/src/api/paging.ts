// paging.ts — PagerDuty/Opsgenie write-back API bindings (195-paging-sync).
// Rides the existing comms draft → approve → send gate; this module adds no new
// egress mechanism, only the paging-specific read (links + write-enable status)
// and the channel-string construction (`libs/comms`'s `paging-target.ts` — kept
// in sync by hand here since a browser bundle does not import a NestJS-side lib).
import { fetchJson, incidentPath, orgPath } from './client';

export type PagingProvider = 'pagerduty' | 'opsgenie';

export interface PagingLinks {
  pagerDutyIncidentId: string | null;
  opsgenieAlertId: string | null;
}

export async function getPagingLinks(slug: string, incident: string): Promise<PagingLinks> {
  return fetchJson(`${incidentPath(slug, incident)}/comms/paging-links`);
}

export interface PagingWriteStatus {
  pagerDuty: { configured: boolean; writeEnabled: boolean; writeAsEmail?: string };
  opsgenie: { configured: boolean; writeEnabled: boolean };
}

export async function getPagingWriteStatus(slug: string): Promise<PagingWriteStatus> {
  return fetchJson(`${orgPath(slug)}/integrations/paging-writes`);
}

export interface PagingDraftResponse {
  messageId: string;
  version: string;
}

/** Encodes `<provider>:<verb>:<externalId>` (mirrors `libs/comms/src/paging-target.ts`,
 * the server-side ONE parser of this string — see its header for why the verb
 * lives here rather than in a separate field, senior design review finding M1). */
function pagingChannel(provider: PagingProvider, verb: string, externalId: string): string {
  return `${provider}:${verb}:${externalId}`;
}

/** Draft an acknowledge/resolve(PD)/close(OG) action against an already-linked
 * incident/alert. "Create" has no equivalent here — out of scope for v1. */
export async function draftPagingAction(
  slug: string,
  incident: string,
  provider: PagingProvider,
  verb: 'acknowledge' | 'resolve' | 'close',
  externalId: string,
): Promise<PagingDraftResponse> {
  return fetchJson(`${incidentPath(slug, incident)}/comms/messages`, {
    method: 'POST',
    body: { channel: pagingChannel(provider, verb, externalId), kind: provider === 'pagerduty' ? 'pd-action' : 'og-action' },
  });
}

export async function approvePagingAction(slug: string, incident: string, messageId: string, version: string): Promise<void> {
  await fetchJson(`${incidentPath(slug, incident)}/comms/messages/${encodeURIComponent(messageId)}/approve`, {
    method: 'POST',
    body: { version },
  });
}

export interface PagingSendResult {
  status: string;
  simulated?: boolean;
  output?: string;
  reason?: string;
}

export async function sendPagingAction(slug: string, incident: string, messageId: string): Promise<PagingSendResult> {
  return fetchJson(`${incidentPath(slug, incident)}/comms/messages/${encodeURIComponent(messageId)}/send`, { method: 'POST' });
}

export interface PagingWriteEnableBody {
  enabled: boolean;
  writeAsEmail?: string;
}

export async function setPagingWriteEnabled(slug: string, provider: PagingProvider, body: PagingWriteEnableBody): Promise<PagingWriteStatus> {
  return fetchJson(`${orgPath(slug)}/integrations/${provider}/write-enable`, { method: 'POST', body });
}
