// WikiLocalGraph: the page in the centre and its direct neighbours around it
// (feature 20261002-second-brain-vault, User Story 3). WHERE things go comes
// from `localGraph.ts` (pure, tested). This file is the SVG: each neighbour is
// a real link, so it opens with a click or Enter and can be opened in a new
// tab, and the legend says what the colours mean.
import React from 'react';
import { GRAPH, layoutLocalGraph } from './localGraph';
import { DIRECTION_WORDS, GRAPH_KIND_LABEL, kindLabel, type WikiNeighbour } from './vaultModel';

export interface WikiLocalGraphProps {
  title: string;
  neighbours: readonly WikiNeighbour[];
  hrefFor: (path: string) => string;
  onOpen: (path: string, event: React.MouseEvent) => void;
}

export function WikiLocalGraph({ title, neighbours, hrefFor, onOpen }: WikiLocalGraphProps): React.ReactElement {
  if (neighbours.length === 0) {
    return <p className="sb-note">No other page links to or from this one yet.</p>;
  }
  const layout = layoutLocalGraph(title, neighbours);
  return (
    <div className="wk-graph" data-testid="wiki-graph">
      <svg className="wk-graph-svg" viewBox={layout.viewBox} role="group" aria-label={`Local graph: ${title} and ${neighbours.length} linked ${neighbours.length === 1 ? 'page' : 'pages'}`}>
        <g aria-hidden="true">
          {layout.nodes.map((n) => (
            <line key={n.page.path} className="wk-graph-edge" x1={0} y1={0} x2={n.x} y2={n.y} />
          ))}
        </g>
        {layout.nodes.map((n) => (
          <a
            key={n.page.path}
            className={`wk-graph-node wk-graph-node--${n.kind}`}
            href={hrefFor(n.page.path)}
            data-wiki-path={n.page.path}
            aria-label={`${n.page.title}. ${kindLabel(n.page.kind)}. ${DIRECTION_WORDS[n.direction]}`}
            onClick={(e) => onOpen(n.page.path, e)}
          >
            <title>{`${n.page.title} (${kindLabel(n.page.kind).toLowerCase()})`}</title>
            {/* A wider invisible target, so a small dot is easy to hit. */}
            <rect className="wk-graph-hit" x={n.side === 'right' ? n.x - 9 : n.x - 9 - GRAPH.labelChars * 6.2} y={n.y - GRAPH.row / 2} width={18 + GRAPH.labelChars * 6.2} height={GRAPH.row} rx={6} />
            <circle className="wk-graph-dot" cx={n.x} cy={n.y} r={GRAPH.nodeRadius} />
            <text className="wk-graph-label" x={n.side === 'right' ? n.x + 10 : n.x - 10} y={n.y} dominantBaseline="central" textAnchor={n.side === 'right' ? 'start' : 'end'}>
              {n.label}
            </text>
          </a>
        ))}
        <g className="wk-graph-centre" aria-hidden="true">
          <circle cx={0} cy={0} r={GRAPH.centreRadius} />
          <text x={0} y={layout.captionY} dominantBaseline="central" textAnchor="middle">
            {layout.centreLabel}
          </text>
        </g>
      </svg>
      {layout.hidden > 0 && (
        <p className="sb-note" data-testid="wiki-graph-more">
          and {layout.hidden} more. The lists above name every linked page.
        </p>
      )}
      <ul className="wk-graph-legend" aria-label="What the colours mean">
        <li>
          <span className="wk-graph-key wk-graph-key--centre" aria-hidden="true" />
          This page
        </li>
        {layout.kinds.map((kind) => (
          <li key={kind}>
            <span className={`wk-graph-key wk-graph-key--${kind}`} aria-hidden="true" />
            {GRAPH_KIND_LABEL[kind]}
          </li>
        ))}
      </ul>
    </div>
  );
}
