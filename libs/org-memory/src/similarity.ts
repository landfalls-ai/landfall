// similarity.ts: does a new lesson say what an existing one already says?
// (specs/20261002-second-brain-learning-cycle, review round L3.)
//
// WHY THE HOST DECIDES THIS. A lesson is merged into an existing belief when
// the model says it `confirms` one. A live run showed the model often says
// nothing: two incidents about the same failure of the same service left two
// lessons side by side with no relation. Whether two lessons about the same
// subject say the same thing is therefore checked here, without the model:
// by embedding distance when both texts could be embedded, and by shared
// wording when they could not.
//
// Pure and deterministic: the caller embeds, this file only compares. The same
// vectors always give the same answer, and ties break on the candidate's id.
import type { ValidatedLearningDraft, ValidatedLesson } from './learning';

/** Shared wording at or above this is "the same lesson" when no embedding is
 * available. Deliberately high: without semantics, only near-repeats match. */
export const TOKEN_OVERLAP_MATCH = 0.6;

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'was', 'were', 'are', 'be', 'been', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'but', 'this', 'that',
  'it', 'its', 'with', 'has', 'have', 'had', 'at', 'by', 'from', 'as', 'we', 'our', 'not', 'no', 'when', 'until', 'than', 'then',
]);

/** Cosine distance in [0, 2], the same measure pgvector's `<=>` returns. Two
 * vectors that cannot be compared (different widths, or a zero vector) are as
 * far apart as unrelated text: 1. */
export function cosineDistance(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 1;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 1;
  return 1 - dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function tokens(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2 && !STOPWORDS.has(w)));
}

/** Jaccard overlap of the two texts' words, in [0, 1]. */
export function tokenOverlap(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return shared / (ta.size + tb.size - shared);
}

export interface ComparableText {
  text: string;
  /** Null when the text could not be embedded. */
  vector: readonly number[] | null;
}

export interface Nearness {
  near: boolean;
  /** Cosine distance, or 1 minus the word overlap when there was no embedding. */
  distance: number;
  method: 'embedding' | 'wording';
}

export interface NearnessOptions {
  /** `ORG_LEARNING_MERGE_DISTANCE`: the largest cosine distance that still
   * reads as the same lesson. */
  maxDistance: number;
}

export function compareTexts(a: ComparableText, b: ComparableText, opts: NearnessOptions): Nearness {
  if (a.vector && b.vector) {
    const distance = cosineDistance(a.vector, b.vector);
    return { near: distance <= opts.maxDistance, distance, method: 'embedding' };
  }
  const overlap = tokenOverlap(a.text, b.text);
  return { near: overlap >= TOKEN_OVERLAP_MATCH, distance: 1 - overlap, method: 'wording' };
}

/** A belief the organization already holds, as a candidate for a match. */
export interface MatchCandidate extends ComparableText {
  entryId: string;
  title: string;
  subjectKey: string;
}

/** What a lesson's text is, for comparison and for embedding: the same
 * `title` newline `statement` the store embeds an entry with. */
export function lessonText(lesson: Pick<ValidatedLesson, 'title' | 'statement'>): string {
  return `${lesson.title}\n${lesson.statement}`;
}

function subjectKeyOf(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The reason recorded on an automatic match, so a reader can tell the host
 * drew the relation and how close the two were. */
export function automaticMatchReason(nearness: Nearness): string {
  const figure = nearness.distance.toFixed(2);
  return nearness.method === 'embedding'
    ? `Matched automatically to an existing lesson about the same subject (distance ${figure}).`
    : `Matched automatically to an existing lesson about the same subject by shared wording (distance ${figure}).`;
}

/**
 * Two host-side steps over a validated draft, in order:
 *
 *   1. Near-identical lessons within the draft are folded into the FIRST of
 *      them (its evidence gains the later one's findings). Two lessons that
 *      merely share a subject and a lens are different lessons and both stay.
 *   2. A lesson with no `relatesTo` is compared with the active beliefs about
 *      the same subject; the nearest one within the threshold becomes its
 *      `relatesTo` as `confirms`, with a reason that says it was automatic.
 *
 * `vectors[i]` is the embedding of `lessonText(draft.lessons[i])`, or null.
 * `recommendations[].lessonIndex` is remapped to the lessons that remain.
 */
export function relateDraft(
  draft: ValidatedLearningDraft,
  vectors: ReadonlyArray<readonly number[] | null>,
  candidates: readonly MatchCandidate[],
  opts: NearnessOptions & { evidenceCap: number },
): ValidatedLearningDraft {
  const kept: ValidatedLesson[] = [];
  const keptVectors: Array<readonly number[] | null> = [];
  /** Index in `draft.lessons` to index in `kept`. */
  const indexMap = new Map<number, number>();

  draft.lessons.forEach((lesson, i) => {
    const mine: ComparableText = { text: lessonText(lesson), vector: vectors[i] ?? null };
    const twin = kept.findIndex(
      (k, j) => subjectKeyOf(k.subject.key) === subjectKeyOf(lesson.subject.key) && compareTexts({ text: lessonText(k), vector: keptVectors[j] }, mine, opts).near,
    );
    if (twin >= 0) {
      const first = kept[twin];
      const evidence = [...first.evidence];
      for (const e of lesson.evidence) if (evidence.length < opts.evidenceCap && !evidence.some((x) => x.seq === e.seq)) evidence.push(e);
      kept[twin] = { ...first, evidence };
      indexMap.set(i, twin);
      return;
    }
    indexMap.set(i, kept.length);
    kept.push(lesson);
    keptVectors.push(mine.vector);
  });

  const lessons = kept.map((lesson, i) => {
    if (lesson.relatesTo) return lesson;
    const mine: ComparableText = { text: lessonText(lesson), vector: keptVectors[i] };
    let best: { candidate: MatchCandidate; nearness: Nearness } | null = null;
    for (const candidate of candidates) {
      if (subjectKeyOf(candidate.subjectKey) !== subjectKeyOf(lesson.subject.key)) continue;
      const nearness = compareTexts(mine, candidate, opts);
      if (!nearness.near) continue;
      const closer = !best || nearness.distance < best.nearness.distance || (nearness.distance === best.nearness.distance && candidate.entryId < best.candidate.entryId);
      if (closer) best = { candidate, nearness };
    }
    if (!best) return lesson;
    return {
      ...lesson,
      relatesTo: { entryId: best.candidate.entryId, title: best.candidate.title, relation: 'confirms' as const, reason: automaticMatchReason(best.nearness) },
    };
  });

  return {
    ...draft,
    lessons,
    recommendations: draft.recommendations.map((r) => {
      const { lessonIndex, ...rest } = r;
      const mapped = lessonIndex === undefined ? undefined : indexMap.get(lessonIndex);
      return mapped === undefined ? rest : { ...rest, lessonIndex: mapped };
    }),
  };
}
