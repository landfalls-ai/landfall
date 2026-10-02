// learning.ts: the pure core of the learning pass that runs after every
// finished incident (specs/20261002-second-brain-learning-cycle, plan.md
// "Libraries"; research.md section G for the rules it encodes).
//
// Five functions, no I/O, no model call:
//
//   validateLearningDraft    what a model (or the fallback) drafted, checked
//                            against what the host actually showed it
//   buildDeterministicDraft  the draft when no model is used
//   buildLearningWrites      the merge rules: how a lesson meets the beliefs
//                            the organization already holds
//   deriveMaturity           seedling / growing / established / retired
//   computeLearningTimings   how long each stage of the incident took
//
// WHY THE HOST VALIDATES. The model reads incident text, and incident text is
// written by whoever was in the room, by alert payloads and by pasted content.
// A draft is therefore untrusted: a lesson is written only if it cites a
// finding that (a) the host showed the model and (b) is admitted to the room's
// main context. Quotes are copied here from the finding itself, so a model can
// never put words in a finding's mouth. Everything a draft gets wrong is
// dropped item by item and counted; one bad item never costs the rest.
//
// WHY A SEPARATE FOLD. `buildMemoryWrites` (extraction.ts) matches by claim
// then by subject alone, treats any two different summaries as a conflict and
// moves a conflicted entry out of retrieval. None of that fits model-written
// lessons, so the merge rules live in `buildLearningWrites` and the old
// function is left exactly as it was. This one never emits `conflict`.
import { contentDiffers } from './extraction';
import { computeTags } from './relevance';
import type { MemoryLinkInput } from './ports';
import type {
  ExistingEntryForExtraction,
  MemoryConfidence,
  MemoryEntryStatus,
  MemoryEvidenceItem,
  MemoryLens,
  MemoryMaturity,
  MemoryRelation,
  MemorySubjectType,
  MemoryWrite,
} from './types';
import { MEMORY_LENSES, MEMORY_RELATIONS } from './types';

// ── Limits (contracts/rest.md section 6; research.md G, rule 11) ───────────

export const LEARNING_CAPS = {
  claims: 60,
  claimStatementChars: 600,
  timelineRows: 80,
  knownBeliefs: 12,
  knownElements: 40,
  narrative: 8,
  contributingFactors: 6,
  wentWell: 5,
  lessons: 8,
  elements: 12,
  relationships: 12,
  recommendations: 6,
  evidencePerItem: 6,
  titleChars: 120,
  statementChars: 600,
  reasoningChars: 400,
} as const;

// ── What the host shows the model ──────────────────────────────────────────

/** One admitted finding, as the host shows it and later quotes it. */
export interface LearningClaim {
  seq: number;
  /** The claim's class: observation, correlation, causal or directive. */
  kind: string;
  statement: string;
  /** When the finding was stated. */
  at: string;
  /** Where the claim came from, derived from its provenance (`deriveSubject`). */
  subject: { subjectType: MemorySubjectType; subjectKey: string };
  /** The resource the cited finding names, when it names one. */
  resource?: string;
  /** That resource's entity kind, when the finding carried a typed one. */
  resourceKind?: string;
}

/** One compact row of the incident's timeline. */
export interface LearningTimelineRow {
  seq: number;
  type: string;
  at: string;
  text: string;
}

/** A belief the organization already holds, offered so a lesson can relate to it. */
export interface KnownBelief {
  /** `B1`, `B2`, ... The model never sees an entry id. */
  ref: string;
  entryId: string;
  title: string;
  statement: string;
  lens: MemoryLens | null;
  subject: { type: string; key: string };
  maturity: MemoryMaturity;
}

/** A resource the architecture map already holds. */
export interface KnownElement {
  key: string;
  type: string;
  title: string;
}

export interface LearningValidationContext {
  claims: readonly LearningClaim[];
  timeline: readonly LearningTimelineRow[];
  knownBeliefs: readonly KnownBelief[];
  knownElements: readonly KnownElement[];
  /** Display names of everyone who took part. A lesson names systems and
   * conditions, never a person (FR-009). */
  participantNames: readonly string[];
}

// ── What validation returns ────────────────────────────────────────────────

export interface EvidenceQuote {
  seq: number;
  /** Copied from the finding by the host. */
  quote: string;
}

export interface ValidatedProse {
  text: string;
  evidence: EvidenceQuote[];
}

export interface ValidatedLesson {
  lens: MemoryLens;
  subject: { type: MemorySubjectType; key: string; label: string };
  title: string;
  statement: string;
  reasoning: string;
  /** Admitted findings only, at least one. The first is the primary claim. */
  evidence: EvidenceQuote[];
  relatesTo?: { entryId: string; title: string; relation: MemoryRelation; reason: string };
}

/** The architecture map's four element types, named here because this
 * library cannot import `@landfall/architecture-map` (that one imports this). */
export type LearnedElementType = 'service' | 'component' | 'data_store' | 'external_dependency';

export interface ValidatedElement {
  key: string;
  type: LearnedElementType;
  externalKind?: 'managed' | 'saas';
  title: string;
  reasoning: string;
  evidence: EvidenceQuote[];
}

export interface ValidatedRelationship {
  /** Element keys, each one drafted in this pass or already on the map. */
  from: string;
  to: string;
  reasoning: string;
  evidence: EvidenceQuote[];
}

export type ImprovementKind = 'investigate' | 'mitigate' | 'repair' | 'detect' | 'prevent';
export type ImprovementPriority = 'p1' | 'p2' | 'p3';
const IMPROVEMENT_KINDS: readonly ImprovementKind[] = ['investigate', 'mitigate', 'repair', 'detect', 'prevent'];
const IMPROVEMENT_PRIORITIES: readonly ImprovementPriority[] = ['p1', 'p2', 'p3'];

export interface ValidatedRecommendation {
  kind: ImprovementKind;
  title: string;
  endState: string;
  priority: ImprovementPriority;
  /** Index into the VALIDATED lessons, remapped after drops. */
  lessonIndex?: number;
}

export interface ValidatedLearningDraft {
  narrative: ValidatedProse[];
  contributingFactors: ValidatedProse[];
  wentWell: ValidatedProse[];
  lessons: ValidatedLesson[];
  elements: ValidatedElement[];
  relationships: ValidatedRelationship[];
  recommendations: ValidatedRecommendation[];
  /** Drafted items the host refused: no valid evidence, a person named, or malformed. */
  dropped: number;
}

// ── Small helpers ──────────────────────────────────────────────────────────

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function fold(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

function seqsOf(v: unknown): number[] {
  const out: number[] = [];
  for (const raw of list(v)) {
    const n = typeof raw === 'number' ? raw : Number.NaN;
    if (Number.isInteger(n) && n >= 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whether `text` names one of the people who took part. A full display name
 * matches in any case. A first name matches only as written, capitalized and
 * as a whole word, so "lee" inside "sleep" or a lower-case common word is not
 * read as a person. Erring toward a match is deliberate: the cost of a false
 * match is one dropped item, counted in the review; the cost of a miss is a
 * person's name in the organization's long-term memory.
 */
export function namesAParticipant(text: string, participantNames: readonly string[]): boolean {
  if (!text) return false;
  for (const raw of participantNames) {
    const name = raw.trim();
    if (name.length < 3) continue;
    const boundary = (inner: string, flags: string): RegExp => new RegExp(`(^|[^\\p{L}\\p{N}_])${inner}($|[^\\p{L}\\p{N}_])`, flags);
    if (boundary(escapeRegExp(name), 'iu').test(text)) return true;
    const tokens = name.split(/\s+/);
    const first = tokens[0];
    if (tokens.length > 1 && first.length >= 3 && /^\p{Lu}/u.test(first) && boundary(escapeRegExp(first), 'u').test(text)) return true;
  }
  return false;
}

const MEMORY_SUBJECT_TYPES: readonly MemorySubjectType[] = ['service', 'dependency', 'alert_pattern', 'vendor', 'runbook', 'other'];

/**
 * An entity kind (or a model's own word for one) onto the architecture map's
 * four element types. The map's vocabulary is closed, the entity vocabulary
 * is open, so anything not named here is a component.
 */
export function elementTypeOfKind(kind: string | undefined | null): LearnedElementType {
  switch (fold(kind ?? '').replace(/[\s-]+/g, '_')) {
    case 'service':
      return 'service';
    case 'database':
    case 'cache':
    case 'queue':
    case 'table':
    case 'bucket':
    case 'data_store':
      return 'data_store';
    case 'vendor':
    case 'external_dependency':
      return 'external_dependency';
    default:
      return 'component';
  }
}

/** The memory subject type a known element reads as. */
function subjectTypeOfElement(type: string): MemorySubjectType {
  switch (elementTypeOfKind(type)) {
    case 'service':
    case 'component':
      return 'service';
    case 'data_store':
      return 'dependency';
    case 'external_dependency':
      return 'vendor';
  }
}

// ── validateLearningDraft ──────────────────────────────────────────────────

/**
 * Check a draft against what the host showed the model.
 *
 * - A seq the model was not shown is dropped from every evidence list.
 * - A lesson, an element and a relationship must keep at least one ADMITTED
 *   finding, or the item is dropped and counted.
 * - Every quote is the finding's own statement (or the timeline row's own
 *   text for narrative prose), copied here.
 * - A lesson's subject must be one its cited findings derive, or a resource
 *   the map already holds; anything else is replaced by the primary finding's.
 * - A `relatesTo.ref` the host did not offer is stripped.
 * - Text that names a participant is dropped.
 *
 * Tolerant of shape: `draft` is `unknown`, and a malformed item costs only
 * itself.
 */
export function validateLearningDraft(draft: unknown, ctx: LearningValidationContext): ValidatedLearningDraft {
  const d = obj(draft);
  const claimBySeq = new Map<number, LearningClaim>(ctx.claims.map((c) => [c.seq, c]));
  const rowBySeq = new Map<number, LearningTimelineRow>(ctx.timeline.map((r) => [r.seq, r]));
  const beliefByRef = new Map<string, KnownBelief>(ctx.knownBeliefs.map((b) => [b.ref, b]));
  const named = (text: string): boolean => namesAParticipant(text, ctx.participantNames);
  let dropped = 0;

  const claimEvidence = (v: unknown): EvidenceQuote[] =>
    seqsOf(v)
      .filter((seq) => claimBySeq.has(seq))
      .slice(0, LEARNING_CAPS.evidencePerItem)
      .map((seq) => ({ seq, quote: claimBySeq.get(seq)!.statement }));

  // Narrative prose may rest on a timeline row as well as on a finding (a
  // status change is not a finding). Both were shown; both are quoted by the
  // host. Prose with nothing valid to rest on is kept without evidence: it is
  // the review's own account, never a belief, and it is shown as unsupported.
  const shownEvidence = (v: unknown): EvidenceQuote[] =>
    seqsOf(v)
      .filter((seq) => claimBySeq.has(seq) || rowBySeq.has(seq))
      .slice(0, LEARNING_CAPS.evidencePerItem)
      .map((seq) => ({ seq, quote: claimBySeq.get(seq)?.statement ?? rowBySeq.get(seq)!.text }));

  const prose = (v: unknown, cap: number): ValidatedProse[] => {
    const out: ValidatedProse[] = [];
    for (const raw of list(v)) {
      if (out.length >= cap) break;
      const item = obj(raw);
      const text = str(item['text']);
      if (!text || named(text)) {
        dropped += 1;
        continue;
      }
      out.push({ text: clip(text, LEARNING_CAPS.statementChars), evidence: shownEvidence(item['evidenceSeqs']) });
    }
    return out;
  };

  const narrative = prose(d['narrative'], LEARNING_CAPS.narrative);
  const contributingFactors = prose(d['contributingFactors'], LEARNING_CAPS.contributingFactors);
  const wentWell = prose(d['wentWell'], LEARNING_CAPS.wentWell);

  // ── lessons ──
  const lessons: ValidatedLesson[] = [];
  /** Draft index to validated index, for `recommendations[].lessonIndex`. */
  const lessonIndexMap = new Map<number, number>();
  const seenLessons = new Set<string>();
  list(d['lessons']).forEach((raw, draftIndex) => {
    if (lessons.length >= LEARNING_CAPS.lessons) return;
    const item = obj(raw);
    const lens = str(item['lens']) as MemoryLens;
    const title = str(item['title']);
    const statement = str(item['statement']);
    const reasoning = str(item['reasoning']);
    const evidence = claimEvidence(item['evidenceSeqs']);
    if (!MEMORY_LENSES.includes(lens) || !title || !statement || evidence.length === 0 || named(title) || named(statement) || named(reasoning)) {
      dropped += 1;
      return;
    }

    const primary = claimBySeq.get(evidence[0].seq)!;
    const subject = resolveSubject(obj(item['subject']), evidence.map((e) => claimBySeq.get(e.seq)!), primary, ctx.knownElements);

    // The same finding concluded twice through the same lens about the same
    // subject is one lesson; the second is a repeat, not a refusal.
    const key = `${evidence[0].seq}|${lens}|${subject.type}|${fold(subject.key)}`;
    if (seenLessons.has(key)) return;
    seenLessons.add(key);

    const lesson: ValidatedLesson = {
      lens,
      subject,
      title: clip(title, LEARNING_CAPS.titleChars),
      statement: clip(statement, LEARNING_CAPS.statementChars),
      reasoning: clip(reasoning, LEARNING_CAPS.reasoningChars),
      evidence,
    };
    const rel = obj(item['relatesTo']);
    const belief = beliefByRef.get(str(rel['ref']));
    const relation = str(rel['relation']) as MemoryRelation;
    if (belief && MEMORY_RELATIONS.includes(relation)) {
      const reason = str(rel['reason']);
      lesson.relatesTo = {
        entryId: belief.entryId,
        title: belief.title,
        relation,
        reason: named(reason) ? '' : clip(reason, LEARNING_CAPS.reasoningChars),
      };
    }
    lessonIndexMap.set(draftIndex, lessons.length);
    lessons.push(lesson);
  });

  // ── architecture ──
  const arch = obj(d['architecture']);
  const elements: ValidatedElement[] = [];
  for (const raw of list(arch['elements'])) {
    if (elements.length >= LEARNING_CAPS.elements) break;
    const item = obj(raw);
    const key = str(item['key']);
    const title = str(item['title']) || key;
    const reasoning = str(item['reasoning']);
    const evidence = claimEvidence(item['evidenceSeqs']);
    if (!key || evidence.length === 0 || named(title) || named(reasoning)) {
      dropped += 1;
      continue;
    }
    if (elements.some((e) => fold(e.key) === fold(key))) continue;
    const type = elementTypeOfKind(str(item['type']));
    const externalKind = str(item['externalKind']);
    elements.push({
      key,
      type,
      ...(type === 'external_dependency' && (externalKind === 'managed' || externalKind === 'saas') ? { externalKind } : {}),
      title: clip(title, LEARNING_CAPS.titleChars),
      reasoning: clip(reasoning, LEARNING_CAPS.reasoningChars),
      evidence,
    });
  }

  /** A relationship endpoint is an element of this pass or one the map holds. */
  const endpoint = (v: unknown): string | null => {
    const wanted = fold(str(v));
    if (!wanted) return null;
    const drafted = elements.find((e) => fold(e.key) === wanted || fold(e.title) === wanted);
    if (drafted) return drafted.key;
    const known = ctx.knownElements.find((e) => fold(e.key) === wanted || fold(e.title) === wanted);
    return known ? known.key : null;
  };

  const relationships: ValidatedRelationship[] = [];
  for (const raw of list(arch['relationships'])) {
    if (relationships.length >= LEARNING_CAPS.relationships) break;
    const item = obj(raw);
    const from = endpoint(item['from']);
    const to = endpoint(item['to']);
    const reasoning = str(item['reasoning']);
    const evidence = claimEvidence(item['evidenceSeqs']);
    if (!from || !to || fold(from) === fold(to) || evidence.length === 0 || named(reasoning)) {
      dropped += 1;
      continue;
    }
    if (relationships.some((r) => fold(r.from) === fold(from) && fold(r.to) === fold(to))) continue;
    relationships.push({ from, to, reasoning: clip(reasoning, LEARNING_CAPS.reasoningChars), evidence });
  }

  // ── recommendations ──
  const recommendations: ValidatedRecommendation[] = [];
  for (const raw of list(d['recommendations'])) {
    if (recommendations.length >= LEARNING_CAPS.recommendations) break;
    const item = obj(raw);
    const kind = str(item['kind']) as ImprovementKind;
    const priority = str(item['priority']) as ImprovementPriority;
    const title = str(item['title']);
    const endState = str(item['endState']);
    if (!IMPROVEMENT_KINDS.includes(kind) || !IMPROVEMENT_PRIORITIES.includes(priority) || !title || named(title) || named(endState)) {
      dropped += 1;
      continue;
    }
    if (recommendations.some((r) => fold(r.title) === fold(title))) continue;
    const lessonIndex = typeof item['lessonIndex'] === 'number' ? lessonIndexMap.get(item['lessonIndex'] as number) : undefined;
    recommendations.push({
      kind,
      title: clip(title, LEARNING_CAPS.titleChars),
      endState: clip(endState, LEARNING_CAPS.reasoningChars),
      priority,
      ...(lessonIndex !== undefined ? { lessonIndex } : {}),
    });
  }

  return { narrative, contributingFactors, wentWell, lessons, elements, relationships, recommendations, dropped };
}

/**
 * The subject a lesson is filed under. The model proposes one; it is accepted
 * only when a cited finding derives it or the map already holds it. A subject
 * from nowhere would let a draft file a lesson under any service it liked.
 */
function resolveSubject(
  proposed: Record<string, unknown>,
  cited: readonly LearningClaim[],
  primary: LearningClaim,
  knownElements: readonly KnownElement[],
): ValidatedLesson['subject'] {
  const wanted = fold(str(proposed['key']));
  const labelOf = (key: string): string => knownElements.find((e) => fold(e.key) === fold(key))?.title ?? key;

  if (wanted) {
    const fromClaim = cited.find((c) => fold(c.subject.subjectKey) === wanted);
    if (fromClaim) return { type: fromClaim.subject.subjectType, key: fromClaim.subject.subjectKey, label: labelOf(fromClaim.subject.subjectKey) };

    const element = knownElements.find((e) => fold(e.key) === wanted || fold(e.title) === wanted);
    if (element) {
      const proposedType = str(proposed['type']) as MemorySubjectType;
      return {
        type: MEMORY_SUBJECT_TYPES.includes(proposedType) ? proposedType : subjectTypeOfElement(element.type),
        key: element.key,
        label: element.title,
      };
    }
  }
  return { type: primary.subject.subjectType, key: primary.subject.subjectKey, label: labelOf(primary.subject.subjectKey) };
}

// ── buildDeterministicDraft ────────────────────────────────────────────────

export interface DeterministicRemediation {
  seq: number;
  description: string;
  /** A person recorded it as applied outside Landfall. */
  applied: boolean;
  /** It was suggested as a temporary mitigation, not a repair. */
  temporary?: boolean;
}

export interface DeterministicInput {
  claims: readonly LearningClaim[];
  /** The entity the alert that opened the incident named, when it named one. */
  trigger?: { id: string; kind?: string; label?: string } | null;
  remediations: readonly DeterministicRemediation[];
}

/** The model-output shape (contracts/rest.md section 6), as the fallback fills it. */
export interface DraftLike {
  narrative: Array<{ text: string; evidenceSeqs: number[] }>;
  contributingFactors: Array<{ text: string; evidenceSeqs: number[] }>;
  wentWell: Array<{ text: string; evidenceSeqs: number[] }>;
  lessons: Array<{
    lens: MemoryLens;
    subject: { type: string; key: string };
    title: string;
    statement: string;
    reasoning: string;
    evidenceSeqs: number[];
  }>;
  architecture: {
    elements: Array<{ key: string; type: string; title: string; reasoning: string; evidenceSeqs: number[] }>;
    relationships: Array<{ from: string; to: string; reasoning: string; evidenceSeqs: number[] }>;
  };
  recommendations: Array<{ kind: ImprovementKind; title: string; endState: string; priority: ImprovementPriority; evidenceSeqs: number[] }>;
}

export const FALLBACK_LESSON_REASONING = 'No model drew a conclusion here. This is the finding as it was admitted to the room.';
export const FALLBACK_ELEMENT_REASONING = 'An admitted finding names this resource. No model drew a conclusion.';
export const FALLBACK_RECOMMENDATION_END_STATE = 'The suggested change is applied, or the reason for not applying it is recorded.';

/** The lens a finding is read through when nothing concludes anything: a
 * directive is about how the team responds, a correlation is about how parts
 * connect, and everything else is about how the system behaves under stress. */
function fallbackLens(kind: string): MemoryLens {
  if (kind === 'directive') return 'response';
  if (kind === 'correlation') return 'architecture';
  return 'stability';
}

/**
 * What the pass learns with no model (FR-006): one lesson per admitted
 * finding, word for word; the resources those findings and the alert name;
 * and one recommendation per suggestion nobody recorded as applied. No
 * narrative, no relationships: stating either would be drawing a conclusion.
 */
export function buildDeterministicDraft(input: DeterministicInput): DraftLike {
  const claims = [...input.claims].sort((a, b) => a.seq - b.seq);

  const lessons = claims.slice(0, LEARNING_CAPS.lessons).map((c) => ({
    lens: fallbackLens(c.kind),
    subject: { type: c.subject.subjectType, key: c.subject.subjectKey },
    title: clip(c.statement, LEARNING_CAPS.titleChars),
    statement: clip(c.statement, LEARNING_CAPS.statementChars),
    reasoning: FALLBACK_LESSON_REASONING,
    evidenceSeqs: [c.seq],
  }));

  const elements: DraftLike['architecture']['elements'] = [];
  const addElement = (key: string, type: string, title: string, evidenceSeqs: number[]): void => {
    if (!key || evidenceSeqs.length === 0 || elements.length >= LEARNING_CAPS.elements) return;
    const existing = elements.find((e) => fold(e.key) === fold(key));
    if (existing) {
      for (const seq of evidenceSeqs) if (!existing.evidenceSeqs.includes(seq)) existing.evidenceSeqs.push(seq);
      return;
    }
    elements.push({ key, type, title, reasoning: FALLBACK_ELEMENT_REASONING, evidenceSeqs: [...evidenceSeqs] });
  };

  for (const c of claims) {
    // A finding with a typed resource says what kind of thing it is. A bare
    // resource string says only that something exists, so it is a component.
    if (c.resource) addElement(c.resource, c.resourceKind ?? 'component', c.resource, [c.seq]);
  }

  const trigger = input.trigger;
  if (trigger?.id) {
    // The alert is not a finding, so its entity is recorded only when an
    // admitted finding traces back to the alert or names the entity itself.
    const id = fold(trigger.id);
    const supporting = claims
      .filter((c) => (c.subject.subjectType === 'alert_pattern' && fold(c.subject.subjectKey).endsWith(id)) || fold(c.statement).includes(id))
      .map((c) => c.seq);
    addElement(trigger.id, trigger.kind ?? 'component', trigger.label?.trim() || trigger.id, supporting);
  }

  const recommendations = input.remediations
    .filter((r) => !r.applied && r.description.trim().length > 0)
    .slice(0, LEARNING_CAPS.recommendations)
    .map((r) => ({
      kind: (r.temporary ? 'mitigate' : 'repair') as ImprovementKind,
      title: clip(r.description.trim(), LEARNING_CAPS.titleChars),
      endState: FALLBACK_RECOMMENDATION_END_STATE,
      priority: 'p2' as ImprovementPriority,
      evidenceSeqs: [] as number[],
    }));

  return {
    narrative: [],
    contributingFactors: [],
    wentWell: [],
    lessons,
    architecture: { elements, relationships: [] },
    recommendations,
  };
}

// ── deriveMaturity ─────────────────────────────────────────────────────────

export interface MaturityInput {
  status: MemoryEntryStatus;
  expiresAt?: string | null;
  /** Distinct incidents the belief rests on. */
  supportingIncidents: number;
  /** Later incidents it was offered to and helped. */
  helpfulUses: number;
  /** An active belief contradicts or replaces it. */
  contested: boolean;
  /** A person wrote it. */
  handAdded: boolean;
  now?: number;
}

/**
 * The published maturity rule (contracts/rest.md section 7). Derived at read
 * time and never stored, so it cannot go stale when evidence is withdrawn or
 * a belief is used.
 *
 * Independence is counted by incident: the same incident read twice is one
 * (research.md G, rule 4). A contested belief cannot be established however
 * much supports it, because the disagreement is itself unresolved evidence.
 */
export function deriveMaturity(input: MaturityInput): MemoryMaturity {
  const now = input.now ?? Date.now();
  const expired = !!input.expiresAt && Date.parse(input.expiresAt) <= now;
  if (input.status === 'downgraded' || input.status === 'deleted' || expired) return 'retired';
  const n = input.supportingIncidents;
  if (!input.contested && (n >= 3 || (n >= 2 && input.helpfulUses >= 1))) return 'established';
  if (n >= 2 || input.helpfulUses >= 1 || input.handAdded) return 'growing';
  return 'seedling';
}

// ── buildLearningWrites ────────────────────────────────────────────────────

export type LessonOutcome = 'new' | 'corroborated' | 'refined' | 'contested' | 'superseded';

/** An existing belief as the merge rules read it. The caller supplies
 * `maturity` when it knows the entry's uses; without it the rule is applied
 * with no uses, which can only make an entry look younger, never older. */
export type BeliefForLearning = ExistingEntryForExtraction & { maturity?: MemoryMaturity };

export interface LearningWriteContext {
  incidentId: string;
  /** A fresh entry id. Injected so this function stays pure and a link can
   * name an entry in the same batch that creates it. */
  newId: () => string;
  /** When a finding was stated, for the evidence it becomes. */
  evidenceAt: (seq: number) => string;
  /**
   * The confidence a brand-new lesson starts with. A model's conclusion from
   * one incident is `unconfirmed` until a second incident supports it; a
   * finding stored word for word is `established`, as admission already made it.
   */
  newConfidence: MemoryConfidence;
}

export interface LessonPlan {
  /** The entry the lesson lives in after its writes, or null when nothing holds it. */
  entryId: string | null;
  /** Null when the lesson is not written and not shown: see `skipped`. */
  outcome: LessonOutcome | null;
  writes: MemoryWrite[];
  links: MemoryLinkInput[];
  /** `retired`: a retired belief already rests on this exact finding, and a
   * retired belief is not learned again from the same evidence. */
  skipped?: 'retired';
}

export interface LearningWritePlan {
  lessons: LessonPlan[];
  /** Every write, in the order it must be applied. */
  writes: MemoryWrite[];
  links: MemoryLinkInput[];
}

interface WorkingBelief {
  id: string;
  subjectType: MemorySubjectType;
  subjectKey: string;
  status: MemoryEntryStatus;
  confidence: MemoryConfidence;
  title: string;
  summary: string;
  lens: MemoryLens | null;
  humanTouched: boolean;
  supersededBy: string | null;
  incidents: Set<string>;
  /** `incidentId#seq` of every finding the belief rests on or rested on. */
  refs: Set<string>;
  maturity?: MemoryMaturity;
}

const refKey = (incidentId: string, seq: number): string => `${incidentId}#${seq}`;

function toWorking(e: BeliefForLearning): WorkingBelief {
  const refs = new Set<string>();
  for (const r of e.sourceClaimRefs ?? []) refs.add(refKey(r.incidentId, r.seq));
  for (const ev of e.evidence ?? []) refs.add(refKey(ev.incidentId, ev.seq));
  return {
    id: e.id,
    subjectType: e.subjectType,
    subjectKey: e.subjectKey,
    status: e.status,
    confidence: e.confidence,
    title: e.title,
    summary: e.summary,
    lens: e.lens ?? null,
    humanTouched: e.humanTouched === true,
    supersededBy: e.supersededBy ?? null,
    incidents: new Set(e.sourceIncidentIds ?? []),
    refs,
    ...(e.maturity ? { maturity: e.maturity } : {}),
  };
}

function sameSubject(b: WorkingBelief, lesson: ValidatedLesson): boolean {
  return b.subjectType === lesson.subject.type && fold(b.subjectKey) === fold(lesson.subject.key);
}

function isSeedling(b: WorkingBelief): boolean {
  if (b.maturity) return b.maturity === 'seedling';
  return (
    deriveMaturity({ status: b.status, supportingIncidents: b.incidents.size, helpfulUses: 0, contested: false, handAdded: b.humanTouched }) === 'seedling'
  );
}

/**
 * How one incident's lessons meet the beliefs the organization already holds.
 * Never emits `conflict`: a contradiction creates a linked lesson, and the
 * older belief stays active and reads as contested unless it was a seedling
 * no person had touched, in which case it is superseded (FR-012).
 *
 * `existing` holds the active entries, plus (any status) the entries that
 * already rest on this incident and the targets the lessons relate to, so a
 * second run for the same close changes nothing and a retired belief is not
 * learned again.
 *
 * The rules, first match wins:
 *
 *   1. relates to a belief, `confirms`, same subject: corroborate it.
 *   2. relates to a belief, `refines`: revise it (previous text kept by the
 *      store), unless a person wrote or corrected it, which is never rewritten.
 *   3. relates to a belief, `contradicts` or `replaces`: a new lesson plus a
 *      link; the belief is superseded only when it is an untouched seedling.
 *   4. the same finding, lens and subject seen again: nothing, or a revise
 *      when the wording changed.
 *   5. the same subject and lens saying the same thing: corroborate.
 *   6. otherwise: a new lesson.
 *
 * Every write names the lesson's primary finding as `sourceClaimRef`, which is
 * what the admission guard checks and what evidence withdrawal looks up.
 */
export function buildLearningWrites(
  lessons: readonly ValidatedLesson[],
  existing: readonly BeliefForLearning[],
  ctx: LearningWriteContext,
): LearningWritePlan {
  const beliefs = new Map<string, WorkingBelief>(existing.map((e) => [e.id, toWorking(e)]));
  const plan: LearningWritePlan = { lessons: [], writes: [], links: [] };

  for (const lesson of lessons) {
    const primarySeq = lesson.evidence[0].seq;
    const sourceClaimRef = { incidentId: ctx.incidentId, seq: primarySeq };
    const evidence: MemoryEvidenceItem[] = lesson.evidence.map((e) => ({
      incidentId: ctx.incidentId,
      seq: e.seq,
      quote: e.quote,
      at: ctx.evidenceAt(e.seq),
    }));
    const learned = { lens: lesson.lens, reasoning: lesson.reasoning, evidence };
    const primaryKey = refKey(ctx.incidentId, primarySeq);
    const out: LessonPlan = { entryId: null, outcome: null, writes: [], links: [] };

    const all = [...beliefs.values()];
    const sameClaim = (b: WorkingBelief): boolean => b.refs.has(primaryKey) && b.lens === lesson.lens && sameSubject(b, lesson);
    const active = all.filter((b) => b.status === 'active');
    const alreadyHeld = (b: WorkingBelief): boolean => b.incidents.has(ctx.incidentId) && evidence.every((e) => b.refs.has(refKey(e.incidentId, e.seq)));
    const unchangedText = (b: WorkingBelief): boolean => fold(b.title) === fold(lesson.title) && fold(b.summary) === fold(lesson.statement);

    const absorb = (b: WorkingBelief): void => {
      b.incidents.add(ctx.incidentId);
      for (const e of evidence) b.refs.add(refKey(e.incidentId, e.seq));
    };

    const corroborate = (b: WorkingBelief): void => {
      out.entryId = b.id;
      out.outcome = 'corroborated';
      if (alreadyHeld(b)) return;
      out.writes.push({ kind: 'corroborate', entryId: b.id, evidence, sourceIncidentId: ctx.incidentId, sourceClaimRef });
      absorb(b);
    };

    const revise = (b: WorkingBelief): void => {
      out.entryId = b.id;
      out.outcome = 'refined';
      if (unchangedText(b) && alreadyHeld(b)) return;
      out.writes.push({
        kind: 'revise',
        entryId: b.id,
        // The belief keeps its own subject: a refinement sharpens what is
        // said, it does not move the belief somewhere else.
        subjectType: b.subjectType,
        subjectKey: b.subjectKey,
        title: lesson.title,
        summary: lesson.statement,
        confidence: b.confidence,
        sourceIncidentId: ctx.incidentId,
        sourceClaimRef,
        learned,
      });
      b.title = lesson.title;
      b.summary = lesson.statement;
      absorb(b);
    };

    const create = (): WorkingBelief => {
      const id = ctx.newId();
      out.writes.push({
        kind: 'create',
        entryId: id,
        subjectType: lesson.subject.type,
        subjectKey: lesson.subject.key,
        tags: computeTags([lesson.title, lesson.statement, lesson.subject.key].join(' ')),
        title: lesson.title,
        summary: lesson.statement,
        confidence: ctx.newConfidence,
        sourceIncidentId: ctx.incidentId,
        sourceClaimRef,
        learned,
      });
      const created: WorkingBelief = {
        id,
        subjectType: lesson.subject.type,
        subjectKey: lesson.subject.key,
        status: 'active',
        confidence: ctx.newConfidence,
        title: lesson.title,
        summary: lesson.statement,
        lens: lesson.lens,
        humanTouched: false,
        supersededBy: null,
        incidents: new Set([ctx.incidentId]),
        refs: new Set(evidence.map((e) => refKey(e.incidentId, e.seq))),
      };
      beliefs.set(id, created);
      out.entryId = id;
      out.outcome = 'new';
      return created;
    };

    /** The lesson's own entry from an earlier run of this same close, if any. */
    const ownEntry = (exclude?: string): WorkingBelief | undefined => active.find((b) => b.id !== exclude && sameClaim(b));

    const finish = (): void => {
      plan.lessons.push(out);
      plan.writes.push(...out.writes);
      plan.links.push(...out.links);
    };

    const rel = lesson.relatesTo;
    const target = rel ? beliefs.get(rel.entryId) : undefined;

    // 1. confirms
    if (rel?.relation === 'confirms' && target?.status === 'active' && sameSubject(target, lesson)) {
      corroborate(target);
      finish();
      continue;
    }

    // 2. refines
    if (rel?.relation === 'refines' && target?.status === 'active' && !target.humanTouched) {
      revise(target);
      finish();
      continue;
    }

    // 3. contradicts / replaces
    if (rel && (rel.relation === 'contradicts' || rel.relation === 'replaces') && target && target.status !== 'deleted') {
      const own = ownEntry(target.id);
      const entry = own ?? create();
      out.entryId = entry.id;
      out.links.push({
        fromEntryId: entry.id,
        toEntryId: target.id,
        relation: rel.relation,
        reason: rel.reason,
        incidentId: ctx.incidentId,
        sourceClaimRef,
      });
      if (target.status === 'active' && !target.humanTouched && isSeedling(target)) {
        out.writes.push({
          kind: 'supersede',
          entryId: target.id,
          supersededBy: entry.id,
          reason: rel.reason,
          sourceIncidentId: ctx.incidentId,
          sourceClaimRef,
        });
        target.status = 'downgraded';
        target.supersededBy = entry.id;
        out.outcome = 'superseded';
      } else if (target.status === 'downgraded' && target.supersededBy === entry.id) {
        // A second run for the same close: the first one already retired it.
        out.outcome = 'superseded';
      } else {
        out.outcome = 'contested';
      }
      finish();
      continue;
    }

    // A relation to a belief on another subject (confirms), or to one a person
    // wrote (refines), is recorded as a link from a lesson of its own.
    const linkToTarget = (entry: WorkingBelief): void => {
      if (!rel || !target || target.status !== 'active' || target.id === entry.id) return;
      out.links.push({ fromEntryId: entry.id, toEntryId: target.id, relation: rel.relation, reason: rel.reason, incidentId: ctx.incidentId, sourceClaimRef });
    };

    // 4. the same finding, lens and subject seen again
    const again = ownEntry();
    if (again) {
      out.entryId = again.id;
      out.outcome = [...again.incidents].every((id) => id === ctx.incidentId) ? 'new' : 'corroborated';
      // A person's wording stands; so does an entry that already says this.
      if (!again.humanTouched && !(unchangedText(again) && alreadyHeld(again))) {
        const kept = out.outcome;
        revise(again);
        // A first-run lesson reworded on a second close is still that
        // incident's own lesson, not a refinement of someone else's.
        out.outcome = kept === 'new' ? 'new' : 'refined';
      }
      linkToTarget(again);
      finish();
      continue;
    }

    // A retired belief that rested on this very finding is not learned again
    // from it (research.md G, rule 8). A person retired it, or its support
    // was withdrawn; either way the same evidence does not bring it back.
    if (all.some((b) => b.status !== 'active' && sameClaim(b))) {
      out.skipped = 'retired';
      finish();
      continue;
    }

    // 5. the same subject and lens saying the same thing
    const saysTheSame = active.find((b) => b.lens === lesson.lens && sameSubject(b, lesson) && !contentDiffers(b.summary, lesson.statement));
    if (saysTheSame) {
      corroborate(saysTheSame);
      linkToTarget(saysTheSame);
      finish();
      continue;
    }

    // 6. a new lesson
    linkToTarget(create());
    finish();
  }

  return plan;
}

// ── computeLearningTimings ─────────────────────────────────────────────────

export interface TimingEvent {
  seq?: number;
  type?: string;
  occurredAt?: string;
  actorType?: string;
  payload?: Record<string, unknown> | null;
}

export interface LearningTimings {
  acknowledgeMs: number | null;
  diagnoseMs: number | null;
  mitigateMs: number | null;
  resolveMs: number | null;
}

const RESOLVED_LIKE = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done']);

/**
 * How long each stage took, from the incident's own timeline up to the close
 * this pass belongs to. Each is measured from the first event:
 *
 *   acknowledge  the first sign a person engaged: a status off `open`, a
 *                stage change, or any human-authored row after the opening one
 *   diagnose     the first admitted causal finding (any admitted finding when
 *                none is causal)
 *   mitigate     the first suggestion recorded as applied, or a status of
 *                `mitigated`
 *   resolve      the close itself
 *
 * Time to detect is deliberately absent: no trigger carries the alert's own
 * start time, so it cannot be measured (spec.md Assumptions). A stage that
 * left no trace is `null`, never zero and never guessed.
 */
export function computeLearningTimings(
  events: readonly TimingEvent[],
  opts: { closeSeq: number; admittedClaims: ReadonlyArray<{ seq: number; kind: string }> },
): LearningTimings {
  const rows = events
    .filter((e) => typeof e.seq === 'number' && e.seq <= opts.closeSeq && typeof e.occurredAt === 'string')
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const none: LearningTimings = { acknowledgeMs: null, diagnoseMs: null, mitigateMs: null, resolveMs: null };
  if (rows.length === 0) return none;

  const start = Date.parse(rows[0].occurredAt!);
  if (Number.isNaN(start)) return none;
  const since = (at: string | undefined): number | null => {
    const t = Date.parse(at ?? '');
    if (Number.isNaN(t)) return null;
    const d = t - start;
    return d >= 0 ? d : null;
  };
  const payloadOf = (e: TimingEvent): Record<string, unknown> => e.payload ?? {};
  const statusOf = (e: TimingEvent): string => String(payloadOf(e)['status'] ?? '').toLowerCase();

  const acknowledged = rows.find((e, i) => {
    if (i === 0) return false;
    if (e.type === 'status.changed') {
      const s = statusOf(e);
      return !!s && s !== 'open' && !RESOLVED_LIKE.has(s);
    }
    if (e.type === 'stage.changed') return String(payloadOf(e)['stage'] ?? '') !== 'triggered';
    // (A person closing the incident is handled above: a resolved-like
    // status is the resolution, not an acknowledgement.)
    return e.actorType === 'human' && e.type !== 'incident.opened';
  });

  const admittedAt = (claimSeq: number): string | undefined => {
    const admitted = rows.find((e) => e.type === 'claim.admitted' && Number(payloadOf(e)['claimSeq']) === claimSeq);
    // A gate that admits by projection alone writes no `claim.admitted`; the
    // finding was in the main context from the moment it was stated.
    return (admitted ?? rows.find((e) => e.seq === claimSeq))?.occurredAt;
  };
  const causal = opts.admittedClaims.filter((c) => c.kind === 'causal');
  const diagnosisTimes = (causal.length ? causal : opts.admittedClaims)
    .map((c) => since(admittedAt(c.seq)))
    .filter((ms): ms is number => ms !== null);

  const mitigated = rows.find((e) => e.type === 'remediation.applied-externally' || (e.type === 'status.changed' && statusOf(e) === 'mitigated'));
  const closed = rows.find((e) => e.seq === opts.closeSeq);

  return {
    acknowledgeMs: since(acknowledged?.occurredAt),
    diagnoseMs: diagnosisTimes.length ? Math.min(...diagnosisTimes) : null,
    mitigateMs: since(mitigated?.occurredAt),
    resolveMs: since(closed?.occurredAt),
  };
}
