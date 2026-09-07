// zep-mapping.ts — the pure Landfall ↔ Zep Cloud mapping (pluggable-core T073,
// research.md R15, contracts/phase-2-ports.md "Zep mapping"). No SDK calls
// here: everything is a function over the SDK's own response shapes
// (`@getzep/zep-cloud@3.28.0` `Zep.Episode`, `Zep.EntityEdge`,
// `Zep.GraphSearchResults`), so it is unit-tested on a recorded fixture
// (fixtures/graph-search.json) without a key.
//
// Model: one Zep graph per tenant (`landfall-<tenantId>`). Every memory entry
// is a JSON episode (`graph.add({ type: 'json' })`) whose data is a
// `ZepEntryDocument`; every state change (revise, conflict, downgrade,
// correct, delete) appends a NEW episode carrying the whole current entry at
// its new revision — Zep episodes are append-only, which matches Landfall's
// own event-sourced memory. Reads FOLD the graph's episodes to the latest
// revision per entry id. Retrieval is `graph.search({ scope: 'edges' })`:
// each returned fact edge names the episodes it was extracted from, which
// map back to entries here, and its `validAt`/`invalidAt` become the port's
// validity window (`temporal: true`).
import type { Zep } from '@getzep/zep-cloud';
import type { MemoryEntry, RankedEntry, SourceClaimRef } from '@landfall/org-memory';

export const ZEP_GRAPH_PREFIX = 'landfall-';
/** Discriminator on every episode Landfall writes, so foreign episodes in the
 * same graph (none are expected) are ignored rather than misread. */
export const ZEP_DOCUMENT_KIND = 'landfall.memory.entry';

/** What one Landfall episode's JSON `data` holds. */
export interface ZepEntryDocument {
  kind: typeof ZEP_DOCUMENT_KIND;
  entry: MemoryEntry;
  /** Server-side only, never surfaced on `MemoryEntry` (research.md R13). */
  createdByUserId?: string;
  /** Every source claim this entry's content has rested on (D6). */
  sourceClaimRefs: SourceClaimRef[];
}

/** One entry as folded from its episodes. */
export interface FoldedEntry {
  entry: MemoryEntry;
  createdByUserId?: string;
  sourceClaimRefs: SourceClaimRef[];
  /** Every episode uuid that carried this entry (any revision), for edge → entry mapping. */
  episodeUuids: string[];
}

export function graphIdFor(tenantId: string): string {
  return `${ZEP_GRAPH_PREFIX}${tenantId}`;
}

/** The `graph.add` request body for one entry state (contracts/phase-2-ports.md). */
export function entryToEpisode(
  graphId: string,
  document: ZepEntryDocument,
): Zep.AddDataRequest {
  return {
    graphId,
    type: 'json',
    data: JSON.stringify(document),
    // The entry's validity starts when Landfall first learned it, not when
    // this episode happened to be ingested.
    createdAt: document.entry.createdAt,
    sourceDescription: `landfall org-memory entry ${document.entry.id} rev ${document.entry.revision}`,
  };
}

function isSourceClaimRef(v: unknown): v is SourceClaimRef {
  return typeof v === 'object' && v !== null && typeof (v as SourceClaimRef).incidentId === 'string' && typeof (v as SourceClaimRef).seq === 'number';
}

/** Parse one episode's content; `null` for anything Landfall did not write. */
export function parseEpisode(episode: Pick<Zep.Episode, 'content' | 'uuid'>): { uuid: string; document: ZepEntryDocument } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(episode.content);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const doc = parsed as Partial<ZepEntryDocument>;
  if (doc.kind !== ZEP_DOCUMENT_KIND || typeof doc.entry !== 'object' || doc.entry === null) return null;
  const entry = doc.entry as Partial<MemoryEntry>;
  if (typeof entry.id !== 'string' || typeof entry.revision !== 'number' || typeof entry.status !== 'string') return null;
  return {
    uuid: episode.uuid,
    document: {
      kind: ZEP_DOCUMENT_KIND,
      entry: entry as MemoryEntry,
      ...(typeof doc.createdByUserId === 'string' ? { createdByUserId: doc.createdByUserId } : {}),
      sourceClaimRefs: Array.isArray(doc.sourceClaimRefs) ? doc.sourceClaimRefs.filter(isSourceClaimRef) : [],
    },
  };
}

/**
 * Fold a graph's episodes to the latest revision per entry. Ties on revision
 * (a retried write) resolve to the later `updatedAt`; every episode uuid that
 * ever carried the entry is retained so a fact edge extracted from an older
 * revision still maps back to it.
 */
export function foldEpisodes(episodes: ReadonlyArray<Pick<Zep.Episode, 'content' | 'uuid'>>): Map<string, FoldedEntry> {
  const out = new Map<string, FoldedEntry>();
  for (const episode of episodes) {
    const parsed = parseEpisode(episode);
    if (!parsed) continue;
    const { entry, createdByUserId, sourceClaimRefs } = parsed.document;
    const current = out.get(entry.id);
    if (!current) {
      out.set(entry.id, { entry, ...(createdByUserId ? { createdByUserId } : {}), sourceClaimRefs, episodeUuids: [parsed.uuid] });
      continue;
    }
    current.episodeUuids.push(parsed.uuid);
    const newer = entry.revision > current.entry.revision || (entry.revision === current.entry.revision && entry.updatedAt > current.entry.updatedAt);
    if (newer) {
      current.entry = entry;
      current.sourceClaimRefs = sourceClaimRefs;
      if (createdByUserId) current.createdByUserId = createdByUserId;
    }
  }
  return out;
}

/**
 * `graph.search({ scope: 'edges' })` results → ranked ACTIVE entries. Edges
 * come back best-first; each names the episodes it was extracted from, which
 * the fold maps back to entries. An entry reached by several edges keeps its
 * best (first) edge. `validAt`/`invalidAt` are Zep's temporal model
 * (contracts/phase-2-ports.md: `validFrom = valid_at`, `validTo =
 * invalid_at`); an edge with no `validAt` falls back to the entry's own
 * `createdAt`, so a temporal backend always reports a window.
 */
export function edgesToRanked(
  results: Pick<Zep.GraphSearchResults, 'edges'>,
  folded: ReadonlyMap<string, FoldedEntry>,
  limit: number,
): RankedEntry[] {
  const byEpisode = new Map<string, FoldedEntry>();
  for (const f of folded.values()) for (const uuid of f.episodeUuids) byEpisode.set(uuid, f);

  const seen = new Set<string>();
  const out: RankedEntry[] = [];
  const edges = results.edges ?? [];
  for (let i = 0; i < edges.length && out.length < limit; i++) {
    const edge = edges[i];
    for (const uuid of edge.episodes ?? []) {
      const f = byEpisode.get(uuid);
      if (!f || f.entry.status !== 'active' || seen.has(f.entry.id)) continue;
      seen.add(f.entry.id);
      out.push({
        entry: f.entry,
        score: typeof edge.score === 'number' ? edge.score : 1 / (i + 1),
        lexical: false,
        vector: true,
        validFrom: edge.validAt ?? f.entry.createdAt,
        ...(edge.invalidAt ? { validTo: edge.invalidAt } : {}),
      });
      if (out.length >= limit) break;
    }
  }
  return out;
}
