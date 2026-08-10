// types.ts — the pure, framework-free type surface for Org Memory (feature 054,
// specs/054-org-memory/data-model.md). Everything here is either a plain data
// shape persisted by `apps/core-api/src/org-memory/` or re-exported from an
// existing library, never redefined (R1): `Confidence` is feature 034/042's
// own `'established' | 'working-theory'` vocabulary — a memory entry's
// admission gate is the same gate everything else in this codebase already
// uses, not a second, competing one.

export type { Confidence, ClassifiedClaim } from '@landfall/mcp-gateway';

/**
 * The append-only source of truth (data-model.md `org_memory_events`).
 * `entry_id` is generated client-side and reused across `created` → `revised`
 * → … so it exists before the first insert (R4).
 */
export type MemoryEventType =
  | 'memory.entry.created'
  | 'memory.entry.revised'
  | 'memory.entry.conflict_flagged'
  | 'memory.entry.downgraded'
  | 'memory.entry.corrected'
  | 'memory.entry.deleted';

/** The exact source-incident claim a piece of content rested on (R5). */
export interface SourceClaimRef {
  incidentId: string;
  seq: number;
}

/** One subject a memory entry is about (data-model.md — not a separate table). */
export type MemorySubjectType = 'service' | 'dependency' | 'alert_pattern' | 'vendor' | 'runbook' | 'other';

/** The current-state projection's status (data-model.md's state machine). */
export type MemoryEntryStatus = 'active' | 'conflicted' | 'downgraded' | 'deleted';

/** Confidence label stored on an entry — same vocabulary as {@link Confidence},
 * named separately only because "unconfirmed" reads better than
 * "working-theory" in a memory entry a human will read (FR-002). */
export type MemoryConfidence = 'established' | 'unconfirmed';

/** A pending write this fold proposes — the extraction/downgrade services turn
 * this into an actual `org_memory_events` row + projection update. Pure output,
 * no I/O performed here. */
export type MemoryWrite =
  | {
      kind: 'create';
      subjectType: MemorySubjectType;
      subjectKey: string;
      tags: string[];
      title: string;
      summary: string;
      confidence: MemoryConfidence;
      sourceIncidentId: string;
      sourceClaimRef: SourceClaimRef;
    }
  | {
      kind: 'revise';
      entryId: string;
      title: string;
      summary: string;
      confidence: MemoryConfidence;
      sourceIncidentId: string;
      sourceClaimRef: SourceClaimRef;
    }
  | {
      kind: 'conflict';
      entryId: string;
      proposedTitle: string;
      proposedSummary: string;
      sourceIncidentId: string;
      sourceClaimRef: SourceClaimRef;
    };

/** The current-state projection row (data-model.md `org_memory_entries`). */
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

/** A minimal, already-existing entry as `buildMemoryWrites` needs to see it —
 * deliberately narrower than {@link MemoryEntry} so callers don't have to
 * assemble fields this fold never reads. */
export interface ExistingEntryForExtraction {
  id: string;
  subjectType: MemorySubjectType;
  subjectKey: string;
  status: MemoryEntryStatus;
  confidence: MemoryConfidence;
  /** The entry's current content, for the conflict check (R5/US5). */
  title: string;
  summary: string;
}

/** Input to {@link buildMemoryWrites} — a candidate subject already identified
 * by the caller (subject identification from postmortem content is a service-
 * layer concern; see Assumptions in spec.md) plus its classified claim. */
export interface CandidateMemoryFact {
  subjectType: MemorySubjectType;
  subjectKey: string;
  tags: string[];
  title: string;
  summary: string;
  /** 'established' | 'working-theory' from `classifyClaims` — this fold is
   * where FR-002's label decision is actually made (never silently upgraded). */
  confidence: import('@landfall/mcp-gateway').Confidence;
  sourceIncidentId: string;
  sourceClaimRef: SourceClaimRef;
}

/** Organization Memory Summary (Story 7, FR-017) — computed, never stored. */
export interface OrgMemorySummary {
  totalEntries: number;
  bySubjectType: Record<string, number>;
  byStatus: Record<string, number>;
  mostRecentUpdateAt: string | null;
}
