// audit.ts — the tenant audit-log endpoints (feature US9/T082,
// `GET /o/:slug/audit`; feature 20260904-091743 adds the paged view and the
// export). `listAudit` keeps the original bare-array shape for
// GitHubConnection.tsx, which filters entries client-side.
import { fetchJson, fetchResponse, orgPath } from '@landfall/warroom-ui';

export interface AuditLogEntry {
  id?: string;
  actorType?: string;
  actorId?: string;
  actorDisplayName?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  outcome?: 'allowed' | 'denied';
  occurredAt?: string;
  incidentId?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditLogPage {
  items: AuditLogEntry[];
  nextCursor: string | null;
}

export interface AuditFilter {
  from?: string;
  to?: string;
  actorId?: string;
  outcome?: 'allowed' | 'denied';
  incidentId?: string;
  /** specs/20261018-ui-overhaul (R7): leave out heartbeats, polls and widget refreshes. */
  routine?: 'hide';
}

export type AuditExportFormat = 'csv' | 'json';

export async function listAudit(slug: string): Promise<AuditLogEntry[]> {
  return fetchJson<AuditLogEntry[]>(`${orgPath(slug)}/audit`);
}

function filterParams(filter: AuditFilter): URLSearchParams {
  const usp = new URLSearchParams();
  if (filter.from) usp.set('from', filter.from);
  if (filter.to) usp.set('to', filter.to);
  if (filter.actorId) usp.set('actorId', filter.actorId);
  if (filter.outcome) usp.set('outcome', filter.outcome);
  if (filter.incidentId) usp.set('incidentId', filter.incidentId);
  if (filter.routine) usp.set('routine', filter.routine);
  return usp;
}

/** Newest first, paged; `cursor` from the previous page's `nextCursor`. */
export async function listAuditPage(slug: string, filter: AuditFilter, cursor?: string | null, limit = 100): Promise<AuditLogPage> {
  const usp = filterParams(filter);
  usp.set('limit', String(limit));
  if (cursor) usp.set('cursor', cursor);
  return fetchJson<AuditLogPage>(`${orgPath(slug)}/audit?${usp.toString()}`);
}

/** The export file (capped server-side); `capped` mirrors the response header. */
export async function exportAudit(
  slug: string,
  filter: AuditFilter,
  format: AuditExportFormat,
): Promise<{ blob: Blob; filename: string; capped: boolean }> {
  const usp = filterParams(filter);
  usp.set('format', format);
  // Through the shared client (P3a): same bearer, same 401 refresh, and the
  // host transport in Edge — never a hand-rolled `fetch`.
  const res = await fetchResponse(`${orgPath(slug)}/audit/export?${usp.toString()}`);
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  return {
    blob: await res.blob(),
    filename: match?.[1] ?? `audit-${slug}.${format}`,
    capped: res.headers.get('x-landfall-export-capped') === 'true',
  };
}
