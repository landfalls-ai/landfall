// Org Memory (feature 054), Story 6 admin surface — contracts/admin-api.md.
// Thin fetchJson/fetchVoid wrappers, matching api/integrations.ts's shape.
import { fetchJson, fetchVoid, orgPath } from './client';

export type MemoryConfidence = 'established' | 'unconfirmed';
export type MemoryEntryStatus = 'active' | 'conflicted' | 'downgraded' | 'deleted';

export interface MemoryEntry {
  id: string;
  subjectType: string;
  subjectKey: string;
  tags: string[];
  title: string;
  summary: string;
  confidence: MemoryConfidence;
  status: MemoryEntryStatus;
  revision: number;
  sourceIncidentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export async function listMemoryEntries(slug: string): Promise<MemoryEntry[]> {
  const r = await fetchJson<{ entries?: MemoryEntry[] }>(`${orgPath(slug)}/memory`);
  return r.entries ?? [];
}

export async function correctMemoryEntry(
  slug: string,
  entryId: string,
  patch: { title?: string; summary?: string },
): Promise<MemoryEntry> {
  return fetchJson(`${orgPath(slug)}/memory/${encodeURIComponent(entryId)}`, {
    method: 'PATCH',
    body: patch,
  });
}

export async function deleteMemoryEntry(slug: string, entryId: string): Promise<void> {
  await fetchVoid(`${orgPath(slug)}/memory/${encodeURIComponent(entryId)}`, { method: 'DELETE' });
}
