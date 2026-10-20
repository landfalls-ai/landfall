// memory-vault.service.ts: incident memory as a vault
// (specs/20261002-second-brain-vault, contracts/vault.md).
//
// This service ASSEMBLES; `@landfall/brain-vault` RENDERS. Assembling means
// reading what incident memory already holds (beliefs with their evidence, links and
// history; learning reviews; the architecture picture with its evidence;
// tracked improvements) into one `VaultInput`. Nothing is written and nothing
// new is stored: the vault is a projection of the stores, never a second copy
// of them (plan.md, option B).
//
// Three surfaces read the result: the Wiki view (`tree`, `page`), the download
// (`archive`) and the hosted connector (`brain_*`, with `ids: 'omit'`). They
// share one rendering, so a page read remotely, a page in the zip and a page
// in the Wiki view carry the same content.
//
// THE CACHE is a per-process convenience and nothing more: what was read from
// incident memory is kept for thirty seconds per tenant, with the renderings made
// from it (one per id mode, each made when first asked for), so opening the
// Wiki view (one `tree`, then a `page` per click) does not re-read incident memory
// on every click, and a member and a connected assistant looking at the same
// organization cost one read between them. It is bounded twice, by how many
// tenants it holds and by roughly how many bytes, it is never the truth, and
// any replica can answer any request without it (Principle III).
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { strToU8, zipSync } from 'fflate';
import { AppConfigService } from '@landfall/config';
import { AuditService } from '@landfall/observability';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import { MEMORY_STORE, type MemoryStore } from '@landfall/org-memory';
import { ARCHITECTURE_MAP_STORE, type ArchitectureEvidence, type ArchitectureMapStore } from '@landfall/architecture-map';
import type { Improvement } from '@landfall/contracts';
import {
  backlinksOf,
  isMarkdown,
  linksOf,
  nearestPages,
  outgoingOf,
  parseFrontmatter,
  renderVaultIndexed,
  resolvePath,
  type PageKind,
  type Properties,
  type VaultArchitectureEvidence,
  type VaultDependency,
  type VaultEvidenceRef,
  type VaultFile,
  type VaultImprovement,
  type VaultIncident,
  type VaultInput,
  type VaultLesson,
  type VaultPathIndex,
  type VaultResource,
  type VaultReview,
  type VaultReviewProse,
} from '@landfall/brain-vault';
import { ArchitectureMapService } from '../architecture-map/architecture-map.service';
import { ImprovementsService } from '../improvements/improvements.service';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';
import { syntheticIncidentIds } from '../incidents/incident-events';
import { LearningReviewStore, type StoredLearningReview } from './learning-review.store';
import { MemoryEntryPresenter, type MemoryEntryDetail } from './memory-entry-presenter';

/** How long one read of a tenant's brain, and what was rendered from it, is reused. */
export const VAULT_CACHE_TTL_MS = 30_000;
/** The most tenants one process keeps a vault for. The oldest goes first. */
export const VAULT_CACHE_MAX = 64;
/**
 * Roughly the most bytes the cache holds across all tenants. A count alone
 * does not bound memory: a few organizations with very large brains could
 * hold hundreds of megabytes on a small machine. When the total passes this,
 * the oldest tenants go first. The newest is always kept, so one brain larger
 * than the limit is still built once per thirty seconds and not once per click.
 */
export const VAULT_CACHE_MAX_BYTES = 64 * 1024 * 1024;
/** Per-entry history reads kept in flight while assembling. */
const HISTORY_CONCURRENCY = 8;

export type VaultIdMode = 'include' | 'omit';

/** One rendered vault of one organization at one moment. */
export interface VaultSnapshot {
  generatedAt: string;
  org: { slug: string; name: string };
  files: VaultFile[];
  /** Which lesson, resource, incident or improvement each page renders. */
  index: VaultPathIndex;
}

/** `GET /o/:slug/memory/vault/tree` (contracts/vault.md section 3). */
export interface VaultTreeResponse {
  generatedAt: string;
  org: { slug: string; name: string };
  /**
   * Every file except redirect pages. A lesson row carries the id of its
   * memory entry and an incident row the id of its incident, so another view
   * can name the page it wants without matching on a title.
   */
  pages: Array<{ path: string; title: string; kind: PageKind; folder: string; summary: string; maturity?: string; lens?: string; status?: string; entryId?: string; incidentId?: string }>;
  links: Array<{ from: string; to: string }>;
}

/** `GET /o/:slug/memory/vault/page` (contracts/vault.md section 3). */
export interface VaultPageResponse {
  path: string;
  title: string;
  kind: PageKind;
  properties: Properties;
  markdown: string;
  raw: string;
  entryId?: string;
  incidentId?: string;
  outgoing: Array<{ path: string; title: string }>;
  backlinks: Array<{ path: string; title: string; context: string }>;
  redirectedFrom?: string;
}

export interface VaultPageMiss {
  found: false;
  nearest: Array<{ path: string; title: string }>;
}

export interface VaultArchive {
  bytes: Uint8Array;
  filename: string;
  fileCount: number;
}

interface IncidentRow {
  id: string;
  number: number;
  title: string | null;
  status: string | null;
  createdAt: Date;
  metrics: { openedAt: Date | null; resolvedAt: Date | null } | null;
}

function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function refs(value: unknown): VaultEvidenceRef[] {
  return list<{ seq?: unknown; quote?: unknown }>(value)
    .filter((r) => typeof r?.seq === 'number')
    .map((r) => ({ seq: r.seq as number, quote: text(r.quote) }));
}

function prose(value: unknown): VaultReviewProse[] {
  return list<{ text?: unknown; evidence?: unknown }>(value).map((p) => ({ text: text(p?.text), evidence: refs(p?.evidence) }));
}

function ms(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A stored review as the vault reads it. Tolerant of a field an older row lacks: a missing list is empty. */
function toVaultReview(stored: StoredLearningReview): VaultReview {
  const body = (stored.review ?? {}) as Record<string, unknown>;
  const timings = (body['timings'] ?? {}) as Record<string, unknown>;
  const architecture = (body['architecture'] ?? {}) as Record<string, unknown>;
  return {
    id: stored.id,
    generatedBy: stored.generatedBy,
    createdAt: stored.createdAt.toISOString(),
    narrative: prose(body['narrative']),
    contributingFactors: prose(body['contributingFactors']),
    wentWell: prose(body['wentWell']),
    timings: { acknowledgeMs: ms(timings['acknowledgeMs']), diagnoseMs: ms(timings['diagnoseMs']), mitigateMs: ms(timings['mitigateMs']), resolveMs: ms(timings['resolveMs']) },
    lessons: list<Record<string, unknown>>(body['lessons']).map((l) => ({
      lessonId: text(l['entryId']) || null,
      lens: text(l['lens']),
      title: text(l['title']),
      outcome: text(l['outcome']),
      evidence: refs(l['evidence']),
    })),
    architecture: {
      elements: list<Record<string, unknown>>(architecture['elements']).map((e) => ({
        resourceId: text(e['elementId']) || null,
        type: text(e['type']),
        title: text(e['title']),
        reasoning: text(e['reasoning']),
        isNew: e['isNew'] === true,
        evidence: refs(e['evidence']),
      })),
      relationships: list<Record<string, unknown>>(architecture['relationships']).map((r) => ({
        dependencyId: text(r['relationshipId']) || null,
        fromTitle: text(r['fromTitle']),
        toTitle: text(r['toTitle']),
        reasoning: text(r['reasoning']),
        isNew: r['isNew'] === true,
        evidence: refs(r['evidence']),
      })),
    },
    recommendations: list<Record<string, unknown>>(body['recommendations']).map((r) => ({
      improvementId: text(r['improvementId']) || null,
      kind: text(r['kind']),
      title: text(r['title']),
      endState: text(r['endState']),
      priority: text(r['priority']),
    })),
  };
}

/**
 * A lesson with everything from a demo room taken out (FR-008): the findings
 * quoted from one, the uses in one, the history rows one caused, and its
 * place among the lesson's sources. Null when a demo room is ALL the lesson
 * rests on. The counts follow what is left, so the page does not say "rests
 * on two incidents" and show one.
 */
function withoutDemoRooms(lesson: VaultLesson, synthetic: ReadonlySet<string>): VaultLesson | null {
  const named = [
    ...lesson.sourceIncidents.map((s) => s.incidentId),
    ...lesson.evidence.map((e) => e.incidentId),
    ...lesson.usedIn.map((u) => u.incidentId),
    ...lesson.history.flatMap((h) => (h.incidentId ? [h.incidentId] : [])),
  ];
  if (!named.some((id) => synthetic.has(id))) return lesson;
  const sourceIncidents = lesson.sourceIncidents.filter((s) => !synthetic.has(s.incidentId));
  if (lesson.sourceIncidents.length > 0 && sourceIncidents.length === 0) return null;
  const evidence = lesson.evidence.filter((e) => !synthetic.has(e.incidentId));
  const usedIn = lesson.usedIn.filter((u) => !synthetic.has(u.incidentId));
  const droppedStanding = lesson.evidence.filter((e) => synthetic.has(e.incidentId) && e.stillAdmitted).length;
  return {
    ...lesson,
    sourceIncidents,
    evidence,
    usedIn,
    history: lesson.history.filter((h) => !h.incidentId || !synthetic.has(h.incidentId)),
    incidentCount: Math.min(lesson.incidentCount, sourceIncidents.length),
    evidenceCount: Math.max(0, lesson.evidenceCount - droppedStanding),
    uses: { total: usedIn.length, helped: usedIn.filter((u) => u.outcome === 'helped').length, wrong: usedIn.filter((u) => u.outcome === 'wrong').length },
  };
}

function toVaultLesson(detail: MemoryEntryDetail): VaultLesson {
  const e = detail.entry;
  return {
    id: e.id,
    kind: e.kind,
    lens: e.lens,
    title: e.title,
    statement: e.summary,
    reasoning: detail.reasoning,
    status: e.status,
    maturity: e.maturity,
    contested: e.contested,
    humanCorrected: e.humanCorrected,
    subject: { type: e.subjectType, key: e.subjectKey },
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    lastConfirmedAt: e.lastConfirmedAt,
    incidentCount: e.corroborations,
    evidenceCount: e.evidenceCount,
    uses: e.uses,
    supersededById: e.supersededBy,
    addedByName: e.createdByName ?? null,
    sourceIncidents: e.sourceIncidents.map((s) => ({ incidentId: s.incidentId, incidentDisplayId: s.incidentDisplayId })),
    evidence: detail.evidence,
    history: detail.history,
    links: detail.links.map((l) => ({ direction: l.direction, relation: l.relation, reason: l.reason, lessonId: l.entry.id })),
    usedIn: detail.citations.map((c) => ({ incidentId: c.incidentId, incidentDisplayId: c.incidentDisplayId, at: c.citedAt, offeredVia: c.offeredVia, outcome: c.outcome })),
  };
}

function toVaultImprovement(i: Improvement): VaultImprovement {
  return {
    id: i.id,
    title: i.title,
    kind: i.kind,
    endState: i.endState,
    priority: i.priority,
    status: i.status,
    ownerName: i.ownerName,
    linkUrl: i.linkUrl,
    sourceIncidentId: i.sourceIncidentId,
    sourceIncidentDisplayId: i.sourceIncidentDisplayId,
    sourceLessonId: i.sourceEntryId,
    sourceLessonTitle: i.sourceEntryTitle,
    createdAt: i.createdAt,
    statusChangedAt: i.statusChangedAt,
    statusChangedBy: i.statusChangedBy,
  };
}

/** The folder a file is in: everything before its last `/`, or '' at the vault root. */
function folderOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

/** Roughly the bytes a value keeps alive: two per character of every string it holds, eight per number. */
function approxBytes(value: unknown): number {
  if (typeof value === 'string') return value.length * 2;
  if (typeof value === 'number') return 8;
  if (Array.isArray(value)) {
    let total = 0;
    for (const item of value) total += approxBytes(item);
    return total;
  }
  if (value && typeof value === 'object') {
    let total = 0;
    for (const item of Object.values(value as Record<string, unknown>)) total += approxBytes(item);
    return total;
  }
  return 0;
}

/** What the cache keeps for one tenant: one read of incident memory, and what was made from it. */
interface HeldVault {
  at: number;
  input: Promise<VaultInput>;
  rendered: Partial<Record<VaultIdMode, Promise<VaultSnapshot>>>;
  /** Roughly what this entry keeps alive, counted as each part arrives. */
  bytes: number;
}

@Injectable()
export class MemoryVaultService {
  private readonly cache = new Map<string, HeldVault>();
  /** The cache entry a snapshot belongs to, so what is derived from it later is counted there. */
  private readonly owners = new WeakMap<VaultSnapshot, HeldVault>();
  /** Derived once per snapshot, kept as long as the snapshot is. */
  private readonly trees = new WeakMap<VaultSnapshot, VaultTreeResponse>();
  private readonly zips = new WeakMap<VaultSnapshot, Uint8Array>();
  /** The byte limit in force. A field so a spec can lower it. */
  maxCacheBytes = VAULT_CACHE_MAX_BYTES;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    @Inject(MEMORY_STORE) private readonly store: MemoryStore,
    private readonly presenter: MemoryEntryPresenter,
    private readonly reviews: LearningReviewStore,
    private readonly architecture: ArchitectureMapService,
    @Inject(ARCHITECTURE_MAP_STORE) private readonly architectureStore: ArchitectureMapStore,
    private readonly improvements: ImprovementsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The organization's vault, rendered. `ids: 'include'` for the member
   * surfaces (the Wiki view and the download); `ids: 'omit'` for the hosted
   * connector, where no result may contain an internal id. Both are rendered
   * from ONE read of incident memory. `fresh` skips the cache (and does not fill
   * it), for a caller that must see incident memory as it is this instant.
   */
  async vault(slug: string, tenantId: string, opts: { ids: VaultIdMode; fresh?: boolean }): Promise<VaultSnapshot> {
    if (opts.fresh) return render(await this.assemble(slug, tenantId), opts.ids);
    const held = this.held(slug, tenantId);
    const ready = held.rendered[opts.ids];
    if (ready) return ready;
    const snapshot = held.input.then((input) => render(input, opts.ids));
    held.rendered[opts.ids] = snapshot;
    snapshot.then(
      (made) => {
        this.owners.set(made, held);
        this.count(held, approxBytes(made.files));
      },
      // A failed render is not kept: the next request tries again.
      () => {
        if (held.rendered[opts.ids] === snapshot) delete held.rendered[opts.ids];
      },
    );
    return snapshot;
  }

  /** The tenant's entry: the one in force, or a new read of incident memory. */
  private held(slug: string, tenantId: string): HeldVault {
    const now = Date.now();
    const hit = this.cache.get(tenantId);
    if (hit && now - hit.at < VAULT_CACHE_TTL_MS) return hit;

    this.cache.delete(tenantId);
    for (const [k, v] of this.cache) if (now - v.at >= VAULT_CACHE_TTL_MS) this.cache.delete(k);
    while (this.cache.size >= VAULT_CACHE_MAX) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    const input = this.assemble(slug, tenantId);
    const held: HeldVault = { at: now, input, rendered: {}, bytes: 0 };
    this.cache.set(tenantId, held);
    input.then(
      (value) => this.count(held, approxBytes(value)),
      // A failed read is not kept: the next request tries again.
      () => {
        if (this.cache.get(tenantId) === held) this.cache.delete(tenantId);
      },
    );
    return held;
  }

  /** Add to what an entry holds, then let the oldest tenants go until the total fits. The entry just added to stays. */
  private count(held: HeldVault, bytes: number): void {
    held.bytes += bytes;
    let total = this.cacheBytes;
    for (const [key, entry] of this.cache) {
      if (total <= this.maxCacheBytes) break;
      if (entry === held) continue;
      this.cache.delete(key);
      total -= entry.bytes;
    }
  }

  /** Forget every rendered vault. For specs. */
  clearCache(): void {
    this.cache.clear();
  }

  /** How many tenants a vault is held for. For specs. */
  get cacheSize(): number {
    return this.cache.size;
  }

  /** Roughly how many bytes the cache holds. For specs. */
  get cacheBytes(): number {
    let total = 0;
    for (const entry of this.cache.values()) total += entry.bytes;
    return total;
  }

  /** Read what incident memory holds into the renderer's input. Reads only. */
  async assemble(slug: string, tenantId: string): Promise<VaultInput> {
    const [org, entries, storedReviews, picture, elements, architectureEvidence, improvements] = await Promise.all([
      orgByTenantId(this.prisma, tenantId, { name: true, slug: true }),
      // What the member's list shows: every entry that is not deleted and has
      // not expired, retired ones included. A page for an entry the list
      // hides would be a page nobody can find in the List or the Map.
      this.store.listVisible(tenantId),
      this.reviews.listComplete(tenantId),
      this.architecture.getPicture(slug),
      this.architectureStore.listActiveElements(tenantId),
      // ONE tenant-wide read, grouped below. Never a read per element.
      this.architectureStore.listEvidence(tenantId),
      this.improvements.list(tenantId, 'all'),
    ]);
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);

    const details = await this.presenter.details(tenantId, entries, { concurrency: HISTORY_CONCURRENCY });

    // The newest complete review of each incident (`listComplete` orders
    // newest close first within an incident).
    const reviewByIncident = new Map<string, StoredLearningReview>();
    for (const review of storedReviews) if (!reviewByIncident.has(review.incidentId)) reviewByIncident.set(review.incidentId, review);

    const incidentIds = [...new Set([...reviewByIncident.keys(), ...architectureEvidence.map((e) => e.incidentId), ...improvements.map((i) => i.sourceIncidentId)])];
    // Every incident a lesson names, anywhere: what it rests on, what it
    // quotes, where it was used, what changed it. A lesson reaches the vault
    // through incident memory, not through a review, so it is asked about here too.
    const lessons = details.map(toVaultLesson);
    const lessonIncidentIds = lessons.flatMap((l) => [
      ...l.sourceIncidents.map((s) => s.incidentId),
      ...l.evidence.map((e) => e.incidentId),
      ...l.usedIn.map((u) => u.incidentId),
      ...l.history.flatMap((h) => (h.incidentId ? [h.incidentId] : [])),
    ]);
    const askedAboutDemo = [...new Set([...incidentIds, ...lessonIncidentIds])];
    const [rows, synthetic] = await Promise.all([
      incidentIds.length
        ? withTenant(this.prisma, tenantId, (tx) =>
            tx.incident.findMany({
              where: { tenantId, id: { in: incidentIds } },
              select: { id: true, number: true, title: true, status: true, createdAt: true, metrics: { select: { openedAt: true, resolvedAt: true } } },
            }),
          )
        : Promise.resolve([] as IncidentRow[]),
      // FR-008: nothing from a demo room. The learning pass never reviews
      // one, so this finds nothing in a correct build; it is here so that a
      // row written by mistake still cannot reach a vault.
      withTenant(this.prisma, tenantId, (tx) => syntheticIncidentIds(tx, tenantId, askedAboutDemo)),
    ]);
    const incidentById = new Map((rows as IncidentRow[]).map((r) => [r.id, r]));
    const displayId = (id: string): string | null => {
      const row = incidentById.get(id);
      return row ? formatIncidentDisplayId(org.name, row.number) : null;
    };

    const incidents: VaultIncident[] = [];
    for (const [incidentId, review] of reviewByIncident) {
      const row = incidentById.get(incidentId);
      if (!row || synthetic.has(incidentId)) continue;
      incidents.push({
        id: incidentId,
        displayId: formatIncidentDisplayId(org.name, row.number),
        title: row.title ?? '',
        status: row.status,
        openedAt: (row.metrics?.openedAt ?? row.createdAt).toISOString(),
        resolvedAt: row.metrics?.resolvedAt ? row.metrics.resolvedAt.toISOString() : null,
        review: toVaultReview(review),
      });
    }

    const evidenceByTarget = new Map<string, VaultArchitectureEvidence[]>();
    for (const e of architectureEvidence as ArchitectureEvidence[]) {
      if (synthetic.has(e.incidentId)) continue;
      const key = `${e.targetType}:${e.targetId}`;
      const item: VaultArchitectureEvidence = {
        incidentId: e.incidentId,
        incidentDisplayId: displayId(e.incidentId),
        incidentTitle: incidentById.get(e.incidentId)?.title ?? null,
        seq: e.seq,
        quote: e.quote,
        reasoning: e.reasoning,
        at: e.at,
      };
      evidenceByTarget.set(key, [...(evidenceByTarget.get(key) ?? []), item]);
    }

    const elementById = new Map(elements.map((e) => [e.id, e]));
    const resources: VaultResource[] = picture.nodes.map((n) => ({
      id: n.id,
      key: n.key,
      type: n.type,
      title: n.title,
      summary: elementById.get(n.id)?.summary ?? null,
      assumed: n.assumed,
      origins: n.origins,
      createdAt: elementById.get(n.id)?.createdAt ?? null,
      lastObservedAt: n.lastObservedAt,
      evidence: evidenceByTarget.get(`element:${n.id}`) ?? [],
    }));
    const dependencies: VaultDependency[] = picture.edges.map((edge) => ({
      id: edge.id,
      fromId: edge.from,
      toId: edge.to,
      assumed: edge.assumed,
      origins: edge.origins,
      lastObservedAt: edge.lastObservedAt,
      evidence: evidenceByTarget.get(`relationship:${edge.id}`) ?? [],
    }));

    return {
      org: { slug: org.slug, name: org.name },
      generatedAt: new Date().toISOString(),
      webBaseUrl: this.config.webBaseUrl,
      lessons: lessons.flatMap((l) => withoutDemoRooms(l, synthetic) ?? []),
      resources,
      dependencies,
      incidents,
      improvements: improvements.filter((i) => !synthetic.has(i.sourceIncidentId)).map(toVaultImprovement),
    };
  }

  // ── the member surfaces (contracts/vault.md section 3) ─────────────────────

  async tree(slug: string, tenantId: string): Promise<VaultTreeResponse> {
    const snapshot = await this.vault(slug, tenantId, { ids: 'include' });
    const ready = this.trees.get(snapshot);
    if (ready) return ready;
    const tree: VaultTreeResponse = {
      generatedAt: snapshot.generatedAt,
      org: snapshot.org,
      // A redirect page is not listed: inside Landfall its path answers with
      // the lesson it points at (`page`), so it is never a place to be.
      pages: snapshot.files
        .filter((f) => f.kind !== 'redirect')
        .map((f) => {
          const properties = isMarkdown(f.path) ? parseFrontmatter(f.content).properties : {};
          const word = (name: string): Record<string, string> => (typeof properties[name] === 'string' ? { [name]: properties[name] as string } : {});
          const entryId = snapshot.index.lessons[f.path];
          const incidentId = snapshot.index.incidents[f.path];
          return {
            path: f.path,
            title: f.title,
            kind: f.kind,
            folder: folderOf(f.path),
            summary: f.summary,
            ...word('maturity'),
            ...word('lens'),
            ...word('status'),
            ...(entryId ? { entryId } : {}),
            ...(incidentId ? { incidentId } : {}),
          };
        }),
      links: linksOf(snapshot.files),
    };
    // Once per snapshot: the Wiki view asks for the tree on every visit, and
    // reading the links back out of every page is the costly part of it.
    this.trees.set(snapshot, tree);
    return tree;
  }

  /**
   * One page: by path, then by an earlier title (`redirectedFrom`), else a
   * miss with the nearest pages. `entryId` and `incidentId` come from the
   * render's own index of what each page is, never from the page's text.
   */
  async page(slug: string, tenantId: string, path: string): Promise<VaultPageResponse | VaultPageMiss> {
    const snapshot = await this.vault(slug, tenantId, { ids: 'include' });
    return pageOf(snapshot, path, { withIds: true });
  }

  /**
   * The vault as one zip, every file under `<slug>-incident-memory/`, and ONE
   * audit record of who took it. The record is written after the archive is
   * built, so a failed build is not recorded as an export.
   */
  async archive(slug: string, tenantId: string, actorUserId: string): Promise<VaultArchive> {
    const snapshot = await this.vault(slug, tenantId, { ids: 'include' });
    const top = `${snapshot.org.slug}-incident-memory`;
    // Zipped once per snapshot. Compressing runs on the event loop, so a
    // second download of the same render must not pay for it again.
    let bytes = this.zips.get(snapshot);
    if (!bytes) {
      const entries: Record<string, Uint8Array> = {};
      for (const file of snapshot.files) entries[`${top}/${file.path}`] = strToU8(file.content);
      // The generation time as every file's modification time: two downloads of
      // one render are the same bytes.
      bytes = zipSync(entries, { level: 6, mtime: new Date(snapshot.generatedAt) });
      this.zips.set(snapshot, bytes);
      const owner = this.owners.get(snapshot);
      if (owner) this.count(owner, bytes.length);
    }
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'memory.vault.exported',
      targetType: 'organization',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: { fileCount: snapshot.files.length, bytes: bytes.length, generatedAt: snapshot.generatedAt },
    });
    return { bytes, filename: `${top}-${snapshot.generatedAt.slice(0, 10)}.zip`, fileCount: snapshot.files.length };
  }
}

function render(input: VaultInput, ids: VaultIdMode): VaultSnapshot {
  const { files, index } = renderVaultIndexed(input, { ids });
  return { generatedAt: input.generatedAt, org: input.org, files, index };
}

/** One page of a rendered vault, or a miss with the nearest pages. Shared by the member route and the connector. */
export function pageOf(snapshot: VaultSnapshot, path: string, opts: { withIds: boolean }): VaultPageResponse | VaultPageMiss {
  const resolved = resolvePath(snapshot.files, path);
  const file = resolved ? snapshot.files.find((f) => f.path === resolved.path) : undefined;
  if (!resolved || !file) return { found: false, nearest: nearestPages(snapshot.files, path, 5) };
  const markdown = isMarkdown(file.path);
  const parsed = markdown ? parseFrontmatter(file.content) : { properties: {}, body: '' };
  const entryId = opts.withIds ? snapshot.index.lessons[file.path] : undefined;
  const incidentId = opts.withIds ? snapshot.index.incidents[file.path] : undefined;
  return {
    path: file.path,
    title: file.title,
    kind: file.kind,
    properties: parsed.properties,
    markdown: parsed.body,
    raw: file.content,
    ...(entryId ? { entryId } : {}),
    ...(incidentId ? { incidentId } : {}),
    outgoing: outgoingOf(snapshot.files, file.path),
    backlinks: backlinksOf(snapshot.files, file.path),
    ...(resolved.redirected ? { redirectedFrom: path } : {}),
  };
}
