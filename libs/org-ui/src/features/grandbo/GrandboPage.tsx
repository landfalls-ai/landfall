// GrandboPage — was OrgMemoryPanel.tsx (feature 054 Story 6's admin UI),
// relocated + extended for the Grandbo Context Lake Explorer epic
// (specs/20260818-180433-grandbo-context-lake-explorer).
//
// Brand pass (2026-08-19) put the Grandbo figure in the page header; the
// operator took it out again on 2026-10-17, so the header is text only.
//
// Naming pass (operator, 2026-10-02; renamed from "Company second brain" to
// "Incident memory" on 2026-10-20): it opens as a MIND MAP a person drills into
// (`SecondBrainMap`, laid out by `mindmap.ts`).
//
// Learning pass (feature 20261002-second-brain-learning-cycle): incident memory now
// learns by itself after every incident, with no approval step, so this page is
// where a person looks into it. Four views, one toggle: the Map and the List of
// thoughts, each thought opening a why panel (`BeliefWhyPanel`: evidence,
// reasoning, history, links, uses); the Architecture incident memory has pieced
// together and why (`ArchitecturePicture`); and the Improvements its reviews
// recommend (`ImprovementsList`). The view and the open thought are page state
// kept through the host's query seam, like a settings section, so a view can be
// linked to: the learning review links a lesson to its thought this way.
//
// Vault pass (feature 20261002-second-brain-vault): a fifth view, the Wiki, reads
// incident memory as interlinked pages (`WikiView`), and the toolbar carries the two
// ways incident memory leaves Landfall: Download for Obsidian and Connect
// (`VaultActions`). A thought links to its wiki page and a lesson's wiki page
// links back to its why panel.
//
// UI overhaul (specs/20261018-ui-overhaul, User Story 6, T072 and T073): the page
// leads with its content. The in-page eyebrow, H1, description and card are gone
// (the description is an InfoTip beside the shell's title, `SecondBrainTitleInfo`),
// and the views share ONE toolbar row (`SecondBrainToolbar`): the views as tabs
// (Map, List, Wiki, Improvements), Search, a Filter popover, a "Use elsewhere"
// menu and, for an administrator, the primary "Add context". The Architecture view
// moved to the Architecture page: an old `view=architecture` address, and the
// links inside the wiki and the learning review, land there. The map takes the
// full width (its key is a popover) and its detail panel opens only for a
// selected thought. The List names its groups by incident name and keeps one line
// a thought.
import React, { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Drawer,
  EmptyState,
  IconButton,
  InfoTip,
  type MenuItemSpec,
} from '@landfall/warroom-ui';
import { href, orgHost } from '../../host';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useGrandbo } from './useGrandbo';
import { AddMemoryEntryForm } from './AddMemoryEntryForm';
import { BeliefWhyPanel, ContestedPill, MaturityPill } from './BeliefWhyPanel';
import { ImprovementsList } from './ImprovementsList';
import { MapLegend, SecondBrainMap } from './SecondBrainMap';
import { SecondBrainToolbar, ToolbarFilter, ToolbarSearch } from './SecondBrainToolbar';
import {
  ConnectBrainDialog,
  DownloadNote,
  openLandfallInBrowser,
  useVaultDownload,
} from './VaultActions';
import { WikiView } from './wiki/WikiView';
import {
  CATEGORY_LABEL,
  ROOT_ID,
  buildMindMap,
  incidentNames,
  listGroupLabel,
  subjectLabel as mapSubjectLabel,
  thoughtId,
} from './mindmap';
import {
  MATURITY_LABEL,
  incidentsLabel,
  isRetired,
  learned,
  summaryWithoutTitle,
  withQuery,
} from './belief';
import type { GrandboEntry, Maturity, MemoryEntryStatus } from '../../api';
import './second-brain.css';

export function statusTone(
  status: MemoryEntryStatus,
): 'neutral' | 'danger' | 'warning' | 'success' {
  if (status === 'conflicted') return 'danger';
  if (status === 'downgraded') return 'warning';
  if (status === 'active') return 'success';
  return 'neutral';
}

export type SecondBrainView = 'map' | 'list' | 'wiki' | 'improvements';

export const SECOND_BRAIN_VIEWS: ReadonlyArray<{ id: SecondBrainView; label: string }> = [
  { id: 'map', label: 'Map' },
  { id: 'list', label: 'List' },
  { id: 'wiki', label: 'Wiki' },
  { id: 'improvements', label: 'Improvements' },
];

/** The view an address asks for; anything else is `fallback` (the map, or the list on a phone). */
export function viewFromQuery(
  value: string | undefined,
  fallback: SecondBrainView = 'map',
): SecondBrainView {
  return SECOND_BRAIN_VIEWS.some((v) => v.id === value) ? (value as SecondBrainView) : fallback;
}

/**
 * `view=architecture` was this page's fifth view until specs/20261018-ui-overhaul
 * moved the picture to the Architecture page. An old link, a bookmark or a wiki
 * page that still carries it is sent there rather than answered with the map.
 */
export function isLegacyArchitectureView(value: string | undefined): boolean {
  return value === 'architecture';
}

/** The hop for such an address. It replaces the old address in history, so Back leaves it behind instead of looping. */
export function leaveLegacyArchitectureView(slug: string): void {
  orgHost().navigate(href.architecture(slug), { replace: true });
}

/**
 * The address after choosing a view. The view is always written, so a phone that chose the
 * map keeps it; the wiki's own address (its page, a lesson or an incident it was asked to
 * find) leaves with it. The open thought belongs to the map and the list only: Wiki and
 * Improvements do not read it, so it leaves the address there and comes back with the list.
 */
export function viewQueryPatch(next: SecondBrainView, selectedId: string | null): Record<string, string | undefined> {
  const thought = next === 'map' || next === 'list' ? (selectedId ?? undefined) : undefined;
  return next === 'wiki'
    ? { view: next, thought }
    : { view: next, thought, page: undefined, entry: undefined, incident: undefined };
}

/** The map needs about 700px, so a phone opens the list. */
const PHONE_QUERY = '(max-width: 719px)';

function defaultView(): SecondBrainView {
  try {
    return typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(PHONE_QUERY).matches
      ? 'list'
      : 'map';
  } catch {
    return 'map';
  }
}

/** What the page is for, beside the shell's title (the page's own heading is the shell's). */
export const SECOND_BRAIN_INFO = 'What the organization learned from resolved incidents.';

export function SecondBrainTitleInfo(): React.ReactElement {
  return <InfoTip label="About incident memory">{SECOND_BRAIN_INFO}</InfoTip>;
}

/** The maturities a person can filter to. Retired has its own switch, in the list. */
const MATURITY_FILTERS: readonly Maturity[] = ['seedling', 'growing', 'established'];

/**
 * Where "Open wiki page" points for a thought: the Wiki view, asked for the
 * lesson by its entry id (`entry=`). Never by its title: two lessons can
 * share one (a retired lesson and the one learned again later), and a title
 * would open whichever came first.
 */
export function wikiHrefForThought(slug: string, entry: Pick<GrandboEntry, 'id'>): string {
  return withQuery(href.grandbo(slug), { view: 'wiki', entry: entry.id });
}

/** A plain click is handled in the page; a click with a modifier is left to the browser (a new tab). */
const plainClick = (e: React.MouseEvent): boolean =>
  !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0;

export interface ThoughtRowProps {
  entry: GrandboEntry;
  expanded: boolean;
  onToggle: () => void;
  /** The address of the thought's wiki page; with it the open row offers "Open wiki page". */
  wikiHref?: string;
  onOpenWiki?: () => void;
  children?: React.ReactNode;
}

/**
 * One thought in the list, on one line: what it says, how far to trust it and
 * how many incidents it rests on. Opening it shows the rest of its summary, the
 * link to its wiki page and the why panel (which carries its lens).
 */
export function ThoughtRow({
  entry,
  expanded,
  onToggle,
  wikiHref,
  onOpenWiki,
  children,
}: ThoughtRowProps): React.ReactElement {
  const l = learned(entry);
  const summary = summaryWithoutTitle(entry);
  return (
    <div className={`sb-row${expanded ? ' sb-row--open' : ''}`} data-testid="thought-row">
      <button type="button" className="sb-row-head" onClick={onToggle} aria-expanded={expanded}>
        <span className="sb-row-title">{entry.title}</span>
        <span className="sb-row-facts">
          <MaturityPill maturity={l.maturity} />
          {l.contested && <ContestedPill />}
          {entry.status === 'conflicted' && (
            <Badge small tone={statusTone(entry.status)}>
              {entry.status}
            </Badge>
          )}
          <span className="sb-row-count">{incidentsLabel(entry)}</span>
        </span>
      </button>
      {expanded && (
        <div className="sb-row-detail">
          {summary && <p className="sb-row-summary">{summary}</p>}
          {wikiHref && (
            <a
              className="sb-link sb-row-wiki"
              href={wikiHref}
              aria-label={`Open wiki page: ${entry.title}`}
              onClick={(e) => {
                if (!onOpenWiki || !plainClick(e)) return;
                e.preventDefault();
                onOpenWiki();
              }}
            >
              Open wiki page
            </a>
          )}
          {children}
        </div>
      )}
    </div>
  );
}

export function GrandboPage({ slug }: { slug: string }): React.ReactElement {
  const { entries, canAdminister, isLoading, error, correct, remove, retire, create, saving } =
    useGrandbo(slug);
  // specs/20261018-ui-overhaul: the Resources page links here with `&q=<entity id>`;
  // start the search from it so that link lands on the matching thoughts.
  const [query, setQuery] = useState(() => orgHost().readQuery('q') ?? '');
  const [maturityFilter, setMaturityFilter] = useState<Set<Maturity>>(new Set());
  const [showRetired, setShowRetired] = useState(false);
  const [addingEntry, setAddingEntry] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const download = useVaultDownload(slug);
  const [legacyArchitecture] = useState(() =>
    isLegacyArchitectureView(orgHost().readQuery('view')),
  );
  const [view, setViewState] = useState<SecondBrainView>(() =>
    viewFromQuery(orgHost().readQuery('view'), defaultView()),
  );
  const [selectedId, setSelectedState] = useState<string | null>(
    () => orgHost().readQuery('thought') ?? null,
  );
  const [focusId, setFocusId] = useState<string>(() => {
    const thought = orgHost().readQuery('thought');
    return thought ? thoughtId(thought) : ROOT_ID;
  });

  // An old link to the architecture view lands on the Architecture page.
  useEffect(() => {
    if (legacyArchitecture) leaveLegacyArchitectureView(slug);
  }, [legacyArchitecture, slug]);

  const setView = (next: SecondBrainView): void => {
    setViewState(next);
    orgHost().writeQuery(viewQueryPatch(next, selectedId));
  };
  const setSelectedId = (id: string | null): void => {
    setSelectedState(id);
    orgHost().writeQuery({ thought: id ?? undefined });
  };

  /** Search and the maturity chips; retired thoughts are handled per view below. */
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (
        q &&
        !`${e.title} ${e.summary} ${e.subjectKey} ${e.tags.join(' ')}`.toLowerCase().includes(q)
      )
        return false;
      if (maturityFilter.size > 0 && !isRetired(e) && !maturityFilter.has(learned(e).maturity))
        return false;
      return true;
    });
  }, [entries, query, maturityFilter]);

  const live = useMemo(() => matching.filter((e) => !isRetired(e)), [matching]);
  const retiredCount = matching.length - live.length;
  const listed = showRetired ? matching : live;
  // A group takes the name of its incident from any thought of that incident that has one.
  const names = useMemo(() => incidentNames(entries), [entries]);

  const grouped = useMemo(() => {
    const groups = new Map<string, GrandboEntry[]>();
    for (const entry of listed) {
      const key = listGroupLabel(entry, names);
      const existing = groups.get(key);
      if (existing) existing.push(entry);
      else groups.set(key, [entry]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [listed, names]);

  // The map is what incident memory holds now: retired thoughts are left off it.
  const root = useMemo(() => buildMindMap(live, 'Incident memory'), [live]);
  // Looked up in everything, so a retired thought reached by a link still opens.
  const selected = selectedId ? (entries.find((e) => e.id === selectedId) ?? null) : null;

  /** Open a thought from a link (another thought, an improvement's lesson). */
  const openThought = (entryId: string): void => {
    const target = entries.find((e) => e.id === entryId);
    if (target && isRetired(target)) setShowRetired(true);
    setSelectedId(entryId);
    setFocusId(thoughtId(entryId));
    if (view !== 'map' && view !== 'list') setView(defaultView());
  };

  /** From a thought to its wiki page: the Wiki view finds the lesson page of this entry. */
  const openWiki = (entry: GrandboEntry): void => {
    orgHost().writeQuery({
      view: 'wiki',
      entry: entry.id,
      incident: undefined,
      page: undefined,
      thought: undefined,
    });
    setSelectedState(null);
    setViewState('wiki');
  };

  /** From a lesson's wiki page to its why panel: the list, with that thought open. */
  const openWhy = (entryId: string): void => {
    const target = entries.find((e) => e.id === entryId);
    if (target && isRetired(target)) setShowRetired(true);
    setQuery('');
    setMaturityFilter(new Set());
    setViewState('list');
    setSelectedState(entryId);
    setFocusId(thoughtId(entryId));
    orgHost().writeQuery({
      view: 'list',
      thought: entryId,
      page: undefined,
      entry: undefined,
      incident: undefined,
    });
  };

  const toggleMaturity = (m: Maturity): void => {
    const next = new Set(maturityFilter);
    if (next.has(m)) next.delete(m);
    else next.add(m);
    setMaturityFilter(next);
  };

  const why = (entry: GrandboEntry, hideClaim: boolean): React.ReactElement => (
    <BeliefWhyPanel
      key={entry.id}
      slug={slug}
      entry={entry}
      canAdminister={canAdminister}
      busy={saving}
      hideClaim={hideClaim}
      // In the list the row above carries the link; beside the map the panel does.
      wikiHref={hideClaim ? undefined : wikiHrefForThought(slug, entry)}
      onOpenWiki={() => openWiki(entry)}
      onCorrect={(patch) => correct(entry.id, patch).then(() => undefined)}
      onRetire={(reason) => retire(entry.id, reason).then(() => undefined)}
      onDelete={async () => {
        await remove(entry.id);
        setSelectedId(null);
        if (focusId === thoughtId(entry.id)) setFocusId(ROOT_ID);
      }}
      onOpenThought={openThought}
    />
  );

  if (legacyArchitecture) {
    return (
      <div className="sb-page">
        <EmptyState
          compact
          title="The architecture picture moved"
          hint="It is on the Architecture page now."
          action={
            <a
              className="sb-link"
              href={href.architecture(slug)}
              onClick={(e) => orgHost().handleLinkClick(e, href.architecture(slug))}
            >
              Open the Architecture page
            </a>
          }
        />
      </div>
    );
  }

  const thoughts = view === 'map' || view === 'list';
  const downloadWorking = download.state.status === 'working';
  const elsewhere: MenuItemSpec[] = [
    {
      id: 'download',
      label: downloadWorking ? 'Preparing the download' : 'Download for Obsidian',
      onSelect: () => {
        if (!downloadWorking) void download.start();
      },
    },
    { id: 'connect', label: 'Connect', onSelect: () => setConnecting(true) },
  ];
  const primary =
    canAdminister && thoughts && !isLoading && !error
      ? { label: 'Add context', onClick: () => setAddingEntry(true) }
      : undefined;

  /** The one toolbar row, with what the view that owns it puts in it; a failed download is told right under it. */
  const toolbar = (controls?: React.ReactNode): React.ReactElement => (
    <>
      <SecondBrainToolbar
        views={SECOND_BRAIN_VIEWS.map((v) => ({
          ...v,
          href: withQuery(href.grandbo(slug), { view: v.id }),
        }))}
        view={view}
        onView={(id) => setView(id as SecondBrainView)}
        controls={controls}
        elsewhere={elsewhere}
        primary={primary}
      />
      <DownloadNote
        state={download.state}
        onDismiss={download.dismiss}
        onRetry={() => void download.start()}
        onOpenInBrowser={openLandfallInBrowser}
      />
    </>
  );

  const filterCount = maturityFilter.size + (view === 'list' && showRetired ? 1 : 0);
  const thoughtControls =
    thoughts && entries.length > 0 ? (
      <>
        <ToolbarSearch
          value={query}
          onChange={setQuery}
          label="Search incident memory"
          placeholder="Search thoughts"
        />
        <ToolbarFilter active={filterCount} label="Filter thoughts">
          <div className="sb-filter" role="group" aria-label="Show only thoughts at this maturity">
            {MATURITY_FILTERS.map((m) => (
              <button
                key={m}
                type="button"
                className="sb-chip"
                aria-pressed={maturityFilter.has(m)}
                onClick={() => toggleMaturity(m)}
              >
                {MATURITY_LABEL[m]}
              </button>
            ))}
            {view === 'list' && (
              <button
                type="button"
                className="sb-chip"
                aria-pressed={showRetired}
                onClick={() => setShowRetired((v) => !v)}
              >
                Show retired
                <span className="sb-chip-count">{retiredCount}</span>
              </button>
            )}
          </div>
        </ToolbarFilter>
      </>
    ) : null;

  const renderThoughts = (): React.ReactNode =>
    isLoading ? (
      <SkeletonLines count={3} />
    ) : error ? (
      <ApiErrorNotice
        error={error}
        fallback="Could not load incident memory."
        what="org memory"
      />
    ) : entries.length === 0 ? (
      <EmptyState
        compact
        title="Nothing learned yet."
        hint="This fills in by itself as incidents are resolved."
      />
    ) : view === 'map' ? (
      live.length === 0 && !selected ? (
        <EmptyState
          compact
          title={
            retiredCount > 0 && maturityFilter.size === 0 && !query.trim()
              ? 'Every thought here is retired. The list can show them.'
              : 'Nothing matches your search or filters.'
          }
        />
      ) : (
        <div className={`sb-layout${selected ? ' sb-layout--open' : ''}`}>
          <SecondBrainMap
            slug={slug}
            root={root}
            focusId={focusId}
            onFocus={setFocusId}
            selectedEntryId={selectedId}
            onSelect={(entry) => setSelectedId(entry ? entry.id : null)}
            legend={<MapLegend entries={live} retired={retiredCount} />}
          />
          {selected && (
            <aside className="sb-panel" aria-label="The selected thought">
              <div className="sb-panel-head">
                <span className="ds-label sb-thought-subject">
                  {selected.subjectType === 'other'
                    ? CATEGORY_LABEL.other
                    : `${CATEGORY_LABEL[selected.subjectType]} · ${mapSubjectLabel(selected)}`}
                </span>
                <IconButton
                  label="Close the selected thought"
                  className="sb-panel-close"
                  onClick={() => setSelectedId(null)}
                >
                  <span aria-hidden="true">{'×'}</span>
                </IconButton>
              </div>
              {why(selected, false)}
              {selected.tags.length > 0 && (
                <div className="sb-thought-tags" aria-label="Tags">
                  {selected.tags.map((tag) => (
                    <span key={tag} className="sb-thought-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </aside>
          )}
        </div>
      )
    ) : grouped.length === 0 ? (
      <EmptyState
        compact
        title={
          retiredCount > 0 && !showRetired
            ? 'Nothing else matches.'
            : 'Nothing matches your search or filters.'
        }
        hint={
          retiredCount > 0 && !showRetired
            ? 'Retired thoughts are hidden. "Show retired" in the filter brings them back.'
            : undefined
        }
      />
    ) : (
      grouped.map(([subject, groupEntries]) => (
        <div key={subject} className="sb-group">
          <span className="ds-label sb-group-label">{subject}</span>
          <div className="sb-rows-box">
            {groupEntries.map((entry) => (
              <ThoughtRow
                key={entry.id}
                entry={entry}
                expanded={selectedId === entry.id}
                onToggle={() => setSelectedId(selectedId === entry.id ? null : entry.id)}
                wikiHref={wikiHrefForThought(slug, entry)}
                onOpenWiki={() => openWiki(entry)}
              >
                {why(entry, true)}
              </ThoughtRow>
            ))}
          </div>
        </div>
      ))
    );

  return (
    <div className="sb-page">
      {view === 'wiki' ? (
        <WikiView
          slug={slug}
          toolbar={toolbar}
          onOpenWhy={openWhy}
          onOpenArchitecture={() => orgHost().navigate(href.architecture(slug))}
        />
      ) : view === 'improvements' ? (
        <ImprovementsList slug={slug} toolbar={toolbar} onOpenThought={openThought} />
      ) : (
        <>
          {toolbar(thoughtControls)}
          {renderThoughts()}
        </>
      )}

      {connecting && <ConnectBrainDialog slug={slug} onClose={() => setConnecting(false)} />}
      <Drawer
        open={addingEntry && Boolean(primary)}
        onOpenChange={(open) => !open && setAddingEntry(false)}
        title="Add context"
        size="sm"
      >
        <AddMemoryEntryForm
          busy={saving}
          onCancel={() => setAddingEntry(false)}
          onSubmit={async (input) => {
            await create(input);
            setAddingEntry(false);
          }}
        />
      </Drawer>
    </div>
  );
}
