// graphLayout.ts — the topology widget's placement (feature 20260921-140000).
//
// Pure arithmetic, no React, no DOM, no dependency, no randomness. The card renders
// identically in a string-rendered test (this lib's Jest runs in node with
// `react-dom/server` and no jsdom) and in a browser, and identically on every reload.
//
// Why hand-written rather than a layout library: every visual widget on this canvas is
// hand-written SVG (the time series, the world map, the sparkline) and nothing in the
// workspace depends on d3, dagre, elkjs or anything like them. A general graph library
// brings a DOM-measuring, animation-driven runtime that the string-rendered test
// environment cannot execute at all, and what is actually needed here is a ranked
// placement of at most a couple of dozen nodes. The feature's research R6 records the
// evaluation.
//
// DETERMINISM IS A CONTRACT, not an accident:
//   - the traversal visits each level in node-id order, so the input array order never
//     changes the result;
//   - `depends_on` is NOT guaranteed acyclic, so the rank rule is stated: first reached
//     wins, and because levels are id-ordered that is itself deterministic;
//   - the barycentre pass runs a FIXED number of times rather than to convergence, so it
//     always terminates;
//   - every tie, everywhere, breaks on node id.
import type { GraphData, GraphEdge, GraphNode } from '@landfall/widget-catalog';

/**
 * How many nodes are DRAWN. The contract allows 120 and the builder sends at most that,
 * but a card whose flex basis is 340-460px cannot show 120 of anything: past roughly two
 * dozen the picture stops being readable and starts being a hairball. The rest are
 * counted, and the card says so and links to the full architecture map.
 */
export const GRAPH_RENDER_NODES = 24;

/** The width used when the card has not been measured yet (the world map's pattern). */
export const GRAPH_FALLBACK_WIDTH = 560;

export interface PlacedNode {
  node: GraphNode;
  /** Signed distance from the focus: negative upstream, positive downstream, 0 = focus. */
  rank: number;
  x: number;
  y: number;
}

export interface PlacedEdge {
  edge: GraphEdge;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface GraphLayout {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  /** Nodes the PAYLOAD already left out, plus any this layout dropped to fit the cap. */
  omitted: number;
}

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Signed breadth-first rank from the focus. Following an edge forwards (from → to) goes
 * downstream and ranks higher; following one backwards goes upstream and ranks lower.
 *
 * With no focus every node ranks 0 and the ordering step alone arranges them, which is
 * the honest answer to "these things are involved and nothing says which is central".
 */
export function rankNodes(nodes: GraphNode[], edges: GraphEdge[], focus?: string): Map<string, number> {
  const ranks = new Map<string, number>();
  const start = focus && nodes.some((n) => n.id === focus) ? focus : undefined;
  if (!start) {
    for (const n of nodes) ranks.set(n.id, 0);
    return ranks;
  }
  const out = new Map<string, string[]>();
  const inc = new Map<string, string[]>();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    if (!inc.has(e.to)) inc.set(e.to, []);
    (out.get(e.from) as string[]).push(e.to);
    (inc.get(e.to) as string[]).push(e.from);
  }
  ranks.set(start, 0);
  let level = [start];
  // A cycle is possible (`depends_on` is not guaranteed acyclic). FIRST REACHED WINS,
  // and each level is walked in id order, so the answer does not depend on input order.
  while (level.length) {
    const next: string[] = [];
    for (const id of [...level].sort()) {
      const rank = ranks.get(id) as number;
      for (const to of (out.get(id) ?? []).slice().sort()) {
        if (!ranks.has(to)) {
          ranks.set(to, rank + 1);
          next.push(to);
        }
      }
      for (const from of (inc.get(id) ?? []).slice().sort()) {
        if (!ranks.has(from)) {
          ranks.set(from, rank - 1);
          next.push(from);
        }
      }
    }
    level = next;
  }
  // A node the focus cannot reach is deliberately left ABSENT from this map rather than
  // given rank 0. It still gets drawn (placement reads a missing rank as 0, so it sits
  // in the focus's column, visually unattached, which is what it is), but absence is
  // what lets `selectVisible` rank it behind everything connected. Giving it rank 0
  // instead made it tie with the focus itself, and a big disconnected cluster could
  // then evict the focus from its own card. A test covers exactly that.
  return ranks;
}

/** Degree over the undirected graph, for choosing what to keep and how to order. */
function degrees(nodes: GraphNode[], edges: GraphEdge[]): Map<string, number> {
  const d = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (d.has(e.from)) d.set(e.from, (d.get(e.from) as number) + 1);
    if (d.has(e.to)) d.set(e.to, (d.get(e.to) as number) + 1);
  }
  return d;
}

/**
 * Which nodes are drawn when there are more than the cap: nearest the focus first, then
 * best connected, then by id. Keeping the nearest is the right rule for an incident —
 * the question is what is close to the failing thing, not what is most popular overall.
 */
export function selectVisible(nodes: GraphNode[], edges: GraphEdge[], ranks: Map<string, number>, cap: number, focus?: string): GraphNode[] {
  if (nodes.length <= cap) return [...nodes].sort(byId);
  const deg = degrees(nodes, edges);
  // A node with no rank is one the focus cannot reach. It sorts behind everything
  // connected, never ahead of it.
  const distance = (id: string): number => (id === focus ? -1 : ranks.has(id) ? Math.abs(ranks.get(id) as number) : Number.POSITIVE_INFINITY);
  return [...nodes]
    .sort((a, b) => {
      const ra = distance(a.id);
      const rb = distance(b.id);
      if (ra !== rb) return ra - rb;
      const da = deg.get(a.id) ?? 0;
      const db = deg.get(b.id) ?? 0;
      if (da !== db) return db - da;
      return byId(a, b);
    })
    .slice(0, cap)
    .sort(byId);
}

/**
 * Order the nodes within each rank so edges cross as little as possible: two barycentre
 * passes, down then up, each placing a node at the average position of its neighbours in
 * the adjacent rank. A FIXED pass count rather than iterating to convergence, so it
 * always terminates, and every tie breaks on id so the result is stable.
 */
export function orderWithinRanks(visible: GraphNode[], edges: GraphEdge[], ranks: Map<string, number>): Map<number, string[]> {
  const columns = new Map<number, string[]>();
  for (const n of [...visible].sort(byId)) {
    const r = ranks.get(n.id) ?? 0;
    if (!columns.has(r)) columns.set(r, []);
    (columns.get(r) as string[]).push(n.id);
  }
  const shown = new Set(visible.map((n) => n.id));
  const live = edges.filter((e) => shown.has(e.from) && shown.has(e.to));
  const rankKeys = [...columns.keys()].sort((a, b) => a - b);

  const pass = (keys: number[]): void => {
    for (const r of keys) {
      const col = columns.get(r) as string[];
      const positions = new Map<string, number>();
      for (const other of rankKeys) {
        if (other === r) continue;
        (columns.get(other) as string[]).forEach((id, i) => positions.set(id, i));
      }
      const bary = new Map<string, number>();
      for (const id of col) {
        const ns: number[] = [];
        for (const e of live) {
          if (e.from === id && positions.has(e.to)) ns.push(positions.get(e.to) as number);
          if (e.to === id && positions.has(e.from)) ns.push(positions.get(e.from) as number);
        }
        bary.set(id, ns.length ? ns.reduce((s, v) => s + v, 0) / ns.length : Number.POSITIVE_INFINITY);
      }
      col.sort((a, b) => {
        const d = (bary.get(a) as number) - (bary.get(b) as number);
        if (d !== 0 && Number.isFinite(d)) return d;
        // Infinity - Infinity is NaN, and an unconnected node keeps its id order.
        return a < b ? -1 : a > b ? 1 : 0;
      });
    }
  };
  pass(rankKeys);
  pass([...rankKeys].reverse());
  return columns;
}

/**
 * Place everything. Ranks become columns across the width; a rank's members spread down
 * the height. A pure function of its arguments and nothing else.
 */
export function layoutGraph(data: GraphData, width: number, height: number, cap: number = GRAPH_RENDER_NODES): GraphLayout {
  const w = Math.max(200, width);
  const h = Math.max(120, height);
  const nodes = data.nodes ?? [];
  const edges = data.edges ?? [];
  const ranks = rankNodes(nodes, edges, data.focus);
  const visible = selectVisible(nodes, edges, ranks, cap, data.focus);
  const columns = orderWithinRanks(visible, edges, ranks);
  const rankKeys = [...columns.keys()].sort((a, b) => a - b);

  const padX = 56;
  const padY = 28;
  const innerW = Math.max(1, w - padX * 2);
  const innerH = Math.max(1, h - padY * 2);
  const colX = (r: number): number => (rankKeys.length === 1 ? w / 2 : padX + (innerW * rankKeys.indexOf(r)) / (rankKeys.length - 1));

  const at = new Map<string, { x: number; y: number; rank: number }>();
  for (const r of rankKeys) {
    const col = columns.get(r) as string[];
    const x = colX(r);
    col.forEach((id, i) => {
      const y = col.length === 1 ? h / 2 : padY + (innerH * i) / (col.length - 1);
      at.set(id, { x, y, rank: r });
    });
  }

  const placed: PlacedNode[] = visible.map((node) => {
    const p = at.get(node.id) as { x: number; y: number; rank: number };
    return { node, rank: p.rank, x: p.x, y: p.y };
  });
  const placedEdges: PlacedEdge[] = edges
    .filter((e) => at.has(e.from) && at.has(e.to))
    .map((edge) => {
      const a = at.get(edge.from) as { x: number; y: number };
      const b = at.get(edge.to) as { x: number; y: number };
      return { edge, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    });

  return {
    nodes: placed,
    edges: placedEdges,
    // What the builder already left out, plus what did not fit here. Both are real and
    // the card states the total rather than silently truncating.
    omitted: (data.omitted ?? 0) + Math.max(0, nodes.length - visible.length),
  };
}
