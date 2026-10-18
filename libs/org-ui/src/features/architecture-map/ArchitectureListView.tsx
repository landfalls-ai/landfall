// ArchitectureListView: the List view of the one Architecture page
// (specs/20261018-ui-overhaul, T075, FR-029). Today's element and relationship
// lists as two `DataTable`s with the columns Name, Type, Status, Last seen. A row
// opens the page's one side panel; Edit and Delete live there, not on twenty rows,
// and so does the provenance that used to print under every row in monospace.
import React, { useMemo } from 'react';
import { DataTable, EmptyState, StatusDot, type DataTableColumn } from '@landfall/warroom-ui';
import { SectionHeader } from '../shared/SectionHeader';
import { exactTime, relativeTime } from '../shared/relativeTime';
import { ExactTimeSr } from '../shared/ExactTimeSr';
import {
  architectureAgeDays,
  type ArchitectureElementType,
  type ArchitectureElementView,
  type ArchitectureRelationshipView,
} from '../../api';
import type { PictureSelectionTarget } from '../grandbo/ArchitectureWhyPanel';

/** US5 (FR-019/FR-020): a document's own age is the highest-value staleness signal and the spec sets no hard
 * cutoff. 180 days is this page's own choice of where "worth flagging" starts: half a year with nothing
 * re-attesting the content is old enough that a responder should know before treating it as current. */
export const STALE_AFTER_DAYS = 180;

export const ELEMENT_TYPE_LABEL: Record<ArchitectureElementType, string> = {
  service: 'Service',
  component: 'Component',
  data_store: 'Data store',
  external_dependency: 'External dependency',
};

export interface ListFilters {
  /** Empty means every type. */
  types: ReadonlySet<ArchitectureElementType>;
  query: string;
}

/** Elements that pass the toolbar's Find and Types. */
export function filterElements(elements: readonly ArchitectureElementView[], filters: ListFilters): ArchitectureElementView[] {
  const q = filters.query.trim().toLowerCase();
  return elements.filter((e) => {
    if (filters.types.size > 0 && !filters.types.has(e.elementType)) return false;
    if (q && !`${e.title} ${e.elementKey} ${e.summary}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** A dependency passes when either end does, so filtering to "Data store" still shows what depends on one. */
export function filterRelationships(
  relationships: readonly ArchitectureRelationshipView[],
  elementsById: ReadonlyMap<string, ArchitectureElementView>,
  filters: ListFilters,
): ArchitectureRelationshipView[] {
  if (filters.types.size === 0 && !filters.query.trim()) return [...relationships];
  const passes = (id: string): boolean => {
    const el = elementsById.get(id);
    return el ? filterElements([el], filters).length > 0 : false;
  };
  return relationships.filter((r) => passes(r.fromElementId) || passes(r.toElementId));
}

/** Confirmed or not, and whether a person corrected it: a quiet word in a column, not a chip on every row. */
function StatusCell({ confidence, humanCorrected }: { confidence: string; humanCorrected: boolean }): React.ReactElement {
  const confirmed = confidence === 'established';
  return (
    <span className="am-status" title={humanCorrected ? 'A person corrected this. Extraction will conflict with it rather than overwrite it.' : undefined}>
      <StatusDot tone={confirmed ? 'success' : 'neutral'} />
      {`${confirmed ? 'Confirmed' : 'Unconfirmed'}${humanCorrected ? ', corrected' : ''}`}
    </span>
  );
}

/** "3 days ago", flagged when nothing has re-observed it in half a year. */
function SeenCell({ lastObservedAt }: { lastObservedAt: string }): React.ReactElement {
  const stale = architectureAgeDays(lastObservedAt) >= STALE_AFTER_DAYS;
  return (
    <time
      dateTime={lastObservedAt}
      className={stale ? 'am-seen am-seen--stale' : 'am-seen'}
      title={stale ? `${exactTime(lastObservedAt)}. Nothing has re-observed this in a while: treat it as a hint, not a current fact.` : exactTime(lastObservedAt)}
    >
      {relativeTime(lastObservedAt)}
      {stale ? ', stale' : ''}
      <ExactTimeSr iso={lastObservedAt} />
    </time>
  );
}

export interface ArchitectureListViewProps {
  elements: readonly ArchitectureElementView[];
  relationships: readonly ArchitectureRelationshipView[];
  filters: ListFilters;
  onSelect: (target: PictureSelectionTarget) => void;
}

export function ArchitectureListView({ elements, relationships, filters, onSelect }: ArchitectureListViewProps): React.ReactElement {
  const byId = useMemo(() => new Map(elements.map((e) => [e.id, e])), [elements]);
  const shownElements = useMemo(() => filterElements(elements, filters), [elements, filters]);
  const shownRelationships = useMemo(() => filterRelationships(relationships, byId, filters), [relationships, byId, filters]);
  const filtering = filters.types.size > 0 || filters.query.trim().length > 0;

  const elementColumns: DataTableColumn<ArchitectureElementView>[] = [
    { id: 'name', header: 'Name', cell: (e) => e.title },
    { id: 'type', header: 'Type', priority: 2, cell: (e) => `${ELEMENT_TYPE_LABEL[e.elementType]}${e.externalKind ? `, ${e.externalKind}` : ''}` },
    { id: 'status', header: 'Status', cell: (e) => <StatusCell confidence={e.confidence} humanCorrected={e.humanCorrected} /> },
    { id: 'seen', header: 'Last seen', priority: 3, cell: (e) => <SeenCell lastObservedAt={e.lastObservedAt} /> },
  ];

  const title = (id: string): string => byId.get(id)?.title ?? 'a removed resource';
  const relationshipColumns: DataTableColumn<ArchitectureRelationshipView>[] = [
    { id: 'name', header: 'Name', cell: (r) => `${title(r.fromElementId)} depends on ${title(r.toElementId)}` },
    { id: 'type', header: 'Type', priority: 2, cell: () => 'Dependency' },
    { id: 'status', header: 'Status', cell: (r) => <StatusCell confidence={r.confidence} humanCorrected={r.humanCorrected} /> },
    { id: 'seen', header: 'Last seen', priority: 3, cell: (r) => <SeenCell lastObservedAt={r.lastObservedAt} /> },
  ];

  return (
    <div className="am-list" data-testid="architecture-list">
      <section className="am-list-section" aria-label="Elements">
        <SectionHeader title={`Elements (${shownElements.length})`} />
        <DataTable
          label="Architecture elements"
          columns={elementColumns}
          rows={shownElements}
          rowKey={(e) => e.id}
          onRowClick={(e) => onSelect({ kind: 'element', id: e.id })}
          empty={<EmptyState compact title={filtering ? 'No element matches.' : 'No elements yet.'} />}
        />
      </section>
      <section className="am-list-section" aria-label="Relationships">
        <SectionHeader title={`Relationships (${shownRelationships.length})`} />
        <DataTable
          label="Architecture relationships"
          columns={relationshipColumns}
          rows={shownRelationships}
          rowKey={(r) => r.id}
          onRowClick={(r) => onSelect({ kind: 'relationship', id: r.id })}
          empty={<EmptyState compact title={filtering ? 'No dependency matches.' : 'No dependencies yet.'} />}
        />
      </section>
    </div>
  );
}

