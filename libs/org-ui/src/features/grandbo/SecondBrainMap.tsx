// SecondBrainMap: the company second brain drawn as a mind map (operator,
// 2026-10-02). One node sits at the centre; the next two levels fan out around
// it. Clicking a node makes it the centre, so a person drills from "what kinds of
// things do we know about" to one service to one thought, and from a thought
// sideways to the incidents it came from and the thoughts it is related to.
//
// Everything about WHAT is drawn and WHERE comes from `mindmap.ts` (pure, tested).
// This file is the SVG and the interaction: focus, paging, selection, keyboard.
import React from 'react';
import { orgHost } from '../../host';
import type { GrandboEntry } from '../../api';
import { MATURITY_LABEL } from './belief';
import { ROOT_ID, findNode, layoutMindMap, linkPath, pageCount, pathTo, type MapNode, type PlacedNode } from './mindmap';

function nodeTitle(node: MapNode): string {
  if (node.kind === 'more') return node.label;
  if (node.kind === 'incident') return `Open ${node.label}`;
  if (node.kind === 'thought') {
    if (!node.entry) return node.label;
    // The title leads, then how far the brain trusts the thought, then what it says.
    const trust = node.maturity ? ` ${MATURITY_LABEL[node.maturity]}${node.contested ? ', contested' : ''}.` : '';
    return `${node.entry.title}.${trust} ${node.entry.summary}`;
  }
  return `${node.label}: ${node.count} thought${node.count === 1 ? '' : 's'}`;
}

function nodeClass(p: PlacedNode, selectedEntryId: string | null): string {
  const classes = ['sb-node', `sb-node--${p.node.kind}`, `sb-node--ring${p.ring}`];
  if (p.node.category) classes.push(`sb-node--cat-${p.node.category}`);
  if (p.node.kind === 'thought' && p.node.entry) {
    if (p.node.entry.status !== 'active') classes.push(`sb-node--${p.node.entry.status}`);
    if (p.node.maturity) classes.push(`sb-node--m-${p.node.maturity}`);
    if (p.node.contested) classes.push('sb-node--contested');
    if (p.node.entry.id === selectedEntryId) classes.push('sb-node--selected');
  }
  return classes.join(' ');
}

export interface SecondBrainMapProps {
  slug: string;
  root: MapNode;
  focusId: string;
  onFocus: (id: string) => void;
  selectedEntryId: string | null;
  onSelect: (entry: GrandboEntry | null) => void;
}

export function SecondBrainMap({ slug, root, focusId, onFocus, selectedEntryId, onSelect }: SecondBrainMapProps): React.ReactElement {
  const focus = findNode(root, focusId) ?? root;
  const [page, setPage] = React.useState(0);
  // A new focus starts on its first page.
  React.useEffect(() => setPage(0), [focus.id]);

  // On a narrow screen the map keeps a readable size and scrolls inside its own
  // box. The focus is always drawn at the centre, so the box starts centred on
  // it: before this a phone opened the map on its empty left edge.
  const scrollRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = scrollRef.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [focus.id]);

  const layout = React.useMemo(() => layoutMindMap(focus, page), [focus, page]);
  const trail = pathTo(root, focus.id);
  const byId = new Map(layout.nodes.map((p) => [p.node.id, p]));
  const pages = pageCount(focus);

  const activate = (p: PlacedNode): void => {
    const node = p.node;
    if (node.kind === 'more') {
      if (node.targetId === focus.id) setPage((n) => n + 1);
      else if (node.targetId) onFocus(node.targetId);
      return;
    }
    if (node.kind === 'incident' && node.incidentId) {
      const host = orgHost();
      host.navigate(host.href.warroom(slug, node.incidentId));
      return;
    }
    if (p.ring === 0) {
      // The centre is the way back up.
      const parent = trail[trail.length - 2];
      if (parent) onFocus(parent.id);
      return;
    }
    if (node.kind === 'thought') {
      onSelect(node.entry ?? null);
      onFocus(node.targetId ?? node.id);
      return;
    }
    onFocus(node.id);
  };

  return (
    <div className="sb-map-wrap">
      <nav className="sb-trail" aria-label="Where you are in the second brain">
        {trail.map((node, i) => (
          <React.Fragment key={node.id}>
            {i > 0 && <span className="sb-trail-sep" aria-hidden="true">›</span>}
            {i === trail.length - 1 ? (
              <span className="sb-trail-here" aria-current="location">{node.label}</span>
            ) : (
              <button type="button" className="sb-trail-link" onClick={() => onFocus(node.id)}>
                {node.label}
              </button>
            )}
          </React.Fragment>
        ))}
        {pages > 1 && (
          <span className="sb-trail-page">
            page {(page % pages) + 1} of {pages}
          </span>
        )}
      </nav>

      <div className="sb-map-scroll" ref={scrollRef}>
        <svg
          className="sb-map"
          viewBox={`${-layout.halfWidth} ${-layout.halfHeight} ${layout.halfWidth * 2} ${layout.halfHeight * 2}`}
          role="group"
          aria-label={`Mind map centred on ${focus.label}`}
        >
          <g className="sb-links" aria-hidden="true">
            {layout.links.map((link) => {
              const from = byId.get(link.from);
              const to = byId.get(link.to);
              if (!from || !to) return null;
              return <path key={`${link.from}>${link.to}`} className={`sb-link sb-link--ring${link.ring}`} d={linkPath(from, to)} />;
            })}
          </g>
          {layout.nodes.map((p) => {
            const hasDot = p.node.kind === 'category' || p.node.kind === 'subject' || p.node.kind === 'thought';
            const hasCount = (p.node.kind === 'category' || p.node.kind === 'subject' || p.node.kind === 'root') && p.node.count > 0;
            const textX = -p.width / 2 + (hasDot ? 22 : 13);
            return (
              <g
                key={p.node.id}
                className={nodeClass(p, selectedEntryId)}
                style={{ transform: `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)` }}
                role="button"
                tabIndex={0}
                aria-label={p.ring === 0 && trail.length > 1 ? `${p.node.label}. Go back up.` : nodeTitle(p.node)}
                onClick={() => activate(p)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    activate(p);
                  }
                }}
              >
                <title>{nodeTitle(p.node)}</title>
                <rect className="sb-node-box" x={-p.width / 2} y={-p.height / 2} width={p.width} height={p.height} rx={p.height / 2} />
                {hasDot && <circle className="sb-node-dot" cx={-p.width / 2 + 12} cy={0} r={3.5} />}
                <text className="sb-node-text" x={textX} y={0} dominantBaseline="central">
                  {p.text}
                </text>
                {hasCount && (
                  <text className="sb-node-count" x={p.width / 2 - 12} y={0} dominantBaseline="central" textAnchor="end">
                    {p.node.count}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      {focus.id !== ROOT_ID && (
        <p className="sb-map-hint">Click a branch to go deeper. Click the centre to go back up.</p>
      )}
    </div>
  );
}
