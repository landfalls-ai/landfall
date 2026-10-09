// ArchitecturePicture: the architecture the second brain has pieced together
// (feature 20261002-second-brain-learning-cycle, User Story 4, FR-020, SC-006).
//
// Resources and how they depend on each other. What the brain only assumed
// from incidents is drawn dashed; what a cloud account or a document confirms
// is drawn solid, and the legend says so. Every arrow reads "depends on".
// Selecting a resource or a dependency opens the why panel beside the picture.
//
// WHAT is drawn and WHERE comes from `architectureLayout.ts` (pure, tested).
// This file is the SVG and the interaction: filters, selection, keyboard.
// `ArchitecturePictureGraph` takes the picture as a prop, for the tests;
// `ArchitecturePicture` loads it.
import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@landfall/warroom-ui';
import { handleLinkClick, href } from '../../host';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { getArchitecturePicture, type ArchitecturePictureView, type PictureEdge, type PictureNode, type PictureNodeType } from '../../api';
import { ArchitectureWhyPanel, type PictureSelectionTarget, type WhyPreview } from './ArchitectureWhyPanel';
import { PICTURE, PICTURE_TYPES, PICTURE_TYPE_LABEL, layoutPicture, pictureType, selectPicture, type PictureFilters } from './architectureLayout';

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What a resource says to a screen reader and in its tooltip. */
export function nodeSentence(node: PictureNode): string {
  const support = node.incidentCount > 0 ? ` ${plural(node.incidentCount, 'incident supports', 'incidents support')} it.` : '';
  return `${node.title}, ${PICTURE_TYPE_LABEL[pictureType(node.type)].toLowerCase()}. ${node.assumed ? 'Assumed from incidents.' : 'Known.'}${support}`;
}

/** What a dependency says: always "A depends on B". */
export function edgeSentence(edge: PictureEdge, titles: ReadonlyMap<string, string>): string {
  const support = edge.incidentCount > 0 ? ` ${plural(edge.incidentCount, 'incident supports', 'incidents support')} it.` : '';
  return `${titles.get(edge.from) ?? 'A resource'} depends on ${titles.get(edge.to) ?? 'a resource'}. ${edge.assumed ? 'Assumed from incidents.' : 'Known.'}${support}`;
}

/** The small shape that tells the four types apart. Centred on (x, y), about 12 units across. */
export function TypeGlyph({ type, x, y }: { type: PictureNodeType; x: number; y: number }): React.ReactElement {
  switch (type) {
    case 'service':
      return <circle className="sb-arch-glyph" cx={x} cy={y} r={5} />;
    case 'data_store':
      return <path className="sb-arch-glyph" d={`M${x - 5} ${y - 3.5} a5 2 0 0 0 10 0 a5 2 0 0 0 -10 0 v7 a5 2 0 0 0 10 0 v-7`} />;
    case 'external_dependency':
      return <path className="sb-arch-glyph" d={`M${x} ${y - 6} L${x + 6} ${y} L${x} ${y + 6} L${x - 6} ${y} Z`} />;
    default:
      return <rect className="sb-arch-glyph" x={x - 5} y={y - 5} width={10} height={10} rx={1.5} />;
  }
}

function LegendGlyph({ type }: { type: PictureNodeType }): React.ReactElement {
  return (
    <svg className="sb-arch-legend-glyph" width={14} height={14} viewBox="-7 -7 14 14" aria-hidden="true">
      <TypeGlyph type={type} x={0} y={0} />
    </svg>
  );
}

function PictureLegend(): React.ReactElement {
  return (
    <div className="sb-arch-legend" aria-label="How to read the picture">
      <span className="sb-arch-legend-item">
        <svg width={30} height={14} viewBox="0 0 30 14" aria-hidden="true">
          <rect className="sb-arch-node-box" x={1} y={2} width={28} height={10} rx={3} />
        </svg>
        Solid: known from a cloud account or a document
      </span>
      <span className="sb-arch-legend-item">
        <svg width={30} height={14} viewBox="0 0 30 14" aria-hidden="true">
          <rect className="sb-arch-node-box sb-arch-node-box--assumed" x={1} y={2} width={28} height={10} rx={3} />
        </svg>
        Dashed: assumed from incidents only
      </span>
      {PICTURE_TYPES.map((t) => (
        <span key={t} className="sb-arch-legend-item">
          <LegendGlyph type={t} />
          {PICTURE_TYPE_LABEL[t]}
        </span>
      ))}
      <span className="sb-arch-legend-item">An arrow points from a resource to what it depends on.</span>
      <span className="sb-arch-legend-item">The number on a resource is how many incidents support it.</span>
    </div>
  );
}

export interface ArchitecturePictureGraphProps {
  slug: string;
  picture: ArchitecturePictureView;
  /** For tests and deep links; a person selects with a click or Enter. */
  initialSelection?: PictureSelectionTarget | null;
  initialFilters?: Partial<PictureFilters>;
}

export function ArchitecturePictureGraph({ slug, picture, initialSelection = null, initialFilters }: ArchitecturePictureGraphProps): React.ReactElement {
  const [types, setTypes] = useState<Set<PictureNodeType>>(() => new Set(initialFilters?.types ?? []));
  const [assumedOnly, setAssumedOnly] = useState(initialFilters?.assumedOnly ?? false);
  const [query, setQuery] = useState(initialFilters?.query ?? '');
  const [showAll, setShowAll] = useState(initialFilters?.showAll ?? false);
  const [selection, setSelection] = useState<PictureSelectionTarget | null>(initialSelection);
  const arrowId = `sb-arrow-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const selected = useMemo(() => selectPicture(picture, { types, assumedOnly, query, showAll }), [picture, types, assumedOnly, query, showAll]);
  const layout = useMemo(() => layoutPicture(selected.nodes, selected.edges), [selected]);
  const titles = useMemo(() => new Map(picture.nodes.map((n) => [n.id, n.title])), [picture]);
  const filtering = types.size > 0 || assumedOnly || query.trim().length > 0;

  const preview: WhyPreview | undefined = useMemo(() => {
    if (!selection) return undefined;
    if (selection.kind === 'element') {
      const node = picture.nodes.find((n) => n.id === selection.id);
      return node ? { title: node.title, type: node.type, assumed: node.assumed } : undefined;
    }
    const edge = picture.edges.find((e) => e.id === selection.id);
    return edge ? { title: `${titles.get(edge.from) ?? 'A resource'} depends on ${titles.get(edge.to) ?? 'a resource'}`, assumed: edge.assumed } : undefined;
  }, [selection, picture, titles]);

  const isSelected = (kind: PictureSelectionTarget['kind'], id: string): boolean => selection?.kind === kind && selection.id === id;
  const onKey = (e: React.KeyboardEvent, target: PictureSelectionTarget): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelection(target);
    }
  };
  const toggleType = (t: PictureNodeType): void => {
    const next = new Set(types);
    if (next.has(t)) next.delete(t);
    else next.add(t);
    setTypes(next);
  };
  const clearFilters = (): void => {
    setTypes(new Set());
    setAssumedOnly(false);
    setQuery('');
  };

  const toIntegrations = href.integrations(slug);
  const toMap = href.architecture(slug);

  if (picture.nodes.length === 0) {
    return (
      <div className="sb-empty" data-testid="architecture-empty">
        <h2>No picture of the architecture yet</h2>
        <p className="sb-guide-text">
          The picture fills in by itself as incidents are resolved: the brain records the resources and dependencies each incident revealed. It also fills in as cloud accounts and documents are connected.
        </p>
        <p className="sb-guide-text">
          <a className="sb-link" href={toIntegrations} onClick={(e) => handleLinkClick(e, toIntegrations)}>
            Connect a cloud account
          </a>{' '}
          or{' '}
          <a className="sb-link" href={toMap} onClick={(e) => handleLinkClick(e, toMap)}>
            add an architecture document
          </a>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="sb-layout sb-layout--arch">
      <div className="sb-map-wrap">
        <div className="sb-arch-filters" role="group" aria-label="Filter the picture">
          {PICTURE_TYPES.map((t) => (
            <button key={t} type="button" className="sb-chip" aria-pressed={types.has(t)} onClick={() => toggleType(t)}>
              <LegendGlyph type={t} />
              {PICTURE_TYPE_LABEL[t]}
              <span className="sb-chip-count">{picture.nodes.filter((n) => pictureType(n.type) === t).length}</span>
            </button>
          ))}
          <button type="button" className="sb-chip" aria-pressed={assumedOnly} onClick={() => setAssumedOnly((v) => !v)}>
            Assumed only
          </button>
          <input type="search" className="sb-arch-search" placeholder="Find a resource" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a resource in the picture" />
        </div>

        {(selected.hidden > 0 || (showAll && selected.matching > PICTURE.cap)) && (
          <p className="sb-arch-cap">
            {selected.hidden > 0
              ? `Showing ${selected.nodes.length} of ${selected.matching} resources: the ones with the most evidence, and what they connect to. Filter to narrow it down.`
              : `Showing all ${selected.matching} resources.`}{' '}
            <button type="button" className="sb-link sb-link--button" onClick={() => setShowAll((v) => !v)}>
              {selected.hidden > 0 ? `Show all ${selected.matching}` : 'Show fewer'}
            </button>
          </p>
        )}

        {selected.nodes.length === 0 ? (
          <div className="sb-empty">
            <p className="sb-guide-text">Nothing in the picture matches these filters.</p>
            <Button small onClick={clearFilters}>
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="sb-map-scroll">
            <svg
              className="sb-arch"
              // Drawn at its own size when there is room; shrinks to fit a narrower
              // box, down to the scale where labels stay readable, then scrolls.
              style={{ maxWidth: layout.width, minWidth: Math.round(layout.width * PICTURE.minScale) }}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              role="group"
              aria-label={`Architecture picture: ${plural(layout.nodes.length, 'resource', 'resources')} and ${plural(layout.edges.length, 'dependency', 'dependencies')}${filtering ? ', filtered' : ''}.`}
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
                      className={`sb-arch-edge${e.edge.assumed ? ' sb-arch-edge--assumed' : ''}${on ? ' sb-arch-edge--selected' : ''}`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={on}
                      aria-label={sentence}
                      data-edge={e.edge.id}
                      onClick={() => setSelection(target)}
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
                  const type = pictureType(p.node.type);
                  return (
                    <g
                      key={p.node.id}
                      className={`sb-arch-node sb-arch-node--${type}${p.node.assumed ? ' sb-arch-node--assumed' : ''}${on ? ' sb-arch-node--selected' : ''}`}
                      transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={on}
                      aria-label={sentence}
                      data-node={p.node.id}
                      onClick={() => setSelection(target)}
                      onKeyDown={(ev) => onKey(ev, target)}
                    >
                      <title>{sentence}</title>
                      <rect
                        className={`sb-arch-node-box${p.node.assumed ? ' sb-arch-node-box--assumed' : ''}`}
                        x={-p.width / 2}
                        y={-p.height / 2}
                        width={p.width}
                        height={p.height}
                        rx={8}
                      />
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
        <PictureLegend />
      </div>

      <aside className="sb-panel" aria-label={selection ? 'Why the brain believes this' : 'How to use the picture'}>
        {selection ? (
          <ArchitectureWhyPanel key={`${selection.kind}:${selection.id}`} slug={slug} selection={selection} preview={preview} />
        ) : (
          <>
            <h2>Why is this here?</h2>
            <p className="sb-guide-text">
              Select a resource or a dependency to see why the brain believes it: the incidents it came from, the findings quoted, and the reasoning.
            </p>
            <p className="sb-guide-text">
              The brain adds to this picture by itself after every resolved incident. What it only assumed is dashed until a cloud account or a document confirms it.
            </p>
          </>
        )}
      </aside>
    </div>
  );
}

/** Loads the picture and draws {@link ArchitecturePictureGraph}. */
export function ArchitecturePicture({ slug }: { slug: string }): React.ReactElement {
  const { data, isLoading, error } = useQuery({ queryKey: ['architecture-picture', slug], queryFn: () => getArchitecturePicture(slug) });
  if (isLoading) return <SkeletonLines count={3} />;
  if (error) return <ApiErrorNotice error={error} fallback="Could not load the architecture picture." what="the architecture picture" />;
  return <ArchitecturePictureGraph slug={slug} picture={{ nodes: data?.nodes ?? [], edges: data?.edges ?? [] }} />;
}
