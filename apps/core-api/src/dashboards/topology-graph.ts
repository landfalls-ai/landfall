// topology-graph.ts — feature 20260921-140000. Turns the organisation's architecture
// map into the `graph` widget's payload, centred on one entity.
//
// Pure: it takes elements and relationships and returns a payload. The caller does the
// reading, so this is testable without a database and cannot accidentally widen a query.
//
// Two things this file exists to get right, both from the feature's design review:
//
// 1. TRUST IS CARRIED, NOT DROPPED. The architecture map is extracted by a model from
//    documents somebody uploaded, and the store read filters only on `status: 'active'`.
//    A relationship the model inferred from a PDF and a relationship a person confirmed
//    are the same row apart from two fields. Flattening them would put a guess on a
//    war-room card during an incident with nothing to distinguish it from a fact.
// 2. THE CAP IS APPLIED HERE. Nothing in the architecture-map stack has one:
//    `listActiveElements` is an unbounded `findMany` and the ingest consumer iterates an
//    extraction unbounded, while that feature's own spec anticipates a several-hundred
//    page document as input. Every other widget type has a cap; this gives it one, and
//    states what it left out rather than truncating silently.
import { entityKey, type EntityRef } from '@landfall/contracts';
import { WIDGET_LIMITS, type GraphData, type GraphEdge, type GraphNode, type GraphTrust } from '@landfall/widget-catalog';
import type { ArchitectureElement, ArchitectureRelationship } from '@landfall/architecture-map';

/** How many nodes the payload may carry. The renderer caps again, lower, for legibility. */
export const TOPOLOGY_NODE_CAP = Math.min(60, WIDGET_LIMITS.MAX_GRAPH_NODES);

/**
 * An element's own confidence and human-corrected flag as the widget's `trust`.
 * `humanCorrected` beats confidence: a person looked at it.
 */
export function trustOf(el: { confidence: string; humanCorrected: boolean }): GraphTrust {
  if (el.humanCorrected) return 'confirmed';
  return el.confidence === 'established' ? 'established' : 'inferred';
}

/** The entity an architecture element stands for, using the phase-3 vocabulary. */
export function entityForElement(el: ArchitectureElement): EntityRef {
  const kind = el.elementType === 'data_store' ? 'database' : el.elementType === 'external_dependency' ? 'external_dependency' : 'service';
  return { kind, id: el.elementKey, ...(el.title && el.title !== el.elementKey ? { label: el.title } : {}) };
}

export interface BuildTopologyInput {
  elements: ArchitectureElement[];
  relationships: ArchitectureRelationship[];
  /** The canonical entity key the card is about. */
  focusKey: string;
  cap?: number;
}

export interface BuildTopologyResult {
  data: GraphData;
  /** The element the focus matched, if any: the caller uses it for the card's title. */
  focusElement: ArchitectureElement | null;
}

/**
 * Build the payload. Nodes are kept by distance from the focus, so what a responder
 * sees first is what is nearest the failing thing rather than what is most connected
 * overall.
 *
 * A subject that matches no element yields NO graph, and the caller refuses the build
 * with that reason. The first version substituted the whole (capped) map instead, which
 * was wrong twice over: the card's title would name a thing that is not in the picture,
 * and it gave any agent a way to put the organisation's entire architecture map on an
 * incident canvas by naming an entity that does not exist. Raised by the automated
 * review on PR #2266.
 */
export function buildTopologyGraph({ elements, relationships, focusKey, cap = TOPOLOGY_NODE_CAP }: BuildTopologyInput): BuildTopologyResult {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const focusElement = elements.find((e) => entityKey(entityForElement(e)) === focusKey) ?? null;
  if (!focusElement) return { data: { nodes: [], edges: [] }, focusElement: null };

  // Adjacency over the ids the relationships actually name, so a relationship pointing
  // at an element that is gone cannot produce a dangling edge (the widget contract
  // rejects those, and rightly).
  const live = relationships.filter((r) => byId.has(r.fromElementId) && byId.has(r.toElementId));
  const neighbours = new Map<string, Set<string>>();
  for (const r of live) {
    if (!neighbours.has(r.fromElementId)) neighbours.set(r.fromElementId, new Set());
    if (!neighbours.has(r.toElementId)) neighbours.set(r.toElementId, new Set());
    (neighbours.get(r.fromElementId) as Set<string>).add(r.toElementId);
    (neighbours.get(r.toElementId) as Set<string>).add(r.fromElementId);
  }

  // Breadth-first from the focus, visiting each level in id order so the selection is
  // deterministic; without a focus, every element in id order.
  const ordered: ArchitectureElement[] = [focusElement];
  const seen = new Set<string>([focusElement.id]);
  let level = [focusElement.id];
  while (level.length && ordered.length < cap) {
    const next: string[] = [];
    for (const id of [...level].sort()) {
      for (const n of [...(neighbours.get(id) ?? [])].sort()) {
        if (seen.has(n)) continue;
        seen.add(n);
        next.push(n);
        const el = byId.get(n);
        if (el && ordered.length < cap) ordered.push(el);
      }
    }
    level = next;
  }

  const kept = new Set(ordered.map((e) => e.id));
  const nodes: GraphNode[] = ordered.map((el) => {
    const entity = entityForElement(el);
    return {
      id: el.id,
      label: el.title || el.elementKey,
      entity,
      trust: trustOf(el),
      ...(el.summary ? { detail: el.summary } : {}),
    };
  });
  const edges: GraphEdge[] = live
    .filter((r) => kept.has(r.fromElementId) && kept.has(r.toElementId))
    .slice(0, WIDGET_LIMITS.MAX_GRAPH_EDGES)
    .map((r) => ({ from: r.fromElementId, to: r.toElementId, kind: r.relationshipType, trust: trustOf(r), direction: 'forward' as const }));

  const anyInferred = nodes.some((n) => n.trust === 'inferred') || edges.some((e) => e.trust === 'inferred');
  return {
    data: {
      nodes,
      edges,
      focus: focusElement.id,
      // What is NOT drawn: everything in the map this card left out, which includes
      // elements the focus cannot reach at all. Stated rather than silently dropped.
      omitted: Math.max(0, elements.length - nodes.length),
      ...(anyInferred ? { legend: 'Dashed links were inferred from architecture documents and have not been confirmed.' } : {}),
    },
    focusElement,
  };
}
