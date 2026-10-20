// learning.ts: incident memory's learning surface (feature
// 20261002-second-brain-learning-cycle, contracts/rest.md). Incident memory learns by
// itself after every incident, so every read here exists to let a person ask
// "why does it believe this": a thought's evidence and history, the review of
// one incident, the architecture picture and why each part of it is there, and
// the improvements the reviews recommended.
//
// A browser-side mirror of the contract, like `resources.ts`: this lib cannot
// import `@landfall/contracts`. The shapes follow contracts/rest.md field for
// field; when the two disagree, that file wins.
//
// Nothing here applies a change to anybody's system. An improvement is a
// tracked recommendation: its status, owner and tracker link can be edited,
// and that is all (FR-023).
import { fetchJson, incidentPath, orgPath } from '@landfall/warroom-ui';
import type { GrandboEntry } from './org-memory';

// ── Shared types (contracts/rest.md "Shared types") ─────────────────────────

export type Lens = 'architecture' | 'stability' | 'continuity' | 'response';
export type Maturity = 'seedling' | 'growing' | 'established' | 'retired';
export type Relation = 'confirms' | 'refines' | 'contradicts' | 'replaces';
export type LessonOutcome = 'new' | 'corroborated' | 'refined' | 'contested' | 'superseded';
export type UseOutcome = 'helped' | 'did_not_apply' | 'wrong';
export type ImprovementKind = 'investigate' | 'mitigate' | 'repair' | 'detect' | 'prevent';
export type ImprovementStatus = 'open' | 'done' | 'dismissed';
export type Priority = 'p1' | 'p2' | 'p3';

/** A quoted admitted finding. The quote is copied from the claim by the server, never written by a model. */
export interface EvidenceRef {
  seq: number;
  quote: string;
}

// ── 1. Memory entries ───────────────────────────────────────────────────────

/** How often a thought was offered to a later investigation, and how that went. */
export interface MemoryUses {
  total: number;
  helped: number;
  wrong: number;
}

/**
 * What `GET /memory/entries` adds to each entry. Every field is optional on the
 * wire as far as this client is concerned: the page must render against a
 * server that has not shipped them yet (`features/grandbo/belief.ts` supplies
 * the defaults).
 */
export interface MemoryLearningFields {
  /** `fact` is a legacy or hand-added entry; `lesson` was learned from an incident. */
  kind?: 'fact' | 'lesson';
  lens?: Lens | null;
  /** Derived at read time (contracts/rest.md section 7). */
  maturity?: Maturity;
  /** Distinct supporting incidents. */
  corroborations?: number;
  uses?: MemoryUses;
  /** An active entry links to this one with `contradicts`. */
  contested?: boolean;
  evidenceCount?: number;
  humanCorrected?: boolean;
  supersededBy?: string | null;
  /** Newest evidence or corroboration. */
  lastConfirmedAt?: string | null;
}

/** The contract's `MemoryEntryListItem`: the list shape, learning fields included. */
export type MemoryEntryListItem = GrandboEntry;

export interface MemoryEvidence {
  incidentId: string;
  incidentDisplayId: string | null;
  incidentTitle: string | null;
  seq: number;
  quote: string;
  at: string;
  /** False when the finding was withdrawn, quarantined or demoted later. */
  stillAdmitted: boolean;
}

export interface MemoryHistoryEvent {
  seq: number;
  /** `memory.entry.created`, `.revised`, `.corroborated`, `.superseded`, `.linked`,
   * `.evidence_withdrawn`, `.corrected`, `.downgraded`, `.deleted`. */
  type: string;
  actor: string;
  at: string;
  summary: string;
  incidentId?: string;
  incidentDisplayId?: string | null;
  /** The text before a revision or a correction. */
  previous?: { title: string; summary: string };
}

export interface MemoryLink {
  direction: 'out' | 'in';
  relation: Relation;
  reason: string;
  entry: { id: string; title: string; maturity: Maturity; status: string };
}

export interface MemoryUse {
  incidentId: string;
  incidentDisplayId: string | null;
  citedAt: string;
  offeredVia: 'query' | 'room-open';
  outcome: UseOutcome | null;
}

export interface MemoryEntryDetail {
  entry: MemoryEntryListItem;
  reasoning: string | null;
  evidence: MemoryEvidence[];
  history: MemoryHistoryEvent[];
  links: MemoryLink[];
  citations: MemoryUse[];
}

/** Everything behind one thought: why incident memory holds it, how it changed, what it connects to, where it was used. */
export async function getMemoryEntryDetail(slug: string, entryId: string): Promise<MemoryEntryDetail> {
  return fetchJson(`${orgPath(slug)}/memory/entries/${encodeURIComponent(entryId)}`);
}

/** Admin only. The thought stops being offered and stays readable, with the reason in its history. */
export async function retireMemoryEntry(slug: string, entryId: string, reason: string): Promise<MemoryEntryListItem> {
  const r = await fetchJson<{ entry: MemoryEntryListItem }>(`${orgPath(slug)}/memory/${encodeURIComponent(entryId)}/retire`, {
    method: 'POST',
    body: { reason },
  });
  return r.entry;
}

// ── 2. Learning review ──────────────────────────────────────────────────────

export interface ReviewStatement {
  text: string;
  evidence: EvidenceRef[];
}

export interface ReviewTimings {
  acknowledgeMs: number | null;
  diagnoseMs: number | null;
  mitigateMs: number | null;
  resolveMs: number | null;
}

export interface ReviewLesson {
  entryId: string | null;
  lens: Lens;
  title: string;
  statement: string;
  reasoning: string;
  subject: { type: string; key: string; label: string };
  outcome: LessonOutcome;
  evidence: EvidenceRef[];
  relatesTo?: { entryId: string; title: string; relation: Relation; reason: string };
}

export interface ReviewArchitectureElement {
  elementId: string | null;
  key: string;
  type: string;
  title: string;
  reasoning: string;
  isNew: boolean;
  evidence: EvidenceRef[];
}

export interface ReviewArchitectureRelationship {
  relationshipId: string | null;
  fromTitle: string;
  toTitle: string;
  reasoning: string;
  isNew: boolean;
  evidence: EvidenceRef[];
}

export interface ReviewRecommendation {
  improvementId: string | null;
  kind: ImprovementKind;
  title: string;
  endState: string;
  priority: Priority;
}

export interface LearningReview {
  id: string;
  incidentId: string;
  incidentDisplayId: string | null;
  closeSeq: number;
  generatedBy: 'model' | 'fallback';
  createdAt: string;
  narrative: ReviewStatement[];
  contributingFactors: ReviewStatement[];
  wentWell: ReviewStatement[];
  timings: ReviewTimings;
  lessons: ReviewLesson[];
  architecture: {
    elements: ReviewArchitectureElement[];
    relationships: ReviewArchitectureRelationship[];
  };
  recommendations: ReviewRecommendation[];
  /** Drafted items dropped for lack of valid evidence. */
  dropped: number;
}

/**
 * `none`: the incident never closed. `pending`: closed, the learning pass has
 * not finished. `empty`: the pass ran and had nothing admitted to learn from.
 * `complete`: `review` is present.
 */
export interface IncidentLearning {
  status: 'none' | 'pending' | 'complete' | 'empty';
  /** Why there is nothing, beside `status: 'empty'`. Optional: absent reads as `nothing-admitted`. */
  reason?: LearningEmptyReason;
  review?: LearningReview;
}

/**
 * `demo`: the room was a demo or practice room. `disabled`: learning is off
 * for the deployment. `before-feature`: the incident closed before incident memory
 * learned by itself. `nothing-admitted`: no finding reached the shared context.
 */
export type LearningEmptyReason = 'demo' | 'disabled' | 'before-feature' | 'nothing-admitted';

export async function getIncidentLearningReview(slug: string, incidentId: string): Promise<IncidentLearning> {
  return fetchJson(`${incidentPath(slug, incidentId)}/learning`);
}

// ── 3. Architecture picture ─────────────────────────────────────────────────

export type PictureNodeType = 'service' | 'component' | 'data_store' | 'external_dependency';

export interface PictureNode {
  id: string;
  key: string;
  type: PictureNodeType;
  title: string;
  confidence: string;
  humanCorrected: boolean;
  /** For example `['aws']`, `['document']`, `['incident']`, or several. */
  origins: string[];
  /** True when every origin is `incident`: incident memory assumed it, nothing else confirms it. */
  assumed: boolean;
  evidenceCount: number;
  incidentCount: number;
  lastObservedAt: string | null;
}

export interface PictureEdge {
  id: string;
  /** Node ids. `from` depends on `to`. */
  from: string;
  to: string;
  type: 'depends_on';
  origins: string[];
  assumed: boolean;
  evidenceCount: number;
  incidentCount: number;
  lastObservedAt: string | null;
}

export interface ArchitecturePictureView {
  nodes: PictureNode[];
  edges: PictureEdge[];
}

/** Only active elements and relationships. */
export async function getArchitecturePicture(slug: string): Promise<ArchitecturePictureView> {
  return fetchJson(`${orgPath(slug)}/architecture-map/picture`);
}

export interface ArchitectureWhyEvidence {
  incidentId: string;
  incidentDisplayId: string | null;
  incidentTitle: string | null;
  seq: number;
  quote: string;
  reasoning: string;
  at: string;
}

export interface ArchitectureWhy {
  target: {
    kind: 'element' | 'relationship';
    id: string;
    title: string;
    type: string;
    summary?: string | null;
    confidence?: string;
    humanCorrected?: boolean;
    fromTitle?: string;
    toTitle?: string;
    assumed: boolean;
  };
  evidence: ArchitectureWhyEvidence[];
  sources: Array<{ origin: string; label: string; addedAt: string }>;
  history: Array<{ at: string; type: string; summary: string }>;
}

export async function getArchitectureElementWhy(slug: string, elementId: string): Promise<ArchitectureWhy> {
  return fetchJson(`${orgPath(slug)}/architecture-map/elements/${encodeURIComponent(elementId)}/why`);
}

export async function getArchitectureRelationshipWhy(slug: string, relationshipId: string): Promise<ArchitectureWhy> {
  return fetchJson(`${orgPath(slug)}/architecture-map/relationships/${encodeURIComponent(relationshipId)}/why`);
}

// ── 4. Improvements ─────────────────────────────────────────────────────────

export interface Improvement {
  id: string;
  title: string;
  kind: ImprovementKind;
  /** How to tell it is done. */
  endState: string;
  priority: Priority;
  status: ImprovementStatus;
  ownerName: string | null;
  linkUrl: string | null;
  sourceIncidentId: string;
  sourceIncidentDisplayId: string | null;
  sourceEntryId: string | null;
  sourceEntryTitle: string | null;
  createdAt: string;
  statusChangedAt: string | null;
  statusChangedBy: string | null;
}

export type ImprovementStatusFilter = ImprovementStatus | 'all';

export interface ImprovementPatch {
  status?: ImprovementStatus;
  ownerName?: string | null;
  priority?: Priority;
  /** Must be http or https; the server checks it too. */
  linkUrl?: string | null;
}

export async function listImprovements(slug: string, status: ImprovementStatusFilter = 'open'): Promise<Improvement[]> {
  const r = await fetchJson<{ improvements?: Improvement[] }>(`${orgPath(slug)}/improvements?status=${encodeURIComponent(status)}`);
  return r.improvements ?? [];
}

/** Members may change status, owner, priority and the tracker link. Landfall never carries the change out. */
export async function updateImprovement(slug: string, improvementId: string, patch: ImprovementPatch): Promise<Improvement> {
  const r = await fetchJson<{ improvement: Improvement }>(`${orgPath(slug)}/improvements/${encodeURIComponent(improvementId)}`, {
    method: 'PATCH',
    body: patch,
  });
  return r.improvement;
}

// ── 5. Timeline events ──────────────────────────────────────────────────────
// `memory.learned` is rendered by `@landfall/warroom-ui`'s `LearnedCard`, which
// declares the payload it reads. `related.suggested.beliefs` is the one field
// this surface shares with it.

export interface OfferedBelief {
  entryId: string;
  title: string;
  summary: string;
  maturity: Maturity;
  corroborations: number;
}
