// context.ts: what every page of one render shares: the input in a stable
// order, the path of each entity's page, and the helpers that write links.
//
// A link is only ever written to a page that exists in this render. An
// incident with no learning review has no page, so a lesson that rests on it
// names it in plain words instead. That is what keeps "every internal link
// resolves" true by construction rather than by a later repair.
import { assignNames } from './names';
import { byText, linkLabel, maskIdentifiers, normalizeKey, oneLine } from './text';
import type {
  RenderOptions,
  VaultDependency,
  VaultImprovement,
  VaultIncident,
  VaultInput,
  VaultLesson,
  VaultResource,
} from './types';

/** Keys whose values are join keys between the input's lists, never text. */
const ID_KEYS = new Set([
  'id',
  'incidentId',
  'lessonId',
  'resourceId',
  'dependencyId',
  'improvementId',
  'fromId',
  'toId',
  'supersededById',
  'sourceIncidentId',
  'sourceLessonId',
]);

function maskDeep(value: unknown, key: string | null): unknown {
  if (typeof value === 'string') return key !== null && ID_KEYS.has(key) ? value : maskIdentifiers(value);
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, key));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskDeep(v, k);
    return out;
  }
  return value;
}

/**
 * The input with every identifier-shaped run taken out of its TEXT (titles,
 * statements, quotes, display ids that fell back to a raw id). Join keys are
 * left alone: they are never written with `ids: 'omit'`. Masking the input,
 * not the output, keeps a page's name and every link to it in step.
 */
export function maskInput(input: VaultInput): VaultInput {
  return maskDeep(input, null) as VaultInput;
}

export interface EvidenceBlock {
  seq: number;
  quote: string;
  at: string | null;
  /** True when a lesson that rested on it marks it withdrawn. */
  withdrawn: boolean;
}

export class VaultContext {
  readonly input: VaultInput;
  readonly includeIds: boolean;
  readonly lessons: VaultLesson[];
  readonly resources: VaultResource[];
  readonly dependencies: VaultDependency[];
  readonly incidents: VaultIncident[];
  readonly improvements: VaultImprovement[];

  readonly lessonById = new Map<string, VaultLesson>();
  readonly resourceById = new Map<string, VaultResource>();
  readonly incidentById = new Map<string, VaultIncident>();
  readonly improvementById = new Map<string, VaultImprovement>();

  readonly lessonPath = new Map<string, string>();
  readonly resourcePath = new Map<string, string>();
  readonly incidentPath = new Map<string, string>();
  readonly improvementPath = new Map<string, string>();

  /** Per incident with a page: the findings quoted anywhere in the vault, by seq. */
  readonly evidenceByIncident = new Map<string, Map<number, EvidenceBlock>>();

  private readonly resourceByKey = new Map<string, VaultResource>();

  /**
   * Entity id to the path its page has in the Wiki view (the render WITH
   * ids). Set only when this render masks identifiers: a masked title can
   * give a page another name here than it has there.
   */
  private readonly viewPath: ReadonlyMap<string, string> | null;

  constructor(input: VaultInput, opts: RenderOptions, viewPath: ReadonlyMap<string, string> | null = null) {
    this.input = input;
    this.includeIds = opts.ids === 'include';
    this.viewPath = viewPath;

    const oldestFirst = <T extends { id: string }>(items: readonly T[], at: (item: T) => string | null | undefined): T[] =>
      [...items].sort((a, b) => byText(at(a) ?? '', at(b) ?? '') || byText(a.id, b.id));

    this.lessons = oldestFirst(input.lessons, (l) => l.createdAt);
    this.resources = oldestFirst(input.resources, (r) => r.createdAt);
    this.incidents = oldestFirst(input.incidents, (i) => i.openedAt);
    this.improvements = oldestFirst(input.improvements, (i) => i.createdAt);
    this.dependencies = [...input.dependencies].sort((a, b) => byText(a.id, b.id));

    for (const l of this.lessons) this.lessonById.set(l.id, l);
    for (const r of this.resources) this.resourceById.set(r.id, r);
    for (const i of this.incidents) this.incidentById.set(i.id, i);
    for (const i of this.improvements) this.improvementById.set(i.id, i);

    const place = (folder: string, into: Map<string, string>, requests: Array<{ id: string; text: string; createdAt?: string | null }>): void => {
      for (const [id, name] of assignNames(requests)) into.set(id, `${folder}/${name}.md`);
    };
    place('lessons', this.lessonPath, this.lessons.map((l) => ({ id: l.id, text: l.title, createdAt: l.createdAt })));
    place('resources', this.resourcePath, this.resources.map((r) => ({ id: r.id, text: r.key || r.title, createdAt: r.createdAt })));
    place('incidents', this.incidentPath, this.incidents.map((i) => ({ id: i.id, text: `${i.displayId} ${i.title}`, createdAt: i.openedAt })));
    place('improvements', this.improvementPath, this.improvements.map((i) => ({ id: i.id, text: i.title, createdAt: i.createdAt })));

    // A lesson names its subject by key; the resource page it is "about" is
    // the one whose key or title folds to the same key. Oldest wins a tie.
    for (const r of this.resources) {
      for (const key of [normalizeKey(r.key), normalizeKey(r.title)]) {
        if (key && !this.resourceByKey.has(key)) this.resourceByKey.set(key, r);
      }
    }

    this.collectEvidence();
  }

  /** Every quoted finding of an incident that has a page, from wherever the vault quotes it. */
  private collectEvidence(): void {
    const add = (incidentId: string, seq: number, quote: string, at: string | null, withdrawn: boolean): void => {
      if (!this.incidentById.has(incidentId) || !Number.isInteger(seq) || seq < 0) return;
      const blocks = this.evidenceByIncident.get(incidentId) ?? new Map<number, EvidenceBlock>();
      const existing = blocks.get(seq);
      if (existing) {
        if (!existing.quote && quote) existing.quote = quote;
        if (!existing.at && at) existing.at = at;
        if (withdrawn) existing.withdrawn = true;
      } else {
        blocks.set(seq, { seq, quote, at, withdrawn });
      }
      this.evidenceByIncident.set(incidentId, blocks);
    };
    for (const incident of this.incidents) {
      const r = incident.review;
      const refs = [
        ...r.narrative.flatMap((p) => p.evidence),
        ...r.contributingFactors.flatMap((p) => p.evidence),
        ...r.wentWell.flatMap((p) => p.evidence),
        ...r.lessons.flatMap((l) => l.evidence),
        ...r.architecture.elements.flatMap((e) => e.evidence),
        ...r.architecture.relationships.flatMap((e) => e.evidence),
      ];
      for (const ref of refs) add(incident.id, ref.seq, ref.quote, null, false);
    }
    for (const lesson of this.lessons) {
      for (const e of lesson.evidence) add(e.incidentId, e.seq, e.quote, e.at, !e.stillAdmitted);
    }
    for (const target of [...this.resources, ...this.dependencies]) {
      for (const e of target.evidence) add(e.incidentId, e.seq, e.quote, e.at, false);
    }
  }

  /** `[[path]]` without the extension for a page, `|label` when the label differs. */
  wiki(path: string, label?: string, anchor?: string): string {
    const target = path.endsWith('.md') ? path.slice(0, -3) : path;
    const text = label === undefined ? '' : linkLabel(label);
    return `[[${target}${anchor ? `#${anchor}` : ''}${text && text !== target ? `|${text}` : ''}]]`;
  }

  /** The address of a page in Landfall's own Wiki view. Carries the page path, never an id. */
  url(path: string): string {
    const base = this.input.webBaseUrl.replace(/\/+$/, '');
    const query = new URLSearchParams({ org: '1', slug: this.input.org.slug, tab: 'grandbo', view: 'wiki', page: path });
    return `${base}/?${query.toString()}`;
  }

  /**
   * `landfall_url` for an entity's page, or null when the page has another
   * name in the Wiki view. That happens only with identifiers masked: a title
   * that quotes a request id is masked before the page is named, the Wiki view
   * names it unmasked, and the unmasked path cannot be written here. No
   * address is better than one that opens nothing.
   */
  pageUrl(id: string, path: string): string | null {
    if (this.viewPath && this.viewPath.get(id) !== path) return null;
    return this.url(path);
  }

  /** Every entity's id and the path of its page in this render. */
  allPaths(): Map<string, string> {
    return new Map([...this.lessonPath, ...this.resourcePath, ...this.incidentPath, ...this.improvementPath]);
  }

  /** The second brain in Landfall. */
  brainUrl(): string {
    const base = this.input.webBaseUrl.replace(/\/+$/, '');
    const query = new URLSearchParams({ org: '1', slug: this.input.org.slug, tab: 'grandbo' });
    return `${base}/?${query.toString()}`;
  }

  lessonLink(id: string | null | undefined, fallbackTitle?: string | null): string {
    const lesson = id ? this.lessonById.get(id) : undefined;
    if (lesson) return this.wiki(this.lessonPath.get(lesson.id)!, oneLine(lesson.title) || 'Untitled');
    return plain(fallbackTitle) || 'a lesson that is no longer held';
  }

  resourceLink(id: string | null | undefined, fallbackTitle?: string | null): string {
    const resource = id ? this.resourceById.get(id) : undefined;
    if (resource) return this.wiki(this.resourcePath.get(resource.id)!, oneLine(resource.title) || resource.key);
    return plain(fallbackTitle) || 'a resource that is no longer on the map';
  }

  improvementLink(id: string | null | undefined, fallbackTitle?: string | null): string {
    const improvement = id ? this.improvementById.get(id) : undefined;
    if (improvement) return this.wiki(this.improvementPath.get(improvement.id)!, oneLine(improvement.title) || 'Untitled');
    return plain(fallbackTitle) || 'a recommendation that is no longer tracked';
  }

  /** A link to an incident's page, or its display id in plain words when it has no page. */
  incidentLink(incidentId: string | null | undefined, displayId?: string | null, title?: string | null): string {
    const incident = incidentId ? this.incidentById.get(incidentId) : undefined;
    if (incident) return this.wiki(this.incidentPath.get(incident.id)!, incident.displayId);
    const name = plain(displayId) || 'an incident that no longer resolves';
    const about = plain(title);
    return about ? `${name} (${about})` : name;
  }

  /** A citation of one finding: a link to its block on the incident's page, or plain words. */
  findingLink(incidentId: string, displayId: string | null | undefined, seq: number, title?: string | null): string {
    const incident = this.incidentById.get(incidentId);
    if (incident && this.evidenceByIncident.get(incidentId)?.has(seq)) {
      return this.wiki(this.incidentPath.get(incident.id)!, `${incident.displayId}, finding ${seq}`, `^ev-${seq}`);
    }
    return `${this.incidentLink(incidentId, displayId, title)}, finding ${seq}`;
  }

  /** The resource page a lesson is about, when its subject names one. */
  resourceForLesson(lesson: VaultLesson): VaultResource | null {
    const key = normalizeKey(lesson.subject.key);
    return (key && this.resourceByKey.get(key)) || null;
  }
}

/** Incident text reduced to one safe line for use outside a link. */
function plain(raw: string | null | undefined): string {
  return oneLine(raw).replace(/\[\[/g, '\\[\\[').replace(/\]\]/g, '\\]\\]');
}
