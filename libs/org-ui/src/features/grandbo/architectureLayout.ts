// architectureLayout.ts: what the Architecture view draws and where (feature
// 20261002-second-brain-learning-cycle, User Story 4).
//
// Pure: no React, no DOM, no randomness, so the picture is the same in a
// string-rendered test, in a browser and on every reload. Two things live here.
//
//   selectPicture  decides WHAT is drawn. The filters narrow it, and past about
//                  forty resources it keeps the ones with the most evidence and
//                  their neighbours and counts the rest. A picture of everything
//                  is a hairball nobody can read.
//
//   layoutPicture  decides WHERE. Dependencies read left to right: a resource
//                  sits left of what it depends on. Layers come from the longest
//                  dependency chain; the order inside a layer is the topology
//                  widget's own crossing-reduction step (`orderWithinRanks`), so
//                  the two dependency graphs in the product are ordered alike.
//                  Resources with no known dependency sit in a grid underneath.
import { orderWithinRanks } from '@landfall/warroom-ui';
import type { ArchitecturePictureView, PictureEdge, PictureNode, PictureNodeType } from '../../api';
import { shorten } from './mindmap';

export const PICTURE_TYPES: readonly PictureNodeType[] = ['service', 'component', 'data_store', 'external_dependency'];

export const PICTURE_TYPE_LABEL: Record<PictureNodeType, string> = {
  service: 'Service',
  component: 'Component',
  data_store: 'Data store',
  external_dependency: 'External dependency',
};

/** A type the server sends that this page does not know still draws, as a component. */
export function pictureType(type: string): PictureNodeType {
  return (PICTURE_TYPES as readonly string[]).includes(type) ? (type as PictureNodeType) : 'component';
}

export const PICTURE = {
  /** Past this many resources the picture shows the best-evidenced ones and their neighbours. */
  cap: 40,
  /** A resource's box is as wide as its name needs, between these two. */
  minNodeWidth: 104,
  /** Width of one character of a 12.5px label, a little generous so capitals fit. */
  charWidth: 6.7,
  /** Room in a box left of the name (the type glyph) and right of it. */
  labelLeft: 28,
  labelRight: 12,
  /** Room for the incident count, when there is one. */
  countRoom: 22,
  nodeHeight: 36,
  columnGap: 60,
  rowGap: 12,
  padX: 14,
  padY: 14,
  /** A layer taller than this wraps into a second column beside it. */
  maxRows: 9,
  /** Room between the connected picture and the grid of unconnected resources. */
  looseGap: 44,
  /** A name is drawn in full up to this many characters, then shortened; the tooltip always has all of it. */
  maxChars: 28,
  /**
   * The picture shrinks to fit its box down to this scale and no further: past
   * it the labels stop being readable, so the box scrolls sideways instead.
   */
  minScale: 0.78,
} as const;

export interface PictureFilters {
  /** Empty means every type. */
  types: ReadonlySet<PictureNodeType>;
  /** Only what the brain assumed from incidents, with the resources those dependencies touch. */
  assumedOnly: boolean;
  query: string;
  /** Draw everything that matches, past the cap. */
  showAll: boolean;
}

export const NO_FILTERS: PictureFilters = { types: new Set(), assumedOnly: false, query: '', showAll: false };

export interface PictureSelection {
  nodes: PictureNode[];
  edges: PictureEdge[];
  /** Resources in the whole picture. */
  total: number;
  /** Resources the filters left. */
  matching: number;
  /** Matching resources not drawn because of the cap. */
  hidden: number;
}

/** Most evidence first: incidents, then quoted findings, then name. Every tie breaks on id. */
export function byEvidence(a: PictureNode, b: PictureNode): number {
  return b.incidentCount - a.incidentCount || b.evidenceCount - a.evidenceCount || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function selectPicture(picture: ArchitecturePictureView, filters: PictureFilters = NO_FILTERS, cap: number = PICTURE.cap): PictureSelection {
  const all = picture.nodes ?? [];
  const known = new Set(all.map((n) => n.id));
  // An edge naming a resource the picture does not hold is never drawn: inventing
  // an endpoint would draw a claim the data did not make.
  const allEdges = (picture.edges ?? []).filter((e) => known.has(e.from) && known.has(e.to));
  const q = filters.query.trim().toLowerCase();
  const touchedByAssumed = new Set<string>();
  for (const e of allEdges) {
    if (e.assumed) {
      touchedByAssumed.add(e.from);
      touchedByAssumed.add(e.to);
    }
  }
  const matched = all.filter((n) => {
    if (filters.types.size > 0 && !filters.types.has(pictureType(n.type))) return false;
    if (filters.assumedOnly && !n.assumed && !touchedByAssumed.has(n.id)) return false;
    if (q && !`${n.title} ${n.key}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const matchedIds = new Set(matched.map((n) => n.id));
  const edgesAmong = (ids: ReadonlySet<string>): PictureEdge[] =>
    allEdges.filter((e) => ids.has(e.from) && ids.has(e.to) && (!filters.assumedOnly || e.assumed));

  if (filters.showAll || matched.length <= cap) {
    return { nodes: [...matched].sort(byEvidence), edges: edgesAmong(matchedIds), total: all.length, matching: matched.length, hidden: 0 };
  }

  // Too many to read at once. Take resources in order of evidence, each with its
  // neighbours, until the picture is full: what the brain knows best, in context.
  const neighbours = new Map<string, Set<string>>();
  for (const e of edgesAmong(matchedIds)) {
    if (!neighbours.has(e.from)) neighbours.set(e.from, new Set());
    if (!neighbours.has(e.to)) neighbours.set(e.to, new Set());
    (neighbours.get(e.from) as Set<string>).add(e.to);
    (neighbours.get(e.to) as Set<string>).add(e.from);
  }
  const byId = new Map(matched.map((n) => [n.id, n]));
  const kept = new Set<string>();
  for (const seed of [...matched].sort(byEvidence)) {
    if (kept.size >= cap) break;
    kept.add(seed.id);
    const around = [...(neighbours.get(seed.id) ?? [])]
      .filter((id) => !kept.has(id))
      .map((id) => byId.get(id) as PictureNode)
      .sort(byEvidence);
    for (const n of around) {
      if (kept.size >= cap) break;
      kept.add(n.id);
    }
  }
  const nodes = matched.filter((n) => kept.has(n.id)).sort(byEvidence);
  return { nodes, edges: edgesAmong(kept), total: all.length, matching: matched.length, hidden: matched.length - nodes.length };
}

// ── Layout ───────────────────────────────────────────────────────────────────

export interface PlacedPictureNode {
  node: PictureNode;
  /** Centre of the box. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The title as drawn (shortened to fit). */
  text: string;
  /** False for a resource with no dependency drawn: it sits in the grid underneath. */
  connected: boolean;
}

export interface PlacedPictureEdge {
  edge: PictureEdge;
  /** SVG path from the dependent resource to what it depends on; the arrowhead goes at the end. */
  path: string;
  /** Where a label for this edge sits. */
  labelX: number;
  labelY: number;
}

export interface PictureLayout {
  nodes: PlacedPictureNode[];
  edges: PlacedPictureEdge[];
  width: number;
  height: number;
  /** Top of the grid of unconnected resources, when there is one and there is a connected picture above it. */
  looseTop: number | null;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Layer by longest dependency chain: a resource sits at least one layer right
 * of everything that depends on it, so a chain starts on the left with the
 * resource nothing else depends on. `depends_on` is not guaranteed acyclic, so
 * when only a cycle is left the lowest id in it is placed first and the walk
 * continues. Every choice breaks ties on id.
 */
export function layerNodes(ids: readonly string[], edges: ReadonlyArray<{ from: string; to: string }>): Map<string, number> {
  const rank = new Map<string, number>();
  const out = new Map<string, string[]>();
  const waiting = new Map<string, number>();
  for (const id of ids) {
    out.set(id, []);
    waiting.set(id, 0);
  }
  for (const e of edges) {
    if (!out.has(e.from) || !waiting.has(e.to) || e.from === e.to) continue;
    (out.get(e.from) as string[]).push(e.to);
    waiting.set(e.to, (waiting.get(e.to) as number) + 1);
  }
  const left = new Set(ids);
  let ready = [...ids].filter((id) => waiting.get(id) === 0).sort(cmp);
  while (left.size > 0) {
    if (ready.length === 0) {
      // Only cycles remain. Start the lowest id; what points at it from inside the cycle becomes a back edge.
      const start = [...left].sort(cmp)[0];
      waiting.set(start, 0);
      ready = [start];
    }
    const next: string[] = [];
    for (const id of ready) {
      if (!left.has(id)) continue;
      left.delete(id);
      const r = rank.get(id) ?? 0;
      rank.set(id, r);
      for (const to of [...(out.get(id) as string[])].sort(cmp)) {
        if (!left.has(to)) continue;
        rank.set(to, Math.max(rank.get(to) ?? 0, r + 1));
        const w = (waiting.get(to) as number) - 1;
        waiting.set(to, w);
        if (w === 0) next.push(to);
      }
    }
    ready = next.sort(cmp);
  }
  return rank;
}

const r1 = (v: number): string => v.toFixed(1);
const LABEL_LIFT = 10;

function edgePath(from: PlacedPictureNode, to: PlacedPictureNode): { path: string; labelX: number; labelY: number } {
  const sx = from.x + from.width / 2;
  const sy = from.y;
  if (to.x - to.width / 2 > sx) {
    // The usual case: left to right, out of the right side and into the left side.
    const tx = to.x - to.width / 2;
    const bend = Math.max(24, (tx - sx) / 2);
    return {
      path: `M${r1(sx)} ${r1(sy)} C${r1(sx + bend)} ${r1(sy)} ${r1(tx - bend)} ${r1(to.y)} ${r1(tx)} ${r1(to.y)}`,
      // Just above the middle of the line, so the words never sit on the arrow.
      labelX: (sx + tx) / 2,
      labelY: (sy + to.y) / 2 - LABEL_LIFT,
    };
  }
  // The target is in the same column or to the left (a cycle, or a wrapped layer):
  // loop out to the right and come back into the target's right side.
  const tx = to.x + to.width / 2;
  const reach = Math.max(sx, tx) + PICTURE.columnGap * 0.45;
  return {
    path: `M${r1(sx)} ${r1(sy)} C${r1(reach)} ${r1(sy)} ${r1(reach)} ${r1(to.y)} ${r1(tx)} ${r1(to.y)}`,
    labelX: reach - 8,
    labelY: (sy + to.y) / 2 - LABEL_LIFT,
  };
}

/** True when an edge has to loop back: its target is not in a column to the right. */
function loopsBack(from: PlacedPictureNode, to: PlacedPictureNode): boolean {
  return to.x - to.width / 2 <= from.x + from.width / 2;
}

/** The name as drawn, and the box it needs. */
export function nodeBox(node: PictureNode): { text: string; width: number } {
  const P = PICTURE;
  const text = shorten(node.title, P.maxChars);
  const width = Math.ceil(P.labelLeft + text.length * P.charWidth + (node.incidentCount > 0 ? P.countRoom : 0) + P.labelRight);
  return { text, width: Math.max(P.minNodeWidth, width) };
}

export function layoutPicture(nodes: readonly PictureNode[], edges: readonly PictureEdge[]): PictureLayout {
  const P = PICTURE;
  const ids = new Set(nodes.map((n) => n.id));
  const live = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const linked = new Set<string>();
  for (const e of live) {
    linked.add(e.from);
    linked.add(e.to);
  }
  const connected = nodes.filter((n) => linked.has(n.id));
  const loose = nodes.filter((n) => !linked.has(n.id)).sort((a, b) => a.title.localeCompare(b.title) || cmp(a.id, b.id));

  const ranks = layerNodes(connected.map((n) => n.id).sort(cmp), live);
  const ordered = orderWithinRanks(
    connected.map((n) => ({ id: n.id, label: n.title })),
    live.map((e) => ({ from: e.from, to: e.to })),
    ranks,
  );
  // A tall layer wraps into columns of at most `maxRows`, side by side.
  const columns: string[][] = [];
  for (const rank of [...ordered.keys()].sort((a, b) => a - b)) {
    const layer = ordered.get(rank) as string[];
    for (let i = 0; i < layer.length; i += P.maxRows) columns.push(layer.slice(i, i + P.maxRows));
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const boxes = new Map(nodes.map((n) => [n.id, nodeBox(n)]));
  const box = (id: string): { text: string; width: number } => boxes.get(id) as { text: string; width: number };
  // Every box in a column takes the width of the column's longest name, so a
  // column reads as a tidy stack and its arrows start and end on one line.
  const columnWidths = columns.map((column) => column.reduce<number>((w, id) => Math.max(w, box(id).width), P.minNodeWidth));
  const columnLeft: number[] = [];
  let cursor = P.padX;
  for (const w of columnWidths) {
    columnLeft.push(cursor);
    cursor += w + P.columnGap;
  }
  const connectedWidth = columns.length > 0 ? cursor - P.columnGap - P.padX : 0;

  const rowStep = P.nodeHeight + P.rowGap;
  const tallest = columns.reduce((m, c) => Math.max(m, c.length), 0);
  const connectedHeight = tallest > 0 ? tallest * rowStep - P.rowGap : 0;

  const placed = new Map<string, PlacedPictureNode>();
  columns.forEach((column, c) => {
    const width = columnWidths[c];
    const x = columnLeft[c] + width / 2;
    const top = P.padY + (connectedHeight - (column.length * rowStep - P.rowGap)) / 2;
    column.forEach((id, i) => {
      placed.set(id, { node: byId.get(id) as PictureNode, x, y: top + i * rowStep + P.nodeHeight / 2, width, height: P.nodeHeight, text: box(id).text, connected: true });
    });
  });

  // Unconnected resources: a grid of equal cells under the picture, as many to a
  // row as fit under it (or up to four when there is no picture above).
  const cell = loose.reduce<number>((w, n) => Math.max(w, box(n.id).width), P.minNodeWidth);
  const cellStep = cell + P.columnGap;
  const looseColumns =
    loose.length === 0 ? 0 : columns.length > 0 ? Math.max(1, Math.min(loose.length, Math.floor((connectedWidth + P.columnGap) / cellStep))) : Math.min(4, loose.length);
  const looseWidth = looseColumns > 0 ? looseColumns * cellStep - P.columnGap : 0;
  const baseWidth = P.padX * 2 + Math.max(connectedWidth, looseWidth, P.minNodeWidth);

  const looseTop = loose.length > 0 && columns.length > 0 ? P.padY + connectedHeight + P.looseGap : null;
  const looseStart = looseTop ?? P.padY;
  loose.forEach((node, i) => {
    const col = i % looseColumns;
    const row = Math.floor(i / looseColumns);
    placed.set(node.id, {
      node,
      x: P.padX + col * cellStep + cell / 2,
      y: looseStart + row * rowStep + P.nodeHeight / 2,
      width: cell,
      height: P.nodeHeight,
      text: box(node.id).text,
      connected: false,
    });
  });
  const looseRows = looseColumns > 0 ? Math.ceil(loose.length / looseColumns) : 0;
  const looseHeight = looseRows > 0 ? looseRows * rowStep - P.rowGap : 0;
  const height = loose.length === 0 ? P.padY * 2 + connectedHeight : looseStart + looseHeight + P.padY;

  const ends = (edge: PictureEdge): [PlacedPictureNode, PlacedPictureNode] => [placed.get(edge.from) as PlacedPictureNode, placed.get(edge.to) as PlacedPictureNode];
  const placedEdges: PlacedPictureEdge[] = live.map((edge) => ({ edge, ...edgePath(...ends(edge)) })).sort((a, b) => cmp(a.edge.id, b.edge.id));
  // Room on the right only when some edge loops back (a cycle, or a wrapped layer).
  const width = baseWidth + (live.some((edge) => loopsBack(...ends(edge))) ? P.columnGap * 0.5 : 0);

  return {
    // Reading order for the keyboard: column by column, top to bottom, then the grid.
    nodes: [...placed.values()].sort((a, b) => Number(b.connected) - Number(a.connected) || a.x - b.x || a.y - b.y),
    edges: placedEdges,
    width: Math.round(width),
    height: Math.round(height),
    looseTop,
  };
}
