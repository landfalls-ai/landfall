// memory-entry-row.ts — the one `org_memory_entries` row → `MemoryEntry`
// projection, shared by the Postgres store and retriever (pluggable-core
// T072; moved verbatim from org-memory.repository.ts).
import { parseEvidence, type MemoryEntry, type MemoryEntryKind, type MemoryEntryStatus, type MemoryLens } from '@landfall/org-memory';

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
  // specs/20261002-second-brain-learning-cycle (migration 0070). Optional for
  // the same reason: a row shape from before that migration reads as a fact
  // with no lens and no stored evidence.
  kind?: string;
  lens?: string | null;
  reasoning?: string | null;
  evidence?: unknown;
  humanCorrected?: boolean;
  supersededBy?: string | null;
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
    kind: (row.kind === 'lesson' ? 'lesson' : 'fact') as MemoryEntryKind,
    lens: (row.lens ?? null) as MemoryLens | null,
    reasoning: row.reasoning ?? null,
    evidence: parseEvidence(row.evidence),
    humanCorrected: row.humanCorrected === true,
    supersededBy: row.supersededBy ?? null,
  };
}
