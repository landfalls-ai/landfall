// memory-vault.service.ts: the Company second brain as a vault
// (specs/20261002-second-brain-vault, contracts/vault.md).
//
// This service ASSEMBLES; `@landfall/brain-vault` RENDERS. Assembling means
// reading what the brain already holds (beliefs with their evidence, links and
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
// THE CACHE is a per-process convenience and nothing more: a rendered vault is
// kept for thirty seconds per tenant and id mode, so opening the Wiki view
// (one `tree`, then a `page` per click) does not re-read the brain on every
// click. It is bounded, it is never the truth, and any replica can answer any
// request without it (Principle III).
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

/** How long one rendered vault is reused, per tenant and id mode. */
export const VAULT_CACHE_TTL_MS = 30_000;
/** The most rendered vaults one process keeps. The oldest goes first. */
export const VAULT_CACHE_MAX = 64;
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
  pages: Array<{ path: string; title: string; kind: PageKind; folder: string; summary: string; maturity?: string; lens?: string; status?: string }>;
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

@Injectable()
export class MemoryVaultService {
  private readonly cache = new Map<string, { at: number; snapshot: Promise<VaultSnapshot> }>();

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
   * connector, where no result may contain an internal id. `fresh` skips the
   * cache (and does not fill it), for a caller that must see the brain as it
   * is this instant.
   */
  async vault(slug: string, tenantId: string, opts: { ids: VaultIdMode; fresh?: boolean }): Promise<VaultSnapshot> {
    if (opts.fresh) return this.build(slug, tenantId, opts.ids);
    const key = `${tenantId}:${opts.ids}`;
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < VAULT_CACHE_TTL_MS) return hit.snapshot;

    const snapshot = this.build(slug, tenantId, opts.ids);
    this.cache.delete(key);
    for (const [k, v] of this.cache) if (now - v.at >= VAULT_CACHE_TTL_MS) this.cache.delete(k);
    while (this.cache.size >= VAULT_CACHE_MAX) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    this.cache.set(key, { at: now, snapshot });
    // A failed build is not kept: the next request tries again.
    snapshot.catch(() => {
      if (this.cache.get(key)?.snapshot === snapshot) this.cache.delete(key);
    });
    return snapshot;
  }

  /** Forget every rendered vault. For specs. */
  clearCache(): void {
    this.cache.clear();
  }

  /** How many rendered vaults are held. For specs. */
  get cacheSize(): number {
    return this.cache.size;
  }

  private async build(slug: string, tenantId: string, ids: VaultIdMode): Promise<VaultSnapshot> {
    const input = await this.assemble(slug, tenantId);
    const { files, index } = renderVaultIndexed(input, { ids });
    return { generatedAt: input.generatedAt, org: input.org, files, index };
  }

  /** Read what the brain holds into the renderer's input. Reads only. */
  async assemble(slug: string, tenantId: string): Promise<VaultInput> {
    const [org, entries, storedReviews, picture, elements, architectureEvidence, improvements] = await Promise.all([
      orgByTenantId(this.prisma, tenantId, { name: true, slug: true }),
      // Every entry, retired included. `listAll` also returns deleted rows;
      // the presenter leaves those out, as the member's list does.
      this.store.listAll(tenantId),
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
      withTenant(this.prisma, tenantId, (tx) => syntheticIncidentIds(tx, tenantId, incidentIds)),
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
      lessons: details.map(toVaultLesson),
      resources,
      dependencies,
      incidents,
      improvements: improvements.filter((i) => !synthetic.has(i.sourceIncidentId)).map(toVaultImprovement),
    };
  }

  // ── the member surfaces (contracts/vault.md section 3) ─────────────────────

  async tree(slug: string, tenantId: string): Promise<VaultTreeResponse> {
    const snapshot = await this.vault(slug, tenantId, { ids: 'include' });
    return {
      generatedAt: snapshot.generatedAt,
      org: snapshot.org,
      pages: snapshot.files.map((f) => {
        const properties = isMarkdown(f.path) ? parseFrontmatter(f.content).properties : {};
        const word = (name: string): Record<string, string> => (typeof properties[name] === 'string' ? { [name]: properties[name] as string } : {});
        return { path: f.path, title: f.title, kind: f.kind, folder: folderOf(f.path), summary: f.summary, ...word('maturity'), ...word('lens'), ...word('status') };
      }),
      links: linksOf(snapshot.files),
    };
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
   * The vault as one zip, every file under `<slug>-second-brain/`, and ONE
   * audit record of who took it. The record is written after the archive is
   * built, so a failed build is not recorded as an export.
   */
  async archive(slug: string, tenantId: string, actorUserId: string): Promise<VaultArchive> {
    const snapshot = await this.vault(slug, tenantId, { ids: 'include' });
    const top = `${snapshot.org.slug}-second-brain`;
    const entries: Record<string, Uint8Array> = {};
    for (const file of snapshot.files) entries[`${top}/${file.path}`] = strToU8(file.content);
    // The generation time as every file's modification time: two downloads of
    // one render are the same bytes.
    const bytes = zipSync(entries, { level: 6, mtime: new Date(snapshot.generatedAt) });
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
