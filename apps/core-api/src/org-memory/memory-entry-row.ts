// memory-entry-row.ts — the one `org_memory_entries` row → `MemoryEntry`
// projection, shared by the Postgres store and retriever (pluggable-core
// T072; moved verbatim from org-memory.repository.ts).
import type { MemoryEntry, MemoryEntryStatus } from '@landfall/org-memory';

export function toMemoryEntry(row: {
  id: string;
  subjectType: string;
  subjectKey: string;
  tags: string[];
  title: string;
  summary: string;
  confidence: string;
  status: string;
  revision: number;
  sourceIncidentIds: string[];
  createdByName?: string | null;
  createdAt: Date;
  updatedAt: Date;
  // specs/20260921-101054-war-room-chat-context (T057, migration 0068):
  // absent on any row read before this feature (older Prisma Client
  // generations of the same table shape) — treated as never-expiring.
  expiresAt?: Date | null;
}): MemoryEntry {
  return {
    id: row.id,
    subjectType: row.subjectType as MemoryEntry['subjectType'],
    subjectKey: row.subjectKey,
    tags: row.tags,
    title: row.title,
    summary: row.summary,
    confidence: row.confidence as MemoryEntry['confidence'],
    status: row.status as MemoryEntryStatus,
    revision: row.revision,
    sourceIncidentIds: row.sourceIncidentIds,
    // Grandbo epic (Story 3): present only on a manually-created entry.
    // Deliberately NOT `createdByUserId` here — that column is server-side
    // only, never part of the `MemoryEntry` shape any consumer sees
    // (research.md R13, senior review S6 — avoids leaking a raw user id
    // through the broader-scoped Edge Bridge route, which spreads whatever
    // this function returns verbatim).
    ...(row.createdByName ? { createdByName: row.createdByName } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(row.expiresAt ? { expiresAt: row.expiresAt.toISOString() } : {}),
  };
}
