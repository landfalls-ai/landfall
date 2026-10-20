// belief.ts: the words and the defaults for what incident memory knows about a
// thought (feature 20261002-second-brain-learning-cycle). Pure: no React, no
// DOM, so every sentence a person reads about maturity, lenses, links, history
// and uses is pinned by a unit test.
//
// Incident memory learns without an approval step, so these words carry the weight an
// accept button used to: a person has to be able to tell at a glance how far to
// trust a thought, and why.
import { looksLikeId } from '@landfall/warroom-ui';
import type {
  GrandboEntry,
  ImprovementKind,
  Lens,
  LessonOutcome,
  Maturity,
  MemoryUses,
  Priority,
  Relation,
  UseOutcome,
} from '../../api';

export const MATURITY_ORDER: readonly Maturity[] = ['seedling', 'growing', 'established', 'retired'];

export const MATURITY_LABEL: Record<Maturity, string> = {
  seedling: 'Seedling',
  growing: 'Growing',
  established: 'Established',
  retired: 'Retired',
};

/** The published rule (contracts/rest.md section 7), as a person would say it. */
export const MATURITY_MEANING: Record<Maturity, string> = {
  seedling: 'Seen in one incident so far.',
  growing: 'Supported by two incidents, or it helped once, or a person added it.',
  established: 'Supported by three or more incidents, or by two and a use that helped. Nothing contradicts it.',
  retired: 'No longer offered to investigations. It stays readable.',
};

export const LENS_LABEL: Record<Lens, string> = {
  architecture: 'Architecture',
  stability: 'Stability',
  continuity: 'Continuity',
  response: 'Response',
};

export const LENS_ORDER: readonly Lens[] = ['architecture', 'stability', 'continuity', 'response'];

/** What each lens looks at, for the review's group headings. */
export const LENS_MEANING: Record<Lens, string> = {
  architecture: 'How the system is built and what depends on what.',
  stability: 'What makes the system fail or hold.',
  continuity: 'How the business keeps running through a failure.',
  response: 'How people and tools handled the incident.',
};

/** A relation read from this thought outwards, and read back from the other side. */
export const RELATION_WORDS: Record<Relation, { out: string; in: string }> = {
  confirms: { out: 'confirms', in: 'confirmed by' },
  refines: { out: 'refines', in: 'refined by' },
  contradicts: { out: 'contradicts', in: 'contradicted by' },
  replaces: { out: 'replaces', in: 'replaced by' },
};

export function relationWords(relation: Relation, direction: 'out' | 'in'): string {
  return (RELATION_WORDS[relation] ?? { out: relation, in: relation })[direction];
}

export const LESSON_OUTCOME_LABEL: Record<LessonOutcome, string> = {
  new: 'new',
  corroborated: 'corroborated',
  refined: 'refined',
  contested: 'contested',
  superseded: 'superseded',
};

/** One sentence on what an outcome word means, for a tooltip. */
export const LESSON_OUTCOME_MEANING: Record<LessonOutcome, string> = {
  new: 'Incident memory did not hold this before.',
  corroborated: 'An earlier lesson said the same. This incident was added to it as evidence.',
  refined: 'An earlier lesson was sharpened. Its previous text is kept in its history.',
  contested: 'This disagrees with an earlier lesson. Both stay readable and are linked.',
  superseded: 'This replaced an earlier lesson that only one incident supported.',
};

export const USE_OUTCOME_LABEL: Record<UseOutcome, string> = {
  helped: 'helped',
  did_not_apply: 'did not apply',
  wrong: 'was wrong',
};

export function useOutcomeLabel(outcome: UseOutcome | null | undefined): string {
  return outcome ? (USE_OUTCOME_LABEL[outcome] ?? outcome) : 'no outcome recorded yet';
}

export const OFFERED_VIA_LABEL: Record<'query' | 'room-open', string> = {
  query: 'found by a search during the investigation',
  'room-open': 'offered when the room opened',
};

export const IMPROVEMENT_KIND_LABEL: Record<ImprovementKind, string> = {
  investigate: 'Investigate',
  mitigate: 'Mitigate',
  repair: 'Repair',
  detect: 'Detect',
  prevent: 'Prevent',
};

export const PRIORITY_ORDER: readonly Priority[] = ['p1', 'p2', 'p3'];

export const PRIORITY_LABEL: Record<Priority, string> = {
  p1: 'Priority 1',
  p2: 'Priority 2',
  p3: 'Priority 3',
};

const HISTORY_LABEL: Record<string, string> = {
  'memory.entry.created': 'Learned',
  'memory.entry.revised': 'Refined',
  'memory.entry.corroborated': 'Supported again',
  'memory.entry.superseded': 'Replaced',
  'memory.entry.linked': 'Connected',
  'memory.entry.evidence_withdrawn': 'Evidence withdrawn',
  'memory.entry.reinstated': 'Back in force',
  'memory.entry.corrected': 'Corrected by a person',
  'memory.entry.downgraded': 'Retired',
  'memory.entry.deleted': 'Deleted',
  'memory.entry.conflicted': 'Marked in conflict',
};

/** A history row's kind in words. An unknown type reads as a plain "Changed", never as its machine name. */
export function historyLabel(type: string): string {
  return HISTORY_LABEL[type] ?? 'Changed';
}

/** Types whose `previous` text is worth showing: the words were different before. */
export function showsPreviousText(type: string): boolean {
  return type === 'memory.entry.revised' || type === 'memory.entry.corrected';
}

/**
 * Actors that are the learning pass itself under one of its names: `system`,
 * `Learning pass`, `org-learning`, `learning-service` and the like. A person
 * reads all of them as incident memory.
 */
const SECOND_BRAIN_ACTOR = /^(system|beacon|(the )?second[- _]?brain|(org[- _]?)?(memory[- _]?)?learning([- _]?(pass|service|job|worker))?)$/i;

/**
 * Who a history row names. The contract's `actor` is a string; when it is an id
 * rather than a name nothing is printed (a raw id is never shown to a person),
 * and the learning pass itself reads as incident memory.
 */
export function historyActor(actor: string | null | undefined): string | null {
  const a = (actor ?? '').trim();
  if (!a) return null;
  if (SECOND_BRAIN_ACTOR.test(a)) return 'incident memory';
  if (looksLikeId(a)) return null;
  return a;
}

export interface LearnedView {
  kind: 'fact' | 'lesson';
  lens: Lens | null;
  maturity: Maturity;
  /** Distinct incidents the thought rests on. */
  incidents: number;
  uses: MemoryUses;
  contested: boolean;
  evidenceCount: number;
  humanCorrected: boolean;
  supersededBy: string | null;
  lastConfirmedAt: string | null;
}

const MATURITIES = new Set<string>(MATURITY_ORDER);
const LENSES = new Set<string>(LENS_ORDER);

/**
 * What incident memory knows about a thought, with a default for every field the
 * server did not send. A server that predates self-learning sends none of them:
 * the thought then reads as a fact and a seedling with nothing counted, except
 * that one already downgraded or deleted is retired, which is the same rule the
 * server applies (contracts/rest.md section 7).
 */
export function learned(entry: GrandboEntry): LearnedView {
  const gone = entry.status === 'downgraded' || entry.status === 'deleted';
  const maturity: Maturity = entry.maturity && MATURITIES.has(entry.maturity) ? entry.maturity : gone ? 'retired' : 'seedling';
  return {
    kind: entry.kind === 'lesson' ? 'lesson' : 'fact',
    lens: entry.lens && LENSES.has(entry.lens) ? entry.lens : null,
    maturity,
    incidents: typeof entry.corroborations === 'number' ? entry.corroborations : (entry.sourceIncidents?.length ?? 0),
    uses: {
      total: entry.uses?.total ?? 0,
      helped: entry.uses?.helped ?? 0,
      wrong: entry.uses?.wrong ?? 0,
    },
    contested: entry.contested === true,
    evidenceCount: entry.evidenceCount ?? 0,
    humanCorrected: entry.humanCorrected === true,
    supersededBy: entry.supersededBy ?? null,
    lastConfirmedAt: entry.lastConfirmedAt ?? null,
  };
}

export function isRetired(entry: GrandboEntry): boolean {
  return learned(entry).maturity === 'retired';
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A sentence ends at . ! or ? followed by a space and a capital letter or a bracket, so "v2.3.1" and "09:23." in the middle of a line do not end one. */
const SENTENCE_END = /[.!?](?=\s+[A-Z(])/;

const stem = (text: string): string =>
  text
    .replace(/(\.{3}|\u2026)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * A thought's summary without its first sentence when that sentence only says
 * the title again (specs/20261018-ui-overhaul, T073). The learning pass often
 * makes the title the first words of the summary, cut short with an ellipsis,
 * so the title is compared as a stem. What is left may be empty.
 */
export function summaryWithoutTitle(entry: Pick<GrandboEntry, 'title' | 'summary'>): string {
  const summary = (entry.summary ?? '').trim();
  const title = stem(entry.title ?? '');
  if (!summary || !title) return summary;
  const end = summary.search(SENTENCE_END);
  const first = end === -1 ? summary : summary.slice(0, end + 1);
  const firstStem = stem(first.replace(/[.!?]+$/, ''));
  if (firstStem.startsWith(title) || title.startsWith(firstStem)) return summary.slice(first.length).trim();
  return summary;
}

/** "2 incidents" for a list row. A hand-added thought with none says so instead of "0 incidents". */
export function incidentsLabel(entry: GrandboEntry): string {
  const n = learned(entry).incidents;
  if (n === 0 && entry.createdByName) return 'added by hand';
  return plural(n, 'incident', 'incidents');
}

/** "Rests on 2 incidents, used 3 times, helped 2, wrong 0." */
export function countsSentence(entry: GrandboEntry): string {
  const l = learned(entry);
  return `Rests on ${plural(l.incidents, 'incident', 'incidents')}, used ${plural(l.uses.total, 'time', 'times')}, helped ${l.uses.helped}, wrong ${l.uses.wrong}.`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

/** An incident's name as a person would say it. Old incidents have no display id and carry their raw id. */
export function incidentLabel(displayId: string): string {
  return UUID.test(displayId) ? `Incident ${displayId.slice(0, 8)}` : displayId;
}

/** An incident as a person names it: its display id, then its title when there is one. */
export function incidentName(displayId: string | null | undefined, incidentId: string, title?: string | null): string {
  const id = incidentLabel(displayId || incidentId);
  const t = (title ?? '').trim();
  return t ? `${id}: ${t}` : id;
}

/** A date as a reader wants it on a record. Empty for a missing or unparseable value. */
export function friendlyDate(iso: string | null | undefined, locale?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale ?? [], { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Newest first, by time and then by sequence, without touching the input. */
export function newestFirst<T extends { at: string; seq?: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.at.localeCompare(a.at) || (b.seq ?? 0) - (a.seq ?? 0));
}

/**
 * A stage duration as a compact figure: "45 s", "12 min", "1 h 05 min",
 * "2 d 3 h". Null when the stage never happened or cannot be measured; the
 * page draws a dash for that and says "not recorded" to a screen reader.
 */
export function formatDuration(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return null;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${String(m % 60).padStart(2, '0')} min`;
  const d = Math.floor(h / 24);
  return `${d} d ${h % 24} h`;
}

/** A link into the incident memory page with page state on it (a view, a thought). */
export function withQuery(base: string, params: Record<string, string | undefined>): string {
  const pairs = Object.entries(params).filter((kv): kv is [string, string] => typeof kv[1] === 'string' && kv[1].length > 0);
  if (pairs.length === 0) return base;
  // Both hosts take page state appended to a route: the web's routes are query
  // strings already, and the panel's parser ends the path at the first `?` or `&`.
  return `${base}${base.includes('?') ? '&' : '?'}${pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`;
}
