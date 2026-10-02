// localGraph.ts: where the Wiki view's local graph puts things (feature
// 20261002-second-brain-vault, User Story 3). Pure, like `mindmap.ts`: the
// component draws what this returns and nothing else.
//
// The page sits in the centre and its direct neighbours stand in two columns
// around it, on the two sides of an ellipse, so every label has a line of its
// own and reads outwards. The rail the graph lives in is narrow; a ring of
// labelled nodes there would overlap by the sixth one.
import { shorten } from '../mindmap';
import { GRAPH_KIND_ORDER, graphKind, type GraphKind, type WikiNeighbour } from './vaultModel';

/** More neighbours than this are counted, not drawn. */
export const GRAPH_CAP = 24;

export const GRAPH = {
  width: 270,
  /** How far the two columns stand from the centre at its height. */
  rx: 36,
  row: 22,
  /** Room for a label beside a node. */
  labelChars: 14,
  /** The centre's name is written under the drawing, where no column reaches. */
  centreChars: 34,
  /** The band under the columns that holds it. */
  captionBand: 22,
  nodeRadius: 5.5,
  centreRadius: 8,
} as const;

export interface PlacedNeighbour extends WikiNeighbour {
  x: number;
  y: number;
  side: 'left' | 'right';
  kind: GraphKind;
  /** The title as drawn, shortened to fit beside the node. */
  label: string;
}

export interface LocalGraphLayout {
  width: number;
  height: number;
  /** The viewBox: the centre is at (0, 0). */
  viewBox: string;
  centreLabel: string;
  /** Where the centre's name is written: centred, under the columns. */
  captionY: number;
  nodes: PlacedNeighbour[];
  /** Neighbours left out because there are more than the cap. */
  hidden: number;
  /** The kinds present, in legend order. */
  kinds: GraphKind[];
}

/**
 * Places up to `cap` neighbours. They arrive grouped by kind; the first half
 * takes the right column and the rest the left, so a kind stays together.
 */
export function layoutLocalGraph(centreTitle: string, neighbours: readonly WikiNeighbour[], cap: number = GRAPH_CAP): LocalGraphLayout {
  const shown = neighbours.slice(0, cap);
  const right = shown.slice(0, Math.ceil(shown.length / 2));
  const left = shown.slice(right.length);
  const rows = Math.max(right.length, left.length, 1);
  const half = Math.max(40, ((rows - 1) / 2) * GRAPH.row + 20);
  // The ellipse is taller than the columns, so the first and last node still stand clear of the centre line.
  const ry = half + 34;
  const place = (list: readonly WikiNeighbour[], side: 'left' | 'right'): PlacedNeighbour[] =>
    list.map((n, i) => {
      const y = (i - (list.length - 1) / 2) * GRAPH.row;
      const x = GRAPH.rx * Math.sqrt(Math.max(0, 1 - (y / ry) ** 2));
      return {
        ...n,
        x: Number((side === 'right' ? x : -x).toFixed(1)),
        y: Number(y.toFixed(1)),
        side,
        kind: graphKind(n.page.kind),
        label: shorten(n.page.title, GRAPH.labelChars),
      };
    });
  const nodes = [...place(right, 'right'), ...place(left, 'left')];
  const height = Math.round(half * 2 + GRAPH.captionBand);
  const present = new Set(nodes.map((n) => n.kind));
  return {
    width: GRAPH.width,
    height,
    viewBox: `${-GRAPH.width / 2} ${-half} ${GRAPH.width} ${height}`,
    centreLabel: shorten(centreTitle, GRAPH.centreChars),
    captionY: Number((half + GRAPH.captionBand / 2).toFixed(1)),
    nodes,
    hidden: Math.max(0, neighbours.length - shown.length),
    kinds: GRAPH_KIND_ORDER.filter((k) => present.has(k)),
  };
}
