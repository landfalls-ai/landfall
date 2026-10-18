// ArchitectureGraphView: the Graph view of the one Architecture page
// (specs/20261018-ui-overhaul, T075, FR-029, research R10).
//
// The picture is the one the Company second brain drew until this change: solid
// boxes are known from a cloud account or a document, dashed boxes are assumed
// from incidents, an arrow points from a resource to what it depends on. WHAT is
// drawn and WHERE come from `grandbo/architectureLayout.ts` (pure, tested) and
// the shapes from `grandbo/ArchitectureGlyph.tsx`; this file only draws them.
//
// Why it is not `ArchitecturePictureGraph` itself: that component owns its
// filters, its search, its selection and a details card under the picture, with
// no callback for any of them. The merged page has one toolbar and one side panel
// (both shared with the List view), so selection and filters come in as props and
// the panel is the page's. The sentences a screen reader hears per resource and
// per dependency are still `nodeSentence` and `edgeSentence`, imported, not copied.
import React, { useMemo } from 'react';
import { EmptyState } from '@landfall/warroom-ui';
import { handleLinkClick, href } from '../../host';
import type { ArchitecturePictureView, PictureNodeType } from '../../api';
import { edgeSentence, nodeSentence } from '../grandbo/ArchitecturePicture';
import { TypeGlyph } from '../grandbo/ArchitectureGlyph';
import { PICTURE, layoutPicture, pictureType, selectPicture, type PictureFilters } from '../grandbo/architectureLayout';
import type { PictureSelectionTarget } from '../grandbo/ArchitectureWhyPanel';
import '../grandbo/second-brain.css';

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * Puts keyboard focus back on a resource or dependency of the drawn graph. The design system's dialogs
 * hand focus back to an HTML element that opened them; a box in the SVG is not one, so the page asks
 * for it here when its panel closes.
 */
export function focusGraphTarget(target: PictureSelectionTarget): void {
  if (typeof document === 'undefined') return;
  const attribute = target.kind === 'element' ? 'data-node' : 'data-edge';
  const el = Array.from(document.querySelectorAll<SVGElement>(`[${attribute}]`)).find((n) => n.getAttribute(attribute) === target.id);
  el?.focus();
}

export interface ArchitectureGraphViewProps {
  slug: string;
  picture: ArchitecturePictureView;
  filters: PictureFilters;
  selection: PictureSelectionTarget | null;
  onSelect: (target: PictureSelectionTarget | null) => void;
  onToggleShowAll: () => void;
  onClearFilters: () => void;
}

export function ArchitectureGraphView({ slug, picture, filters, selection, onSelect, onToggleShowAll, onClearFilters }: ArchitectureGraphViewProps): React.ReactElement {
  const selected = useMemo(() => selectPicture(picture, filters), [picture, filters]);
  const layout = useMemo(() => layoutPicture(selected.nodes, selected.edges), [selected]);
  const titles = useMemo(() => new Map(picture.nodes.map((n) => [n.id, n.title])), [picture]);
  const arrowId = `am-arrow-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const filtering = filters.types.size > 0 || filters.assumedOnly || filters.query.trim().length > 0;

  /** What the selection touches: the resource, its dependencies in and out and their other ends; the rest fades back. */
  const focus = useMemo(() => {
    if (!selection) return null;
    const nodes = new Set<string>();
    const edges = new Set<string>();
    if (selection.kind === 'element') {
      nodes.add(selection.id);
      for (const e of picture.edges) {
        if (e.from !== selection.id && e.to !== selection.id) continue;
        edges.add(e.id);
        nodes.add(e.from);
        nodes.add(e.to);
      }
    } else {
      const edge = picture.edges.find((e) => e.id === selection.id);
      if (!edge) return null;
      edges.add(edge.id);
      nodes.add(edge.from);
      nodes.add(edge.to);
    }
    return { nodes, edges };
  }, [selection, picture]);

  const isSelected = (kind: PictureSelectionTarget['kind'], id: string): boolean => selection?.kind === kind && selection.id === id;
  const dimmed = (kind: 'node' | 'edge', id: string): boolean => focus !== null && !(kind === 'node' ? focus.nodes : focus.edges).has(id);
  const onKey = (e: React.KeyboardEvent, target: PictureSelectionTarget): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(target);
    }
  };

  if (picture.nodes.length === 0) {
    const to = href.integrations(slug);
    return (
      <div data-testid="architecture-empty">
        <EmptyState
          title="Nothing on the map yet."
          hint="It fills in from documents, cloud accounts and resolved incidents."
          action={
            <a className="ds-btn ds-btn--outline ds-btn--sm" href={to} onClick={(e) => handleLinkClick(e, to)}>
              Connect a cloud account
            </a>
          }
        />
      </div>
    );
  }

  return (
    <div className="sb-map-wrap am-graph" data-testid="architecture-graph">
      {(selected.hidden > 0 || (filters.showAll && selected.matching > PICTURE.cap)) && (
        <p className="sb-arch-cap">
          {selected.hidden > 0 ? `Showing ${selected.nodes.length} of ${selected.matching}, best evidenced first.` : `Showing all ${selected.matching}.`}{' '}
          <button type="button" className="sb-link sb-link--button" onClick={onToggleShowAll}>
            {selected.hidden > 0 ? `Show all ${selected.matching}` : 'Show fewer'}
          </button>
        </p>
      )}

      {selected.nodes.length === 0 ? (
        <EmptyState
          compact
          title="Nothing matches."
          action={
            filtering ? (
              <button type="button" className="ds-btn ds-btn--outline ds-btn--sm" onClick={onClearFilters}>
                Clear filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="sb-map-scroll">
          <svg
            className="sb-arch"
            // Drawn at its own size when there is room; shrinks to fit a narrower
            // box, down to the scale where labels stay readable, then scrolls.
            style={{ maxWidth: layout.width, minWidth: Math.round(layout.width * PICTURE.minScale) }}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            role="group"
            aria-label={`Architecture graph: ${plural(layout.nodes.length, 'resource', 'resources')} and ${plural(layout.edges.length, 'dependency', 'dependencies')}${filtering ? ', filtered' : ''}.`}
            // A click on empty space puts the whole picture back.
            onClick={(ev) => {
              if (ev.target === ev.currentTarget) onSelect(null);
            }}
          >
            <defs>
              <marker id={arrowId} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={8} markerHeight={8} markerUnits="userSpaceOnUse" orient="auto">
                <path className="sb-arch-arrow" d="M0 1 L9 5 L0 9 Z" />
              </marker>
              <marker id={`${arrowId}-on`} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={9} markerHeight={9} markerUnits="userSpaceOnUse" orient="auto">
                <path className="sb-arch-arrow sb-arch-arrow--on" d="M0 1 L9 5 L0 9 Z" />
              </marker>
            </defs>
            {layout.looseTop !== null && (
              <text className="sb-arch-loose-label" x={PICTURE.padX} y={layout.looseTop - 14}>
                No dependency known yet
              </text>
            )}
            <g>
              {layout.edges.map((e) => {
                const on = isSelected('relationship', e.edge.id);
                const target: PictureSelectionTarget = { kind: 'relationship', id: e.edge.id };
                const sentence = edgeSentence(e.edge, titles);
                return (
                  <g
                    key={e.edge.id}
                    className={`sb-arch-edge${e.edge.assumed ? ' sb-arch-edge--assumed' : ''}${dimmed('edge', e.edge.id) ? ' sb-arch-dim' : ''}${on ? ' sb-arch-edge--selected' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={on}
                    aria-label={sentence}
                    data-edge={e.edge.id}
                    onClick={() => onSelect(target)}
                    onKeyDown={(ev) => onKey(ev, target)}
                  >
                    <title>{sentence}</title>
                    <path className="sb-arch-edge-hit" d={e.path} />
                    <path className="sb-arch-edge-line" d={e.path} markerEnd={`url(#${on ? `${arrowId}-on` : arrowId})`} />
                    {on && (
                      <text className="sb-arch-edge-label" x={e.labelX} y={e.labelY} textAnchor="middle" dominantBaseline="central">
                        depends on
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
            <g>
              {layout.nodes.map((p) => {
                const on = isSelected('element', p.node.id);
                const target: PictureSelectionTarget = { kind: 'element', id: p.node.id };
                const sentence = nodeSentence(p.node);
                const type: PictureNodeType = pictureType(p.node.type);
                return (
                  <g
                    key={p.node.id}
                    className={`sb-arch-node sb-arch-node--${type}${p.node.assumed ? ' sb-arch-node--assumed' : ''}${dimmed('node', p.node.id) ? ' sb-arch-dim' : ''}${on ? ' sb-arch-node--selected' : ''}`}
                    transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={on}
                    aria-label={sentence}
                    data-node={p.node.id}
                    onClick={() => onSelect(target)}
                    onKeyDown={(ev) => onKey(ev, target)}
                  >
                    <title>{sentence}</title>
                    <rect className={`sb-arch-node-box${p.node.assumed ? ' sb-arch-node-box--assumed' : ''}`} x={-p.width / 2} y={-p.height / 2} width={p.width} height={p.height} rx={8} />
                    <TypeGlyph type={type} x={-p.width / 2 + 15} y={0} />
                    <text className="sb-arch-node-text" x={-p.width / 2 + 28} y={0} dominantBaseline="central">
                      {p.text}
                    </text>
                    {p.node.incidentCount > 0 && (
                      <text className="sb-arch-node-count" x={p.width / 2 - 11} y={0} dominantBaseline="central" textAnchor="end">
                        {p.node.incidentCount}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      )}
    </div>
  );
}
