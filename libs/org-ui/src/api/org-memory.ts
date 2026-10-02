// Org Memory (feature 054), Story 6 admin surface — contracts/admin-api.md.
// Grandbo epic (specs/20260818-180433-grandbo-context-lake-explorer) extends
// this with the member-gated entries/citations reads and manual creation —
// contracts/grandbo-admin-api.md.
// Thin fetchJson/fetchVoid wrappers, matching api/integrations.ts's shape.
import { fetchJson, fetchVoid, orgPath } from '@landfall/warroom-ui';
import type { MemoryLearningFields } from './learning';

export type MemoryConfidence = 'established' | 'unconfirmed';
export type MemoryEntryStatus = 'active' | 'conflicted' | 'downgraded' | 'deleted';
export type MemorySubjectType = 'service' | 'dependency' | 'alert_pattern' | 'vendor' | 'runbook' | 'other';

/** One source incident, paired for both display and linking (research.md
 * R16/S9 — a display id alone can't build a link, a raw id alone can't be
 * shown to a human). */
export interface IncidentRef {
  incidentId: string;
  incidentDisplayId: string;
}

/** The shape `GET /o/:slug/memory` (admin, Story 6) and
 * `GET /o/:slug/memory/entries` (member, Grandbo Story 1/2) both return, one
 * of the three independent places this shape is declared (research.md N11 —
 * the other two are `libs/org-memory/src/types.ts` and this module's own
 * `toMemoryEntry` mapper in `org-memory.repository.ts`). */
export interface MemoryEntry {
  id: string;
  subjectType: MemorySubjectType;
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

/** The Grandbo member-facing entries route's shape — `sourceIncidents` is
 * paired (not the bare `sourceIncidentIds` the admin route still returns),
 * and `createdByName` is present only on a manually-created entry. Never
 * `createdByUserId` — that stays server-side only (research.md R13).
 *
 * Feature 20261002-second-brain-learning-cycle (contracts/rest.md section 1):
 * the route now also sends what the brain knows about each thought (kind,
 * lens, maturity, how many incidents support it, how it was used, whether it
 * is contested). Those are `MemoryLearningFields`, all optional here, so the
 * page still renders against a server that has not shipped them. */
export interface GrandboEntry extends MemoryLearningFields {
  id: string;
  subjectType: MemorySubjectType;
  subjectKey: string;
  tags: string[];
  title: string;
  summary: string;
  confidence: MemoryConfidence;
  status: MemoryEntryStatus;
  revision: number;
  sourceIncidents: IncidentRef[];
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Citation {
  citingIncidentId: string;
  citingIncidentDisplayId: string;
  citedAt: string;
}

export async function listMemoryEntries(slug: string): Promise<MemoryEntry[]> {
  const r = await fetchJson<{ entries?: MemoryEntry[] }>(`${orgPath(slug)}/memory`);
  return r.entries ?? [];
}

/** Grandbo epic (Story 1/2, research.md R14) — every non-`deleted` entry,
 * member-readable, plus whether THIS caller may administer memory
 * (create/edit/delete) — the flag `GrandboPage.tsx` uses to decide whether
 * to render the add-entry action and the edit/delete controls (FR-020). */
export async function listVisibleMemoryEntries(slug: string): Promise<{ entries: GrandboEntry[]; canAdminister: boolean }> {
  return fetchJson(`${orgPath(slug)}/memory/entries`);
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

/** Grandbo epic (Story 3) — an admin's direct, manually-authored entry. */
export async function createMemoryEntry(
  slug: string,
  input: { subjectType: MemorySubjectType; subjectKey: string; title: string; summary: string },
): Promise<GrandboEntry> {
  return fetchJson(`${orgPath(slug)}/memory`, { method: 'POST', body: input });
}

/** Grandbo epic (Story 4) — every incident that has cited this entry. */
export async function getMemoryEntryCitations(slug: string, entryId: string): Promise<Citation[]> {
  const r = await fetchJson<{ citations?: Citation[] }>(`${orgPath(slug)}/memory/${encodeURIComponent(entryId)}/citations`);
  return r.citations ?? [];
}
