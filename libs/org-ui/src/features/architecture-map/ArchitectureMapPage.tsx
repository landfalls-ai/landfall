// ArchitectureMapPage: the ONE Architecture page (specs/20261018-ui-overhaul,
// T075, FR-029, research R10). Before it there were two surfaces for one subject:
// this page's list of elements and relationships, and the Company second brain's
// picture of the same architecture. Now one page holds four views, as line tabs
// with the active view in the address (`view=graph|list|sources|business`):
//
//   Graph     the picture: solid is known, dashed is assumed from incidents
//   List      today's elements and relationships, as tables
//   Sources   the documents and integrations the map was read from
//   Business  the business-process catalog, only where the feature is on
//
// Beneath the tabs sits one toolbar (Find, Types, Legend, and for an administrator
// one primary Add menu) and, over Graph and List, ONE side panel: why the brain
// believes a resource, its sources, and for an administrator Edit and Delete. It
// docks beside the view from 1280px of viewport and is a drawer below that.
//
// The view lived in component state until now (specs/20260825-architecture-map,
// T039: "neither section needs to be independently linkable"). That choice is
// reversed on purpose: with four views, an old second-brain link must land on one
// of them. The state still mirrors the address with `writeQuery`, never a
// navigation, so the page does not remount (the way every other page here writes
// its section).
import React, { useMemo, useState } from 'react';
import {
  Button,
  Choice,
  Drawer,
  InfoTip,
  Menu,
  Notice,
  Popover,
  Tabs,
  tabId,
  tabPanelId,
  type MenuItemSpec,
  type TabItem,
} from '@landfall/warroom-ui';
import { orgHost } from '../../host';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import type { ArchitectureConflictView, ArchitectureElementView, ArchitectureRelationshipView, PictureNodeType } from '../../api';
import { LegendGlyph } from '../grandbo/ArchitectureGlyph';
import { PICTURE_TYPES, PICTURE_TYPE_LABEL, type PictureFilters } from '../grandbo/architectureLayout';
import type { PictureSelectionTarget } from '../grandbo/ArchitectureWhyPanel';
import { useArchitectureMap, useArchitecturePicture, useArchitectureSources } from './useArchitectureMap';
import { useBusinessProcesses } from './useBusinessProcesses';
import { ArchitectureGraphView, focusGraphTarget } from './ArchitectureGraphView';
import { ArchitectureListView } from './ArchitectureListView';
import { ArchitectureSourcesView, makeSourceTitleLookup } from './ArchitectureSourcesView';
import { ArchitectureDetailPanel, describeSelection } from './ArchitectureDetailPanel';
import { AddElementDialog, AddRelationshipDialog } from './ArchitectureAddDialogs';
import { UploadArchitectureDocModal } from './UploadArchitectureDocModal';
import { BusinessProcessesSection } from './BusinessProcessesSection';
import './architecture-map.css';

export type ArchitectureView = 'graph' | 'list' | 'sources' | 'business';

const VIEW_IDS: readonly ArchitectureView[] = ['graph', 'list', 'sources', 'business'];

const textOf = (snapshot: Record<string, unknown>, key: string): string | undefined => {
  const value = snapshot[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

/**
 * What a conflict is about, in words. The target is usually in the live map; when it
 * is not (it was superseded, deleted, or is the incoming one) the two snapshots the
 * conflict carries still name it. Never a raw id, so a list of conflicts can be told apart.
 */
export function conflictTargetLabel(
  c: ArchitectureConflictView,
  elementsById: ReadonlyMap<string, ArchitectureElementView>,
  relationshipsById: ReadonlyMap<string, ArchitectureRelationshipView>,
): string {
  const existing = c.existingSnapshot;
  const incoming = c.incomingSnapshot as Record<string, unknown>;
  if (c.targetType === 'element') {
    return (
      elementsById.get(c.targetId)?.title ??
      textOf(existing, 'title') ??
      textOf(incoming, 'title') ??
      textOf(existing, 'elementKey') ??
      textOf(incoming, 'elementKey') ??
      'An element'
    );
  }
  const r = relationshipsById.get(c.targetId);
  const from = r?.fromElementId ?? textOf(existing, 'fromElementId') ?? textOf(incoming, 'fromElementId');
  const to = r?.toElementId ?? textOf(existing, 'toElementId') ?? textOf(incoming, 'toElementId');
  if (!from || !to) return 'A dependency';
  return `${elementsById.get(from)?.title ?? 'A resource'} depends on ${elementsById.get(to)?.title ?? 'a resource'}`;
}

/** The panel docks beside the view from this viewport width (breakpoints.ts: regular). */
const DOCK_MIN_WIDTH = 1280;
/** Under this the page opens on the List: a graph is a poor first screen on a phone. */
const PHONE_MAX_WIDTH = 719;

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

/**
 * Which view an address names. An unknown value, or the retired
 * `tab=grandbo&view=architecture`, opens the default: the graph, or the list on a phone.
 */
export function viewFromQuery(raw: string | undefined, phone = false): ArchitectureView {
  const requested = VIEW_IDS.find((v) => v === raw);
  if (requested) return requested;
  return phone ? 'list' : 'graph';
}

function useDocked(): boolean {
  const query = `(min-width: ${DOCK_MIN_WIDTH}px)`;
  return React.useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined;
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => matches(query),
    () => false,
  );
}

export function confidenceTone(confidence: string): 'success' | 'neutral' {
  return confidence === 'established' ? 'success' : 'neutral';
}

const CONFLICTS_SHOWN = 3;

/** An open conflict: a newer document disagrees with what is on record. Keep existing or Accept incoming, as before. */
function ConflictBanner({
  conflicts,
  labelFor,
  busy,
  onResolve,
}: {
  conflicts: readonly ArchitectureConflictView[];
  labelFor: (c: ArchitectureConflictView) => string;
  busy: boolean;
  onResolve: (id: string, resolution: 'keep_existing' | 'accept_incoming') => Promise<void>;
}): React.ReactElement | null {
  const [all, setAll] = useState(false);
  if (conflicts.length === 0) return null;
  const shown = all ? conflicts : conflicts.slice(0, CONFLICTS_SHOWN);
  return (
    <section className="am-conflicts" aria-label="Open conflicts" data-testid="architecture-conflicts">
      <Notice tone="warning">
        {conflicts.length} open {conflicts.length === 1 ? 'conflict needs' : 'conflicts need'} a decision.
      </Notice>
      <ul className="am-conflict-list">
        {shown.map((c) => {
          const absent = 'absent' in c.incomingSnapshot && c.incomingSnapshot.absent === true;
          return (
            <li key={c.id} className="am-conflict">
              <span className="am-conflict-text">
                <b>{labelFor(c)}</b>
                <span className="am-conflict-reason">
                  {absent ? 'A newer document no longer mentions this. Keep it, or accept that it is gone.' : `A newer ${c.targetType} disagrees with what is on record.`}
                </span>
              </span>
              <span className="am-conflict-actions">
                <Button variant="outline" small disabled={busy} onClick={() => void onResolve(c.id, 'keep_existing')}>
                  Keep existing
                </Button>
                <Button variant="outline" small disabled={busy} onClick={() => void onResolve(c.id, 'accept_incoming')}>
                  Accept incoming
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {conflicts.length > CONFLICTS_SHOWN && (
        <button type="button" className="am-link" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${conflicts.length}`}
        </button>
      )}
    </section>
  );
}

function LegendPopover(): React.ReactElement {
  return (
    <Popover trigger={<Button small>Legend</Button>} label="How to read the graph" className="am-legend-pop">
      <ul className="am-legend">
        <li>
          <svg width={30} height={14} viewBox="0 0 30 14" aria-hidden="true">
            <rect className="sb-arch-node-box" x={1} y={2} width={28} height={10} rx={3} />
          </svg>
          Solid: known from a cloud account or a document.
        </li>
        <li>
          <svg width={30} height={14} viewBox="0 0 30 14" aria-hidden="true">
            <rect className="sb-arch-node-box sb-arch-node-box--assumed" x={1} y={2} width={28} height={10} rx={3} />
          </svg>
          Dashed: assumed from incidents.
        </li>
        <li>
          <svg width={30} height={14} viewBox="0 0 30 14" aria-hidden="true">
            <path className="sb-arch-glyph" d="M2 7 H26 M22 3.5 L26 7 L22 10.5" />
          </svg>
          Arrow: depends on.
        </li>
        {PICTURE_TYPES.map((t) => (
          <li key={t}>
            <LegendGlyph type={t} />
            {PICTURE_TYPE_LABEL[t]}
          </li>
        ))}
        <li className="am-legend-quiet">The number on a resource counts the incidents that support it.</li>
      </ul>
    </Popover>
  );
}

function TypesPopover({
  types,
  assumedOnly,
  showAssumed,
  onToggleType,
  onToggleAssumed,
  onClear,
}: {
  types: ReadonlySet<PictureNodeType>;
  assumedOnly: boolean;
  /** "Assumed only" is a property of the graph; the list has no such notion. */
  showAssumed: boolean;
  onToggleType: (t: PictureNodeType) => void;
  onToggleAssumed: () => void;
  onClear: () => void;
}): React.ReactElement {
  const active = types.size + (showAssumed && assumedOnly ? 1 : 0);
  return (
    <Popover trigger={<Button small>{active > 0 ? `Types (${active})` : 'Types'}</Button>} label="Filter by type" className="am-types-pop">
      <div className="am-types">
        {PICTURE_TYPES.map((t) => (
          <Choice
            key={t}
            type="checkbox"
            checked={types.has(t)}
            onChange={() => onToggleType(t)}
            label={
              <span className="am-type-label">
                <LegendGlyph type={t} />
                {PICTURE_TYPE_LABEL[t]}
              </span>
            }
          />
        ))}
        {showAssumed && <Choice type="checkbox" checked={assumedOnly} onChange={onToggleAssumed} label="Assumed from incidents only" />}
        {active > 0 && (
          <button type="button" className="am-link" onClick={onClear}>
            Clear
          </button>
        )}
      </div>
    </Popover>
  );
}

export function ArchitectureMapPage({ slug, isAdmin }: { slug: string; isAdmin: boolean }): React.ReactElement {
  const { sources, isLoading: sourcesLoading, error: sourcesError, remove, removing } = useArchitectureSources(slug);
  const { map, isLoading: mapLoading, error: mapError, correctElement, correctRelationship, createElement, createRelationship, resolveConflict, saving } = useArchitectureMap(slug);
  const { picture, isLoading: pictureLoading, error: pictureError } = useArchitecturePicture(slug);
  // specs/20261017-business-process-impact: the Business view exists only while the feature is on (the
  // catalog route answers 404 when it is off), so an organization without it sees only three views.
  const business = useBusinessProcesses(slug);
  const businessEnabled = Array.isArray(business.processes);

  const [requested, setRequested] = useState<ArchitectureView>(() => viewFromQuery(orgHost().readQuery('view'), matches(`(max-width: ${PHONE_MAX_WIDTH}px)`)));
  // A `view=business` address stays put while the catalog loads, then falls back if the feature turns out to be off.
  const view: ArchitectureView = requested === 'business' && !businessEnabled && !business.isLoading ? viewFromQuery(undefined, matches(`(max-width: ${PHONE_MAX_WIDTH}px)`)) : requested;

  const [selection, setSelection] = useState<PictureSelectionTarget | null>(null);
  const [query, setQuery] = useState('');
  const [types, setTypes] = useState<ReadonlySet<PictureNodeType>>(() => new Set());
  const [assumedOnly, setAssumedOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [dialog, setDialog] = useState<'element' | 'relationship' | 'upload' | null>(null);
  const docked = useDocked();

  const setView = (next: ArchitectureView): void => {
    setRequested(next);
    orgHost().writeQuery({ view: next });
    if (next !== 'graph' && next !== 'list') setSelection(null);
  };

  /** Closing the panel puts focus back where the person was: on the graph's box, which the dialog cannot find itself. */
  const closePanel = (): void => {
    const was = selection;
    setSelection(null);
    if (was && view === 'graph') window.setTimeout(() => focusGraphTarget(was), 0);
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

  const resolveTitles = useMemo(() => makeSourceTitleLookup(sources), [sources]);
  const elementsById = useMemo(() => new Map<string, ArchitectureElementView>(map.elements.map((e) => [e.id, e])), [map.elements]);
  const relationshipsById = useMemo(() => new Map<string, ArchitectureRelationshipView>(map.relationships.map((r) => [r.id, r])), [map.relationships]);

  const conflictLabel = (c: ArchitectureConflictView): string => conflictTargetLabel(c, elementsById, relationshipsById);

  const filters: PictureFilters = useMemo(() => ({ types, assumedOnly, query, showAll }), [types, assumedOnly, query, showAll]);

  const sidePanel = (() => {
    if (!selection || (view !== 'graph' && view !== 'list')) return null;
    const description = describeSelection(picture, map.elements, map.relationships, selection);
    const sourceIds = description.element?.sourceIds ?? description.relationship?.sourceIds ?? [];
    return {
      title: description.title,
      body: (
        <ArchitectureDetailPanel
          key={`${selection.kind}:${selection.id}`}
          slug={slug}
          isAdmin={isAdmin}
          selection={selection}
          description={description}
          sourceTitles={resolveTitles(sourceIds)}
          busy={saving}
          onSelect={setSelection}
          onSave={async (elementId, patch) => {
            await correctElement(elementId, patch);
          }}
          onDelete={async (target) => {
            if (target.kind === 'element') await correctElement(target.id, { status: 'deleted' });
            else await correctRelationship(target.id, { status: 'deleted' });
            setSelection(null);
          }}
        />
      ),
    };
  })();

  const addItems: MenuItemSpec[] = [
    { id: 'element', label: 'Add element', onSelect: () => setDialog('element') },
    ...(map.elements.length >= 2 ? [{ id: 'relationship', label: 'Add relationship', onSelect: () => setDialog('relationship') }] : []),
    { id: 'upload', label: 'Upload document', onSelect: () => setDialog('upload'), separatorBefore: true },
  ];

  const tabs: TabItem[] = [
    { id: 'graph', label: 'Graph' },
    { id: 'list', label: 'List' },
    { id: 'sources', label: 'Sources' },
    ...(businessEnabled ? [{ id: 'business', label: 'Business' }] : []),
  ];

  const showFind = view === 'graph' || view === 'list';
  const showToolbar = view !== 'business';

  return (
    <div className="am-page" data-view={view}>
      <Tabs items={tabs} value={view} onChange={(id) => setView(id as ArchitectureView)} aria-label="Architecture views" idPrefix="am" className="am-tabs" />

      {showToolbar && (
        // A labelled group in the ordinary tab order. `role="toolbar"` promises one tab stop and arrow keys between the
        // controls (a roving tabindex), and this row has neither.
        <div className="am-toolbar" role="group" aria-label="Architecture tools">
          {showFind && (
            <>
              <input
                type="search"
                className="am-find"
                placeholder="Find"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Find in the architecture"
              />
              <TypesPopover
                types={types}
                assumedOnly={assumedOnly}
                showAssumed={view === 'graph'}
                onToggleType={toggleType}
                onToggleAssumed={() => setAssumedOnly((v) => !v)}
                onClear={clearFilters}
              />
            </>
          )}
          {view === 'graph' && <LegendPopover />}
          <InfoTip label="About the architecture">Services and dependencies from documents, accounts and incidents.</InfoTip>
          {isAdmin && (
            <span className="am-toolbar-end">
              {view === 'sources' ? (
                <Button variant="primary" small onClick={() => setDialog('upload')}>
                  Upload document
                </Button>
              ) : (
                <Menu label="Add to the architecture" triggerLabel="Add" items={addItems} triggerClassName="ds-btn ds-btn--primary ds-btn--sm">
                  Add <span aria-hidden="true">{'▾'}</span>
                </Menu>
              )}
            </span>
          )}
        </div>
      )}

      {showFind && mapError ? <ApiErrorNotice error={mapError} fallback="Could not load the architecture map." what="the architecture map" /> : null}
      {showFind && !mapLoading && !mapError && (
        <ConflictBanner conflicts={map.conflicts} labelFor={conflictLabel} busy={saving} onResolve={(id, resolution) => resolveConflict(id, resolution)} />
      )}

      <div className={`am-body${docked && sidePanel ? ' am-body--docked' : ''}`}>
        <div className="am-main" role="tabpanel" id={tabPanelId('am', view)} aria-labelledby={tabId('am', view)}>
          {view === 'graph' &&
            (pictureLoading ? (
              <SkeletonLines count={3} />
            ) : pictureError ? (
              <ApiErrorNotice error={pictureError} fallback="Could not load the architecture graph." what="the architecture graph" />
            ) : (
              <ArchitectureGraphView
                slug={slug}
                picture={picture}
                filters={filters}
                selection={selection}
                onSelect={setSelection}
                onToggleShowAll={() => setShowAll((v) => !v)}
                onClearFilters={clearFilters}
              />
            ))}
          {view === 'list' &&
            (mapLoading ? (
              <SkeletonLines count={3} />
            ) : mapError ? null : (
              <ArchitectureListView elements={map.elements} relationships={map.relationships} filters={{ types, query }} onSelect={setSelection} />
            ))}
          {view === 'sources' && (
            <ArchitectureSourcesView
              slug={slug}
              isAdmin={isAdmin}
              sources={sources}
              isLoading={sourcesLoading}
              error={sourcesError}
              removing={removing}
              onRemove={remove}
              onUpload={() => setDialog('upload')}
            />
          )}
          {view === 'business' && (business.isLoading ? <SkeletonLines count={3} /> : businessEnabled ? <BusinessProcessesSection slug={slug} isAdmin={isAdmin} /> : null)}
        </div>

        {docked && sidePanel && (
          <aside
            className="am-dock"
            aria-label="Details"
            data-testid="architecture-dock"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                closePanel();
              }
            }}
          >
            <div className="am-dock-head">
              <h2 className="am-dock-title">{sidePanel.title}</h2>
              <button type="button" className="am-dock-close" aria-label="Close details" onClick={closePanel}>
                ×
              </button>
            </div>
            {sidePanel.body}
          </aside>
        )}
      </div>

      {!docked && (
        <Drawer open={sidePanel !== null} onOpenChange={(next) => !next && closePanel()} title={sidePanel?.title ?? 'Details'} size="md">
          {sidePanel?.body}
        </Drawer>
      )}

      {dialog === 'element' && <AddElementDialog busy={saving} onCreate={(input) => createElement(input).then(() => undefined)} onClose={() => setDialog(null)} />}
      {dialog === 'relationship' && <AddRelationshipDialog elements={map.elements} busy={saving} onCreate={(input) => createRelationship(input).then(() => undefined)} onClose={() => setDialog(null)} />}
      {dialog === 'upload' && <UploadArchitectureDocModal slug={slug} sources={sources} allowBusiness={businessEnabled} onClose={() => setDialog(null)} />}
    </div>
  );
}
