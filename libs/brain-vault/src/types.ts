// types.ts: what the vault is rendered from and what it is rendered to
// (specs/20261002-second-brain-vault, contracts/vault.md section 2).
//
// Pure data. The caller (core-api's `MemoryVaultService`) assembles a
// `VaultInput` from the stores incident memory already has; nothing here
// reads anything. Every id in the input is a join key between the lists. An id
// reaches the output only as `landfall_id`, and only when rendering with
// `ids: 'include'`.

export type PageKind =
  | 'start'
  | 'schema'
  | 'index'
  | 'log'
  | 'health'
  | 'lesson'
  | 'resource'
  | 'incident'
  | 'improvement'
  /** A small page left at an earlier name of a renamed lesson. It links to the lesson and holds nothing else. */
  | 'redirect'
  | 'note'
  | 'skill'
  | 'view'
  | 'canvas'
  | 'config';

/** One file of the vault. `path` uses `/` and is relative to the vault root. */
export interface VaultFile {
  path: string;
  content: string;
  kind: PageKind;
  title: string;
  /** One line, for the index and for search results. */
  summary: string;
}

export type VaultMaturity = 'seedling' | 'growing' | 'established' | 'retired';
export type VaultRelation = 'confirms' | 'refines' | 'contradicts' | 'replaces';

/** One admitted finding a lesson rests on, quoted by the host. */
export interface VaultEvidence {
  incidentId: string;
  /** The incident's human-readable id, e.g. "Acme 3". Null when it no longer resolves. */
  incidentDisplayId: string | null;
  incidentTitle: string | null;
  /** The finding's place on that incident's timeline. */
  seq: number;
  quote: string;
  /** When the finding was stated (ISO). */
  at: string;
  /** False once the finding was withdrawn. It stays, marked. */
  stillAdmitted: boolean;
}

export interface VaultHistoryItem {
  seq: number;
  /** The stored event type, e.g. `memory.entry.corroborated`. */
  type: string;
  /** Who made the change, in words. Never a user id. */
  actor: string;
  at: string;
  /** The change in a sentence. */
  summary: string;
  incidentId?: string;
  incidentDisplayId?: string | null;
  /** The wording before a refinement or a correction. */
  previous?: { title: string; summary: string };
}

export interface VaultLessonLink {
  /** `out`: this lesson says it about the other. `in`: the other says it about this one. */
  direction: 'out' | 'in';
  relation: VaultRelation;
  reason: string;
  /** The other lesson's id. A link to a lesson that is not in the input is left out. */
  lessonId: string;
}

export interface VaultLessonUse {
  incidentId: string;
  incidentDisplayId: string | null;
  at: string;
  offeredVia: 'query' | 'room-open';
  outcome: 'helped' | 'did_not_apply' | 'wrong' | null;
}

/** One belief of incident memory: a learned lesson, or a fact a person added. */
export interface VaultLesson {
  id: string;
  kind: 'fact' | 'lesson';
  lens: string | null;
  title: string;
  /** What incident memory believes, in its own words. */
  statement: string;
  reasoning: string | null;
  /** The stored status: `active`, `conflicted` or `downgraded`. */
  status: string;
  maturity: VaultMaturity;
  contested: boolean;
  humanCorrected: boolean;
  subject: { type: string; key: string };
  createdAt: string;
  updatedAt: string;
  lastConfirmedAt: string | null;
  /** Distinct incidents the lesson rests on. */
  incidentCount: number;
  /** Findings it still rests on (withdrawn ones are not counted). */
  evidenceCount: number;
  uses: { total: number; helped: number; wrong: number };
  /** The lesson that replaced this one, when it was superseded. */
  supersededById: string | null;
  /** The name of the person who added it by hand, when one did. */
  addedByName?: string | null;
  /** The incidents it rests on. */
  sourceIncidents: Array<{ incidentId: string; incidentDisplayId: string | null }>;
  evidence: VaultEvidence[];
  history: VaultHistoryItem[];
  links: VaultLessonLink[];
  usedIn: VaultLessonUse[];
}

/** One quoted finding behind a resource or a dependency. */
export interface VaultArchitectureEvidence {
  incidentId: string;
  incidentDisplayId: string | null;
  incidentTitle: string | null;
  seq: number;
  quote: string;
  /** Why the finding says this resource or dependency exists. */
  reasoning: string;
  at: string;
}

/** One active element of the architecture incident memory has pieced together. */
export interface VaultResource {
  id: string;
  key: string;
  /** `service`, `component`, `data_store` or `external_dependency`. */
  type: string;
  title: string;
  summary?: string | null;
  /** True when it is known only from incidents. */
  assumed: boolean;
  /** Where it is known from: `incident`, `document`, `manual`, or an integration id. */
  origins: string[];
  createdAt?: string | null;
  lastObservedAt: string | null;
  evidence: VaultArchitectureEvidence[];
}

/** `fromId` depends on `toId`. Both are resource ids. */
export interface VaultDependency {
  id: string;
  fromId: string;
  toId: string;
  assumed: boolean;
  origins: string[];
  lastObservedAt: string | null;
  evidence: VaultArchitectureEvidence[];
}

export interface VaultEvidenceRef {
  seq: number;
  quote: string;
}

export interface VaultReviewProse {
  text: string;
  evidence: VaultEvidenceRef[];
}

/** The learning review of one close of one incident. */
export interface VaultReview {
  id: string;
  generatedBy: 'model' | 'fallback';
  /** When the review was written (ISO). */
  createdAt: string;
  narrative: VaultReviewProse[];
  contributingFactors: VaultReviewProse[];
  wentWell: VaultReviewProse[];
  timings: { acknowledgeMs: number | null; diagnoseMs: number | null; mitigateMs: number | null; resolveMs: number | null };
  lessons: Array<{ lessonId: string | null; lens: string; title: string; outcome: string; evidence: VaultEvidenceRef[] }>;
  architecture: {
    elements: Array<{ resourceId: string | null; type: string; title: string; reasoning: string; isNew: boolean; evidence: VaultEvidenceRef[] }>;
    relationships: Array<{ dependencyId: string | null; fromTitle: string; toTitle: string; reasoning: string; isNew: boolean; evidence: VaultEvidenceRef[] }>;
  };
  recommendations: Array<{ improvementId: string | null; kind: string; title: string; endState: string; priority: string }>;
}

/** An incident that has a complete learning review. */
export interface VaultIncident {
  id: string;
  /** The human-readable id, e.g. "Acme 3". */
  displayId: string;
  title: string;
  status: string | null;
  openedAt: string | null;
  resolvedAt: string | null;
  review: VaultReview;
}

/** A tracked recommendation from a learning review. */
export interface VaultImprovement {
  id: string;
  title: string;
  kind: string;
  endState: string;
  priority: string;
  status: string;
  ownerName: string | null;
  linkUrl: string | null;
  sourceIncidentId: string;
  sourceIncidentDisplayId: string | null;
  sourceLessonId: string | null;
  sourceLessonTitle: string | null;
  createdAt: string;
  statusChangedAt: string | null;
  statusChangedBy: string | null;
}

export interface VaultInput {
  org: { slug: string; name: string };
  /** ISO. The only clock the render reads. */
  generatedAt: string;
  /** The web app's base address, for `landfall_url`. */
  webBaseUrl: string;
  /** Every entry the member list shows: not deleted, not expired, retired included. */
  lessons: VaultLesson[];
  /** Active architecture elements, each with its evidence. */
  resources: VaultResource[];
  /** Active `depends on` relationships, each with its evidence. */
  dependencies: VaultDependency[];
  /** Incidents that have a complete learning review. */
  incidents: VaultIncident[];
  improvements: VaultImprovement[];
}

export interface RenderOptions {
  /** `include`: pages carry `landfall_id` (the download). `omit`: no output contains an internal id (the connector). */
  ids: 'include' | 'omit';
}

/** Where each entity landed, so a caller can answer "which entry is this page" without reading the page. */
export interface VaultPathIndex {
  /** Page path to the id of the lesson, resource, incident or improvement it renders. */
  lessons: Record<string, string>;
  resources: Record<string, string>;
  incidents: Record<string, string>;
  improvements: Record<string, string>;
}

export interface RenderedVault {
  files: VaultFile[];
  index: VaultPathIndex;
}

export interface WikiLink {
  /** The target as written, without anchor or label. */
  target: string;
  /** Text after `#`, e.g. `^ev-5`, or null. */
  anchor: string | null;
  label: string | null;
  /** The line the link stands on, trimmed. */
  line: string;
}

export interface SearchResult {
  path: string;
  title: string;
  kind: PageKind;
  summary: string;
  snippet: string;
}

export interface VaultChange {
  /** YYYY-MM-DD. */
  date: string;
  action: string;
  title: string;
  path: string;
}
