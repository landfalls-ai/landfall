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
  | 'memory.entry.deleted'
  // specs/20261002-second-brain-learning-cycle: the four ways a belief changes
  // without a person. `corroborated` adds an incident and its evidence and
  // leaves the text alone; `superseded` retires an untouched seedling a later
  // incident replaced; `linked` records a reasoned relation to another belief;
  // `evidence_withdrawn` marks one finding as no longer admitted while other
  // support remains.
  | 'memory.entry.corroborated'
  | 'memory.entry.superseded'
  | 'memory.entry.linked'
  | 'memory.entry.evidence_withdrawn'
  // The claim that superseded an entry was itself withdrawn: the entry is in
  // force again (review round 2026-10-02). The only way out of `downgraded`,
  // and only for an entry that was superseded, never for one a person retired.
  | 'memory.entry.reinstated';

/** The event types whose `sourceClaimRef` is a claim the entry RESTS ON. The
 * three learning types left out carry a ref for the audit trail only: the
 * claim that contradicted the entry, or the one that was withdrawn from it,
 * is not support, and reading it as support would let a contradiction count
 * as a re-learning of the belief it contradicts. `conflict_flagged` stays in
 * for the entries written before this feature, whose readers already count it. */
export const SUPPORTING_EVENT_TYPES: ReadonlySet<MemoryEventType> = new Set<MemoryEventType>([
  'memory.entry.created',
  'memory.entry.revised',
  'memory.entry.conflict_flagged',
  'memory.entry.corroborated',
]);

/** What a lesson is about (specs/20261002-second-brain-learning-cycle, FR-004). */
export type MemoryLens = 'architecture' | 'stability' | 'continuity' | 'response';
export const MEMORY_LENSES: readonly MemoryLens[] = ['architecture', 'stability', 'continuity', 'response'];

/** Derived at read time by `deriveMaturity`, never stored (FR-014). */
export type MemoryMaturity = 'seedling' | 'growing' | 'established' | 'retired';

/** A reasoned relation between two beliefs. */
export type MemoryRelation = 'confirms' | 'refines' | 'contradicts' | 'replaces';
export const MEMORY_RELATIONS: readonly MemoryRelation[] = ['confirms', 'refines', 'contradicts', 'replaces'];

/** `fact`: written before the learning cycle, or hand-added. `lesson`: learned. */
export type MemoryEntryKind = 'fact' | 'lesson';

/** What a later incident showed about a belief that was offered to it. */
export type MemoryUseOutcome = 'helped' | 'did_not_apply' | 'wrong';

/** How a belief reached an incident: Beacon asked, or the room was offered it. */
export type MemoryOfferedVia = 'query' | 'room-open';

/**
 * One admitted finding a belief rests on. `quote` is the finding's own
 * statement, copied by the host. `admitted: false` marks evidence that was
 * withdrawn later; it stays on the entry so the belief can show what it used
 * to rest on (FR-015), and it no longer counts as support.
 */
export interface MemoryEvidenceItem {
  incidentId: string;
  seq: number;
  quote: string;
  /** When the finding was stated. */
  at: string;
  admitted?: boolean;
}

/** What a learned write carries beyond a legacy one. */
export interface LearnedContent {
  lens: MemoryLens;
  reasoning: string;
  evidence: MemoryEvidenceItem[];
}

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
      /** Set by the learning pass so a link or a supersede in the same batch
       * can name the entry before it exists; a store generates one otherwise. */
      entryId?: string;
      /** Present on a learned lesson; absent on a legacy fact. */
      learned?: LearnedContent;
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
      /** Present when the learning pass refines a lesson: the store keeps the
       * previous text in the event payload (FR-011) and unions the evidence. */
      learned?: LearnedContent;
    }
  | {
      /**
       * A later incident supports an existing belief (FR-010). The text is not
       * touched: the incident and its evidence are added, nothing else.
       */
      kind: 'corroborate';
      entryId: string;
      evidence: MemoryEvidenceItem[];
      sourceIncidentId: string;
      sourceClaimRef: SourceClaimRef;
      /** Why this incident is read as support, kept on the event: the model's
       * own reason, or the host's when it matched the two automatically. */
      reason?: string;
    }
  | {
      /**
       * An untouched seedling replaced by a later lesson (FR-012). The entry
       * stays readable; `supersededBy` names its replacement.
       */
      kind: 'supersede';
      entryId: string;
      supersededBy: string;
      reason: string;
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
  /** specs/20261002-second-brain-learning-cycle (migration 0070). All
   * optional: an entry written before that feature, and every backend's
   * hand-built fixture, reads as a `fact` with no lens and no evidence. */
  kind?: MemoryEntryKind;
  lens?: MemoryLens | null;
  /** Why the brain holds this, in a sentence or two. */
  reasoning?: string | null;
  /** The findings it rests on, withdrawn ones included (marked). Carries raw
   * incident ids: a route that reaches a non-member surface must not spread it. */
  evidence?: MemoryEvidenceItem[];
  /** True once a person corrected it. Learning never rewrites such an entry (FR-013). */
  humanCorrected?: boolean;
  /** The entry that replaced this one, when it was superseded. */
  supersededBy?: string | null;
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
   * The PRIMARY claims of this entry: the one claim each supporting event was
   * written from. A lesson's further findings are in `evidence`, not here, so
   * a fold can tell "this entry was written from that finding" from "that
   * finding is one of several it cites" (review round 2026-10-02, L1).
   *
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
  /** specs/20261002-second-brain-learning-cycle: what `buildLearningWrites`
   * reads beyond the legacy fold. `buildMemoryWrites` ignores all of it. */
  kind?: MemoryEntryKind;
  lens?: MemoryLens | null;
  evidence?: MemoryEvidenceItem[];
  /** A person wrote or corrected it. */
  humanTouched?: boolean;
  supersededBy?: string | null;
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
