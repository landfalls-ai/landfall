// audit.ts — the tenant audit-log query endpoint (feature US9/T082,
// `GET /o/:slug/audit`). Feature 20260818 (T036) is this client's first
// consumer: GitHubConnection.tsx filters the same entries client-side to a
// `source = 'github'` view, rather than a parallel logging path or a new
// backend endpoint.
import { fetchJson, orgPath } from './client';

export interface AuditLogEntry {
  id?: string;
  actorType?: string;
  actorId?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  outcome?: 'allowed' | 'denied';
  occurredAt?: string;
}

export async function listAudit(slug: string): Promise<AuditLogEntry[]> {
  return fetchJson<AuditLogEntry[]>(`${orgPath(slug)}/audit`);
}
