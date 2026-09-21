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
      /**
       * The subject the revised entry is filed under, feature 20260904-095747
       * (D6, research R5; PR #2174 review). A candidate matched to an entry by
       * `sourceClaimRef` may carry a newly derived real subject while the entry
       * still sits under a stale tag-derived key (`other` / `foo-bar-baz`); the
       * revise moves the entry, so a later incident deriving the same real
       * subject finds it instead of creating a duplicate beside it.
       */
      subjectType: MemorySubjectType;
      subjectKey: string;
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

/** The current-state projection row (data-model.md `org_memory_entries`).
 *
 * `sourceIncidentIds` stays a bare raw-id array here, unchanged from feature
 * 054 — this is the internal/core shape every existing consumer (diagnosis
 * agent, chat lookup, MCP tool, extraction) already reads. The Grandbo
 * epic's member-facing routes pair each id with a display id for
 * linking+labeling (research.md R16/S9), but that pairing is a
 * response-shaping concern for those specific routes (see
 * `apps/core-api/src/org-memory/org-memory-summary.controller.ts`), not a
 * change to this shared core type — widening it here would ripple into
 * every internal consumer that has no use for a display id at all. */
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
  /** Grandbo epic (Story 3): set only on a manually-created entry — never
   * `createdByUserId` (research.md R13, that stays server-side only). */
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
  /** 20260825-architecture-map (senior design review M5): how many days old the
   * content this entry rests on is. Optional/additive — never set for a real
   * `OrgMemoryEntry` row (its own age isn't currently surfaced); set by the
   * Architecture Map's read-time adapter (data-model.md §6) so FR-020
   * ("age travels with the content") reaches the agent without a second,
   * parallel response shape. */
  ageDays?: number;
  /** 20260825-architecture-map (senior design review M5): the source
   * document/connection title(s) this entry's content rests on. Optional/
   * additive, same rationale as `ageDays` — satisfies FR-019 (attribution)
   * for architecture-derived entries without touching every existing
   * consumer's contract. */
  sourceDocumentTitles?: string[];
  /** specs/20260921-101054-war-room-chat-context (T057, migration 0068): set
   * only on an entry a human accepted from an in-room memory proposal with an
   * expiry. `undefined`/`null` means it never expires. `listActive`/
   * `listVisible` and both retrievers already exclude expired rows at the
   * source (T052c), so a caller seeing this field non-null and in the past
   * should not normally happen outside the admin `listAll` view, which is
   * the one read path that intentionally still surfaces expired entries
   * (greyed, per the Grandbo explorer). */
  expiresAt?: string | null;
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
  /**
   * Every source claim this entry's content has rested on (its `created` /
   * `revised` events' `sourceClaimRef`s), feature 20260904-095747 (D6,
   * research R5). `buildMemoryWrites` matches a candidate to an existing entry
   * by this BEFORE the subject key, so a re-extraction of the same claim under
   * a newly derived subject revises the entry instead of creating a second one
   * beside the old tag-keyed one. Optional so a caller that never recorded
   * refs (a hand-built fixture) still folds by subject alone.
   */
  sourceClaimRefs?: SourceClaimRef[];
  /** The incidents already attributed to this entry, so an identical
   * re-extraction from one of them is a no-op rather than a revision. */
  sourceIncidentIds?: string[];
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
