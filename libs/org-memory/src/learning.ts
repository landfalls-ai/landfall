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
  /**
   * The statement text of every claim that is NOT in the room's main context
   * (staged and never admitted, withdrawn or quarantined), supplied by the
   * host. Nothing the model writes, and no row the host shows it, may repeat
   * one of these (see `withheldMatcher`). Optional: a caller with no such
   * claims leaves it out.
   */
  withheldStatements?: readonly string[];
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

/** Cut to `max` characters, three plain dots marking the cut. */
function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, Math.max(0, max - 3))}...` : s;
}

function fold(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** A subject or element key as it is compared: case, spacing and separators
 * folded, so `Checkout API`, `checkout_api` and `checkout-api` are one key. */
export function normalizeSubjectKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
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

/** Single-word display names that are ordinary words in an incident's
 * vocabulary. A team account called "ops" must not make every lesson that
 * mentions ops unlearnable. */
const ROLE_WORDS = new Set([
  'ops', 'admin', 'administrator', 'sre', 'oncall', 'dev', 'devops', 'developer', 'support', 'system', 'user', 'owner', 'member',
  'guest', 'team', 'bot', 'agent', 'service', 'security', 'platform', 'infra', 'engineering', 'engineer', 'operator', 'root', 'test',
]);

/**
 * Whether `text` names one of the people who took part (FR-009).
 *
 * A display name of two or more words matches as the full name, in any case.
 * A single-word display name matches as that exact word, unless it is an
 * ordinary role word (`ops`, `admin`) or equals one of `reserved`: the keys
 * and titles of the systems the incident is about. A participant who shares a
 * name with a service must not make that service unlearnable; the service is
 * what a lesson is supposed to name.
 *
 * First names alone are deliberately not matched: "Lee" inside a sentence is
 * as likely the lee side of a cluster as a person, and a filter that drops
 * honest lessons teaches people to distrust the count it reports.
 */
export function namesAParticipant(text: string, participantNames: readonly string[], reserved: readonly string[] = []): boolean {
  if (!text) return false;
  const reservedKeys = new Set(reserved.flatMap((r) => [fold(r), normalizeSubjectKey(r)]));
  const boundary = (inner: string): RegExp => new RegExp(`(^|[^\\p{L}\\p{N}_])${inner}($|[^\\p{L}\\p{N}_])`, 'iu');
  for (const raw of participantNames) {
    const name = raw.replace(/\s+/g, ' ').trim();
    if (name.length < 3) continue;
    if (!name.includes(' ')) {
      if (ROLE_WORDS.has(name.toLowerCase())) continue;
      if (reservedKeys.has(fold(name)) || reservedKeys.has(normalizeSubjectKey(name))) continue;
    }
    if (boundary(escapeRegExp(name)).test(text)) return true;
  }
  return false;
}

/** A withheld statement shorter than this (folded) is matched only when a
 * whole text equals it. A short phrase ("cache is down") appears inside honest
 * sentences all the time, and a substring rule on it would drop lessons that
 * never saw the staged claim. */
export const WITHHELD_MIN_SUBSTRING_CHARS = 24;

/**
 * Whether a text repeats something the room never admitted (FR-002 of the
 * learning cycle: the pass reads admitted findings only).
 *
 * `withheld` is the statement text of every claim outside the main context;
 * `admitted` is the statement text of every claim inside it. Comparison is
 * case-folded and whitespace-folded. A withheld statement of at least
 * `WITHHELD_MIN_SUBSTRING_CHARS` folded characters matches when the text
 * contains it; a shorter one matches only when the whole text equals it. A
 * withheld statement that an admitted statement contains is not withheld at
 * all: the same words stand in the main context, so repeating them leaks
 * nothing.
 *
 * Used twice with the same rule: the host drops timeline rows and
 * remediations before the model sees them, and `validateLearningDraft` drops
 * model-written items that still carry the words.
 */
export function withheldMatcher(withheld: readonly string[], admitted: readonly string[] = []): (text: string) => boolean {
  const admittedFolded = admitted.map(fold).filter(Boolean);
  const needles = [...new Set(withheld.map(fold).filter(Boolean))].filter((needle) => !admittedFolded.some((a) => a.includes(needle)));
  if (needles.length === 0) return () => false;
  return (text) => {
    const folded = fold(text);
    if (!folded) return false;
    return needles.some((needle) => (needle.length >= WITHHELD_MIN_SUBSTRING_CHARS ? folded.includes(needle) : folded === needle));
  };
}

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
 * - A lesson's subject must be one its cited findings derive, a resource this
 *   draft establishes, or one the map already holds; anything else is
 *   replaced by the primary finding's.
 * - A new resource is named by its own key, never by a title the model wrote.
 * - A `relatesTo.ref` the host did not offer is stripped.
 * - Text that names a participant is dropped.
 * - Text, or a quote, that repeats a claim the room never admitted
 *   (`ctx.withheldStatements`) is dropped. The host already keeps such words
 *   out of what the model is shown; this is the check that does not rely on it.
 *
 * Tolerant of shape: `draft` is `unknown`, and a malformed item costs only
 * itself.
 */
export function validateLearningDraft(draft: unknown, ctx: LearningValidationContext): ValidatedLearningDraft {
  const d = obj(draft);
  const claimBySeq = new Map<number, LearningClaim>(ctx.claims.map((c) => [c.seq, c]));
  const rowBySeq = new Map<number, LearningTimelineRow>(ctx.timeline.map((r) => [r.seq, r]));
  const beliefByRef = new Map<string, KnownBelief>(ctx.knownBeliefs.map((b) => [b.ref, b]));
  // What the incident is ABOUT is never mistaken for a person: the keys and
  // titles of known resources, the subjects and resources of the findings, and
  // the resources this very draft names.
  const reserved = [
    ...ctx.knownElements.flatMap((e) => [e.key, e.title]),
    ...ctx.claims.flatMap((c) => [c.subject.subjectKey, c.resource ?? '']),
    ...list(obj(d['architecture'])['elements']).map((e) => str(obj(e)['key'])),
  ].filter(Boolean);
  const named = (text: string): boolean => namesAParticipant(text, ctx.participantNames, reserved);
  // Words of a claim that is not in the main context. An admitted statement
  // that contains the same words keeps them usable (`withheldMatcher`).
  const repeatsWithheld = withheldMatcher(ctx.withheldStatements ?? [], ctx.claims.map((c) => c.statement));
  const leaks = (...texts: ReadonlyArray<string | undefined>): boolean => texts.some((t) => !!t && repeatsWithheld(t));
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
      const evidence = shownEvidence(item['evidenceSeqs']);
      if (!text || named(text) || leaks(text, ...evidence.map((e) => e.quote))) {
        dropped += 1;
        continue;
      }
      out.push({ text: clip(text, LEARNING_CAPS.statementChars), evidence });
    }
    return out;
  };

  const narrative = prose(d['narrative'], LEARNING_CAPS.narrative);
  const contributingFactors = prose(d['contributingFactors'], LEARNING_CAPS.contributingFactors);
  const wentWell = prose(d['wentWell'], LEARNING_CAPS.wentWell);

  // ── architecture elements ──
  // Validated BEFORE the lessons: a lesson may be filed under a resource this
  // same draft establishes (with its own admitted evidence), which is what
  // lets a later incident about that resource find the lesson again.
  const arch = obj(d['architecture']);
  const elements: ValidatedElement[] = [];
  for (const raw of list(arch['elements'])) {
    if (elements.length >= LEARNING_CAPS.elements) break;
    const item = obj(raw);
    const rawKey = clip(str(item['key']), LEARNING_CAPS.titleChars);
    const reasoning = str(item['reasoning']);
    const evidence = claimEvidence(item['evidenceSeqs']);
    // The key is text the model wrote too: a participant's name is not a resource.
    if (
      !rawKey ||
      evidence.length === 0 ||
      namesAParticipant(rawKey, ctx.participantNames, ctx.knownElements.flatMap((e) => [e.key, e.title])) ||
      named(reasoning) ||
      leaks(rawKey, reasoning, ...evidence.map((e) => e.quote))
    ) {
      dropped += 1;
      continue;
    }
    // A resource the map already holds keeps the map's key and name. A new one
    // is named by its own key: the model's display title ("Checkout API
    // Service") is an invention, the key is what the findings call it.
    const known = ctx.knownElements.find((e) => normalizeSubjectKey(e.key) === normalizeSubjectKey(rawKey) || normalizeSubjectKey(e.title) === normalizeSubjectKey(rawKey));
    const key = known?.key ?? rawKey;
    if (elements.some((e) => normalizeSubjectKey(e.key) === normalizeSubjectKey(key))) continue;
    const type = known ? elementTypeOfKind(known.type) : elementTypeOfKind(str(item['type']));
    const externalKind = str(item['externalKind']);
    elements.push({
      key,
      type,
      ...(type === 'external_dependency' && (externalKind === 'managed' || externalKind === 'saas') ? { externalKind } : {}),
      title: known?.title ?? key,
      reasoning: clip(reasoning, LEARNING_CAPS.reasoningChars),
      evidence,
    });
  }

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
    // The related belief counts only when it is real: a reason attached to a
    // ref the host never offered is stripped below, so it is never stored.
    const rel = obj(item['relatesTo']);
    const belief = beliefByRef.get(str(rel['ref']));
    const relation = str(rel['relation']) as MemoryRelation;
    const related = belief && MEMORY_RELATIONS.includes(relation) ? { belief, relation, reason: str(rel['reason']) } : null;
    if (
      !MEMORY_LENSES.includes(lens) ||
      !title ||
      !statement ||
      evidence.length === 0 ||
      named(title) ||
      named(statement) ||
      named(reasoning) ||
      leaks(title, statement, reasoning, related?.reason, ...evidence.map((e) => e.quote))
    ) {
      dropped += 1;
      return;
    }

    const primary = claimBySeq.get(evidence[0].seq)!;
    const subject = resolveSubject(obj(item['subject']), evidence.map((e) => claimBySeq.get(e.seq)!), primary, elements, ctx.knownElements);

    // The same finding concluded twice through the same lens about the same
    // subject is one lesson; the second is a repeat, not a refusal.
    const key = `${evidence[0].seq}|${lens}|${normalizeSubjectKey(subject.key)}`;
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
    if (related) {
      lesson.relatesTo = {
        entryId: related.belief.entryId,
        title: related.belief.title,
        relation: related.relation,
        reason: named(related.reason) ? '' : clip(related.reason, LEARNING_CAPS.reasoningChars),
      };
    }
    lessonIndexMap.set(draftIndex, lessons.length);
    lessons.push(lesson);
  });

  // ── architecture relationships ──
  /** A relationship endpoint is an element of this pass or one the map holds. */
  const endpoint = (v: unknown): string | null => {
    const wanted = normalizeSubjectKey(str(v));
    if (!wanted) return null;
    const drafted = elements.find((e) => normalizeSubjectKey(e.key) === wanted || normalizeSubjectKey(e.title) === wanted);
    if (drafted) return drafted.key;
    const known = ctx.knownElements.find((e) => normalizeSubjectKey(e.key) === wanted || normalizeSubjectKey(e.title) === wanted);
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
    if (!from || !to || normalizeSubjectKey(from) === normalizeSubjectKey(to) || evidence.length === 0 || named(reasoning) || leaks(reasoning, ...evidence.map((e) => e.quote))) {
      dropped += 1;
      continue;
    }
    if (relationships.some((r) => normalizeSubjectKey(r.from) === normalizeSubjectKey(from) && normalizeSubjectKey(r.to) === normalizeSubjectKey(to))) continue;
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
    if (!IMPROVEMENT_KINDS.includes(kind) || !IMPROVEMENT_PRIORITIES.includes(priority) || !title || named(title) || named(endState) || leaks(title, endState)) {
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
 * when its key matches, in this order:
 *
 *   1. a subject one of the lesson's cited findings derives,
 *   2. a resource this same draft establishes with admitted evidence,
 *   3. a resource the map already holds.
 *
 * Only when none match does the lesson fall back to its primary finding's
 * subject, which for a finding that names no resource is the incident itself:
 * a key no later incident can ever share, so a lesson filed there can never
 * be corroborated. That is why 2 and 3 exist. A subject from nowhere is still
 * refused: it would let a draft file a lesson under any service it liked.
 *
 * The type of a subject matched to a resource comes from the resource, never
 * from the model, so two incidents file under the same subject even when the
 * model words the type differently.
 */
function resolveSubject(
  proposed: Record<string, unknown>,
  cited: readonly LearningClaim[],
  primary: LearningClaim,
  draftElements: readonly ValidatedElement[],
  knownElements: readonly KnownElement[],
): ValidatedLesson['subject'] {
  const wanted = normalizeSubjectKey(str(proposed['key']));
  const labelOf = (key: string): string => knownElements.find((e) => normalizeSubjectKey(e.key) === normalizeSubjectKey(key))?.title ?? key;

  if (wanted) {
    const fromClaim = cited.find((c) => normalizeSubjectKey(c.subject.subjectKey) === wanted);
    if (fromClaim) return { type: fromClaim.subject.subjectType, key: fromClaim.subject.subjectKey, label: labelOf(fromClaim.subject.subjectKey) };

    const drafted = draftElements.find((e) => normalizeSubjectKey(e.key) === wanted || normalizeSubjectKey(e.title) === wanted);
    if (drafted) return { type: subjectTypeOfElement(drafted.type), key: drafted.key, label: drafted.title };

    const known = knownElements.find((e) => normalizeSubjectKey(e.key) === wanted || normalizeSubjectKey(e.title) === wanted);
    if (known) return { type: subjectTypeOfElement(known.type), key: known.key, label: known.title };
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
   * The confidence a brand-new lesson starts with. One incident's conclusion
   * is `unconfirmed` until a second incident supports it, whether a model
   * worded it or it is the finding as stated.
   */
  newConfidence: MemoryConfidence;
  /**
   * The beliefs that were offered to this incident or retrieved in it (a
   * citation exists). Such a belief shaped the investigation, so the incident
   * is not independent evidence for it: a belief never confirms itself
   * (research.md G, rule 5). A lesson that agrees with one is reported as
   * agreeing, the use is recorded as helpful by the caller, and nothing is
   * added to the belief.
   */
  citedEntryIds?: ReadonlySet<string>;
}

export interface LessonPlan {
  /** The entry the lesson lives in after its writes, or null when nothing holds it. */
  entryId: string | null;
  /** Null when the lesson is not written and not shown: see `skipped`. */
  outcome: LessonOutcome | null;
  writes: MemoryWrite[];
  links: MemoryLinkInput[];
  /** `retired`: a retired belief was written from this exact finding, and a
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
  /** The incidents that supported it BEFORE this pass. */
  incidentsBefore: ReadonlySet<string>;
  /** The findings it was WRITTEN from before this pass (one per supporting
   * event), as `incidentId#seq`. Not its secondary evidence. */
  primaryBefore: ReadonlySet<string>;
  /** Every finding it rests on, this pass's additions included. */
  refs: Set<string>;
  incidents: Set<string>;
  maturity?: MemoryMaturity;
  /** Created by an earlier lesson of THIS draft: never a merge target. */
  createdThisPass: boolean;
  /** Reworded by an earlier lesson of THIS draft: never reworded again. */
  revisedThisPass: boolean;
}

const refKey = (incidentId: string, seq: number): string => `${incidentId}#${seq}`;

function toWorking(e: BeliefForLearning): WorkingBelief {
  const primary = new Set<string>((e.sourceClaimRefs ?? []).map((r) => refKey(r.incidentId, r.seq)));
  const refs = new Set<string>(primary);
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
    incidentsBefore: new Set(e.sourceIncidentIds ?? []),
    primaryBefore: primary,
    refs,
    incidents: new Set(e.sourceIncidentIds ?? []),
    ...(e.maturity ? { maturity: e.maturity } : {}),
    createdThisPass: false,
    revisedThisPass: false,
  };
}

/** Same subject means the same KEY. The type is a label a model may word
 * differently from one incident to the next; the key is the identity. */
function sameSubject(b: WorkingBelief, lesson: ValidatedLesson): boolean {
  return normalizeSubjectKey(b.subjectKey) === normalizeSubjectKey(lesson.subject.key);
}

function isSeedling(b: WorkingBelief): boolean {
  if (b.maturity) return b.maturity === 'seedling';
  return (
    deriveMaturity({ status: b.status, supportingIncidents: b.incidentsBefore.size, helpfulUses: 0, contested: false, handAdded: b.humanTouched }) === 'seedling'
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
 * TWO LESSONS OF ONE DRAFT NEVER MERGE INTO EACH OTHER. A lesson may only
 * merge with an entry that existed before this pass (which includes its own
 * entry from an earlier close of the same incident). An entry an earlier
 * lesson of this draft created is invisible to the later ones, and an entry
 * one lesson reworded is not reworded again by another. A live run filed two
 * different lessons about one service as one entry because the second cited a
 * finding the first had listed as secondary evidence; that is why "written
 * from this finding" below means the entry's PRIMARY finding, never any
 * finding it cites.
 *
 * The rules, first match wins:
 *
 *   1. relates to a belief, `confirms`, same subject: support it.
 *   2. relates to a belief, `refines`: reword it in place ONLY when it is this
 *      incident's own lesson, or an untouched seedling about the same subject.
 *      Anything else (another subject, a belief several incidents support, one
 *      a person wrote) keeps its words, and the lesson becomes a linked entry
 *      of its own.
 *   3. relates to a belief, `contradicts` or `replaces`: a new lesson plus a
 *      link; the belief is superseded only when it is an untouched seedling.
 *   4. the entry already written from this finding, lens and subject: reword
 *      it only when this incident is all that supports it; otherwise nothing.
 *   5. the same subject and lens saying the same thing: support it.
 *   6. otherwise: a new lesson.
 *
 * "Support it" is a corroboration, unless the belief was offered to this
 * incident (`citedEntryIds`): then nothing is added to it, because a belief
 * never confirms itself.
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
  const cited = ctx.citedEntryIds ?? new Set<string>();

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

    /** Only what existed before this pass can be merged with. */
    const before = [...beliefs.values()].filter((b) => !b.createdThisPass);
    const active = before.filter((b) => b.status === 'active');
    const writtenFromThis = (b: WorkingBelief): boolean => b.primaryBefore.has(primaryKey);
    /** This incident is everything that supported it: the incident's own lesson. */
    const ownLesson = (b: WorkingBelief): boolean => b.incidentsBefore.size > 0 && [...b.incidentsBefore].every((id) => id === ctx.incidentId);
    /** Offered to this incident, and not already resting on it. */
    const offeredHere = (b: WorkingBelief): boolean => cited.has(b.id) && !b.incidentsBefore.has(ctx.incidentId);
    const alreadyHeld = (b: WorkingBelief): boolean => b.incidents.has(ctx.incidentId) && evidence.every((e) => b.refs.has(refKey(e.incidentId, e.seq)));
    const unchangedText = (b: WorkingBelief): boolean => fold(b.title) === fold(lesson.title) && fold(b.summary) === fold(lesson.statement);
    /** A retired belief written from this very finding is not learned again
     * from it, through any lens (research.md G, rule 8). */
    const retiredOnThisFinding = (): boolean => before.some((b) => b.status !== 'active' && writtenFromThis(b));

    const absorb = (b: WorkingBelief): void => {
      b.incidents.add(ctx.incidentId);
      for (const e of evidence) b.refs.add(refKey(e.incidentId, e.seq));
    };

    const support = (b: WorkingBelief, reason?: string): void => {
      out.entryId = b.id;
      // Agreeing with the incident's own earlier lesson is not corroboration.
      out.outcome = ownLesson(b) ? 'new' : 'corroborated';
      if (offeredHere(b) || alreadyHeld(b)) return;
      out.writes.push({
        kind: 'corroborate',
        entryId: b.id,
        evidence,
        sourceIncidentId: ctx.incidentId,
        sourceClaimRef,
        ...(reason ? { reason } : {}),
      });
      absorb(b);
    };

    const reword = (b: WorkingBelief): void => {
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
      b.revisedThisPass = true;
      absorb(b);
    };

    /** A new entry, or the skip when a retired belief stands on this finding. */
    const create = (): WorkingBelief | null => {
      if (retiredOnThisFinding()) {
        out.skipped = 'retired';
        return null;
      }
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
      const refs = new Set(evidence.map((e) => refKey(e.incidentId, e.seq)));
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
        incidentsBefore: new Set(),
        primaryBefore: new Set(),
        refs,
        incidents: new Set([ctx.incidentId]),
        createdThisPass: true,
        revisedThisPass: false,
      };
      beliefs.set(id, created);
      out.entryId = id;
      out.outcome = 'new';
      return created;
    };

    /** The entry already WRITTEN from this finding through this lens about
     * this subject, by an earlier run or an earlier close. */
    const writtenBefore = (exclude?: string): WorkingBelief | undefined =>
      active.find((b) => b.id !== exclude && writtenFromThis(b) && b.lens === lesson.lens && sameSubject(b, lesson));

    const finish = (): void => {
      plan.lessons.push(out);
      plan.writes.push(...out.writes);
      plan.links.push(...out.links);
    };

    const rel = lesson.relatesTo;
    const target = rel ? beliefs.get(rel.entryId) : undefined;
    const liveTarget = target && !target.createdThisPass ? target : undefined;

    // 1. confirms
    if (rel?.relation === 'confirms' && liveTarget?.status === 'active' && sameSubject(liveTarget, lesson)) {
      support(liveTarget, rel.reason);
      finish();
      continue;
    }

    // 2. refines
    if (rel?.relation === 'refines' && liveTarget?.status === 'active') {
      if (writtenFromThis(liveTarget)) {
        // This finding already shaped the belief (an earlier run or close).
        // It is reworded again only while this incident is all it rests on.
        out.entryId = liveTarget.id;
        out.outcome = 'refined';
        if (ownLesson(liveTarget) && !liveTarget.humanTouched && !liveTarget.revisedThisPass && !(unchangedText(liveTarget) && alreadyHeld(liveTarget))) reword(liveTarget);
        finish();
        continue;
      }
      const inPlace =
        !liveTarget.humanTouched &&
        !liveTarget.revisedThisPass &&
        !offeredHere(liveTarget) &&
        (ownLesson(liveTarget) || (sameSubject(liveTarget, lesson) && isSeedling(liveTarget)));
      if (inPlace) {
        out.entryId = liveTarget.id;
        out.outcome = 'refined';
        reword(liveTarget);
        finish();
        continue;
      }
      // Otherwise the belief keeps its words; see the linked lesson below.
    }

    // 3. contradicts / replaces
    if (rel && (rel.relation === 'contradicts' || rel.relation === 'replaces') && liveTarget && liveTarget.status !== 'deleted') {
      const entry = writtenBefore(liveTarget.id) ?? create();
      if (!entry) {
        finish();
        continue;
      }
      out.entryId = entry.id;
      out.links.push({
        fromEntryId: entry.id,
        toEntryId: liveTarget.id,
        relation: rel.relation,
        reason: rel.reason,
        incidentId: ctx.incidentId,
        sourceClaimRef,
      });
      if (liveTarget.status === 'active' && !liveTarget.humanTouched && isSeedling(liveTarget)) {
        out.writes.push({
          kind: 'supersede',
          entryId: liveTarget.id,
          supersededBy: entry.id,
          reason: rel.reason,
          sourceIncidentId: ctx.incidentId,
          sourceClaimRef,
        });
        liveTarget.status = 'downgraded';
        liveTarget.supersededBy = entry.id;
        out.outcome = 'superseded';
      } else if (liveTarget.status === 'downgraded' && liveTarget.supersededBy === entry.id) {
        // A second run for the same close: the first one already retired it.
        out.outcome = 'superseded';
      } else {
        out.outcome = 'contested';
      }
      finish();
      continue;
    }

    // A relation that did not merge (a belief on another subject, one a person
    // wrote, one several incidents support) is recorded as a link from the
    // lesson's own entry.
    const linkToTarget = (entry: WorkingBelief): void => {
      if (!rel || !liveTarget || liveTarget.status !== 'active' || liveTarget.id === entry.id) return;
      out.links.push({ fromEntryId: entry.id, toEntryId: liveTarget.id, relation: rel.relation, reason: rel.reason, incidentId: ctx.incidentId, sourceClaimRef });
    };

    // 4. the entry already written from this finding, lens and subject
    const again = writtenBefore();
    if (again) {
      const own = ownLesson(again);
      out.entryId = again.id;
      // A belief other incidents also support was only SUPPORTED by this one;
      // this incident's wording is never imposed on it.
      out.outcome = own ? 'new' : 'corroborated';
      if (own && !again.humanTouched && !again.revisedThisPass && !(unchangedText(again) && alreadyHeld(again))) reword(again);
      linkToTarget(again);
      finish();
      continue;
    }

    // 5. the same subject and lens saying the same thing
    const saysTheSame = active.find((b) => b.lens === lesson.lens && sameSubject(b, lesson) && !contentDiffers(b.summary, lesson.statement));
    if (saysTheSame) {
      support(saysTheSame);
      linkToTarget(saysTheSame);
      finish();
      continue;
    }

    // 6. a new lesson (unless a retired belief already stands on this finding)
    const created = create();
    if (created) linkToTarget(created);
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
