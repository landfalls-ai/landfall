// GrandboPage — was OrgMemoryPanel.tsx (feature 054 Story 6's admin UI),
// relocated + extended for the Grandbo Context Lake Explorer epic
// (specs/20260818-180433-grandbo-context-lake-explorer).
//
// Brand pass (2026-08-19): the page named after the character finally shows
// her. `grandbo.svg` is copied verbatim from
// apps/marketing/src/assets/figures-catalogue/ — apps/web cannot import across
// another Vite app's `src/` boundary, so a byte-identical copy is the
// established route (see AuthBrandHeader.tsx:1-21 / feature 103 research R5).
//
// Second brain pass (operator, 2026-10-02): the destination is called the
// company second brain, and it opens as a MIND MAP a person drills into
// (`SecondBrainMap`, laid out by `mindmap.ts`).
//
// Learning pass (feature 20261002-second-brain-learning-cycle): the brain now
// learns by itself after every incident, with no approval step, so this page is
// where a person looks into it. Four views, one toggle: the Map and the List of
// thoughts, each thought opening a why panel (`BeliefWhyPanel`: evidence,
// reasoning, history, links, uses); the Architecture the brain has pieced
// together and why (`ArchitecturePicture`); and the Improvements its reviews
// recommend (`ImprovementsList`). The view and the open thought are page state
// kept through the host's query seam, like a settings section, so a view can be
// linked to: the learning review links a lesson to its thought this way.
//
// Vault pass (feature 20261002-second-brain-vault): a fifth view, the Wiki, reads
// the brain as interlinked pages (`WikiView`), and the toolbar carries the two
// ways the brain leaves Landfall: Download for Obsidian and Connect
// (`VaultActions`). A thought links to its wiki page and a lesson's wiki page
// links back to its why panel.
import React, { useMemo, useState } from 'react';
import { Badge, Button, SectionLabel } from '@landfall/warroom-ui';
import grandboFigure from '../../assets/figures-catalogue/grandbo.svg';
import { href, orgHost } from '../../host';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useGrandbo } from './useGrandbo';
import { AddMemoryEntryForm } from './AddMemoryEntryForm';
import { BeliefWhyPanel, ContestedPill, MaturityPill } from './BeliefWhyPanel';
import { ArchitecturePicture } from './ArchitecturePicture';
import { ImprovementsList } from './ImprovementsList';
import { SecondBrainMap } from './SecondBrainMap';
import { ConnectBrainDialog, DownloadNote, openLandfallInBrowser, useVaultDownload } from './VaultActions';
import { WikiView } from './wiki/WikiView';
import { CATEGORY_LABEL, CATEGORY_ORDER, ROOT_ID, buildMindMap, listGroupLabel, subjectLabel as mapSubjectLabel, thoughtId } from './mindmap';
import { LENS_LABEL, MATURITY_LABEL, incidentsLabel, isRetired, learned, withQuery } from './belief';
import type { GrandboEntry, Maturity, MemoryEntryStatus } from '../../api';
import './second-brain.css';

export function statusTone(status: MemoryEntryStatus): 'neutral' | 'danger' | 'warning' | 'success' {
  if (status === 'conflicted') return 'danger';
  if (status === 'downgraded') return 'warning';
  if (status === 'active') return 'success';
  return 'neutral';
}

export type SecondBrainView = 'map' | 'list' | 'wiki' | 'architecture' | 'improvements';

export const SECOND_BRAIN_VIEWS: ReadonlyArray<{ id: SecondBrainView; label: string }> = [
  { id: 'map', label: 'Map' },
  { id: 'list', label: 'List' },
  { id: 'wiki', label: 'Wiki' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'improvements', label: 'Improvements' },
];

/** The view an address asks for; anything else is the map. */
export function viewFromQuery(value: string | undefined): SecondBrainView {
  return SECOND_BRAIN_VIEWS.some((v) => v.id === value) ? (value as SecondBrainView) : 'map';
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
const plainClick = (e: React.MouseEvent): boolean => !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0;

export interface ThoughtRowProps {
  entry: GrandboEntry;
  expanded: boolean;
  onToggle: () => void;
  /** The address of the thought's wiki page; with it the row offers "Open wiki page". */
  wikiHref?: string;
  onOpenWiki?: () => void;
  children?: React.ReactNode;
}

/** One thought in the list: what it says and how far to trust it. Opening it shows why. */
export function ThoughtRow({ entry, expanded, onToggle, wikiHref, onOpenWiki, children }: ThoughtRowProps): React.ReactElement {
  const l = learned(entry);
  return (
    <div className={`sb-row${expanded ? ' sb-row--open' : ''}`} data-testid="thought-row">
      <div className="sb-row-head">
        <button type="button" className="sb-row-main" onClick={onToggle} aria-expanded={expanded}>
          <b>{entry.title}</b>
          <span className="sb-row-summary">{entry.summary}</span>
        </button>
        <span className="sb-row-facts">
          <MaturityPill maturity={l.maturity} />
          {l.lens && <span className="sb-pill sb-pill--lens">{LENS_LABEL[l.lens]}</span>}
          {l.contested && <ContestedPill />}
          {entry.status === 'conflicted' && (
            <Badge small tone={statusTone(entry.status)}>
              {entry.status}
            </Badge>
          )}
          <span className="sb-row-count">{incidentsLabel(entry)}</span>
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
        </span>
      </div>
      {expanded && <div className="sb-row-detail">{children}</div>}
    </div>
  );
}

/** What the panel beside the map says when no thought is selected: how to read the map, and what is in it. */
function MapGuide({ entries, retired }: { entries: GrandboEntry[]; retired: number }): React.ReactElement {
  return (
    <>
      <h2>How to read this</h2>
      <p className="sb-guide-text">
        The centre is where you are. Each branch is something this organization has learned about. Click a branch to go
        deeper, click a thought to see why the brain holds it, and click the centre to go back up.
      </p>
      <p className="sb-guide-text">
        A dotted outline marks a seedling: a thought only one incident supports so far. A heavier outline marks an
        established one. A red outline marks a thought another one contradicts.
        {retired > 0 ? ` ${retired} retired ${retired === 1 ? 'thought is' : 'thoughts are'} left off the map; the list can show ${retired === 1 ? 'it' : 'them'}.` : ''}
      </p>
      <ul className="sb-legend">
        {CATEGORY_ORDER.filter((c) => entries.some((e) => e.subjectType === c)).map((c) => (
          <li key={c}>
            <span className={`sb-legend-dot sb-legend-dot--${c}`} aria-hidden="true" />
            {CATEGORY_LABEL[c]}
            <span className="sb-legend-count">{entries.filter((e) => e.subjectType === c).length}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function GrandboPage({ slug }: { slug: string }): React.ReactElement {
  const { entries, canAdminister, isLoading, error, correct, remove, retire, create, saving } = useGrandbo(slug);
  const [query, setQuery] = useState('');
  const [maturityFilter, setMaturityFilter] = useState<Set<Maturity>>(new Set());
  const [showRetired, setShowRetired] = useState(false);
  const [addingEntry, setAddingEntry] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const download = useVaultDownload(slug);
  const [view, setViewState] = useState<SecondBrainView>(() => viewFromQuery(orgHost().readQuery('view')));
  const [selectedId, setSelectedState] = useState<string | null>(() => orgHost().readQuery('thought') ?? null);
  const [focusId, setFocusId] = useState<string>(() => {
    const thought = orgHost().readQuery('thought');
    return thought ? thoughtId(thought) : ROOT_ID;
  });

  const setView = (next: SecondBrainView): void => {
    setViewState(next);
    // The wiki's own address (its page, a lesson or an incident it was asked to find) leaves with it.
    orgHost().writeQuery(next === 'wiki' ? { view: next } : { view: next === 'map' ? undefined : next, page: undefined, entry: undefined, incident: undefined });
  };
  const setSelectedId = (id: string | null): void => {
    setSelectedState(id);
    orgHost().writeQuery({ thought: id ?? undefined });
  };

  /** Search and the maturity chips; retired thoughts are handled per view below. */
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (q && !`${e.title} ${e.summary} ${e.subjectKey} ${e.tags.join(' ')}`.toLowerCase().includes(q)) return false;
      if (maturityFilter.size > 0 && !isRetired(e) && !maturityFilter.has(learned(e).maturity)) return false;
      return true;
    });
  }, [entries, query, maturityFilter]);

  const live = useMemo(() => matching.filter((e) => !isRetired(e)), [matching]);
  const retiredCount = matching.length - live.length;
  const listed = showRetired ? matching : live;

  const grouped = useMemo(() => {
    const groups = new Map<string, GrandboEntry[]>();
    for (const entry of listed) {
      const key = listGroupLabel(entry);
      const existing = groups.get(key);
      if (existing) existing.push(entry);
      else groups.set(key, [entry]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [listed]);

  // The map is what the brain holds now: retired thoughts are left off it.
  const root = useMemo(() => buildMindMap(live, 'Second brain'), [live]);
  // Looked up in everything, so a retired thought reached by a link still opens.
  const selected = selectedId ? (entries.find((e) => e.id === selectedId) ?? null) : null;

  /** Open a thought from a link (another thought, an improvement's lesson). */
  const openThought = (entryId: string): void => {
    const target = entries.find((e) => e.id === entryId);
    if (target && isRetired(target)) setShowRetired(true);
    setSelectedId(entryId);
    setFocusId(thoughtId(entryId));
    if (view !== 'map' && view !== 'list') setView('map');
  };

  /** From a thought to its wiki page: the Wiki view finds the lesson page of this entry. */
  const openWiki = (entry: GrandboEntry): void => {
    orgHost().writeQuery({ view: 'wiki', entry: entry.id, incident: undefined, page: undefined, thought: undefined });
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
    orgHost().writeQuery({ view: 'list', thought: entryId, page: undefined, entry: undefined, incident: undefined });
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

  const thoughts = view === 'map' || view === 'list';

  return (
    <div className="card" style={{ maxWidth: 'none' }}>
      <div className="ds-figurehead">
        <div className="ds-figurehead-text">
          {/* Same eyebrow the marketing site's org-memory section leads with
              (apps/marketing/src/App.tsx:466) — reused wording, not new copy. */}
          <SectionLabel className="ds-label--eyebrow" style={{ display: 'block' }}>
            Institutional memory
          </SectionLabel>
          <h1 style={{ marginTop: 6 }}>Company second brain</h1>
          <p className="muted" style={{ marginBottom: 0 }}>
            What this organization has learned across past incidents. The brain learns by itself after every resolved
            incident, from findings the room admitted, and every thought can show why it is held.
          </p>
        </div>
        <img
          src={grandboFigure}
          alt="Grandbo, Landfall's pixel-art institutional-memory mascot: a grandmother in a tactical vest and headband, a knitting needle through her bun, arms folded."
          className="ds-figurehead-figure"
          width={44}
          height={78}
          loading="lazy"
          decoding="async"
        />
      </div>

      <div className="sb-toolbar">
        <div className="sb-view" role="group" aria-label="How to show the second brain">
          {SECOND_BRAIN_VIEWS.map((v) => (
            <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => setView(v.id)}>
              {v.label}
            </button>
          ))}
        </div>
        {thoughts && entries.length > 0 && (
          <>
            <input
              type="search"
              placeholder="Search title, summary, subject or tag"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search the second brain"
            />
            <div className="sb-chips" role="group" aria-label="Show only thoughts at this maturity">
              {MATURITY_FILTERS.map((m) => (
                <button key={m} type="button" className="sb-chip" aria-pressed={maturityFilter.has(m)} onClick={() => toggleMaturity(m)}>
                  {MATURITY_LABEL[m]}
                </button>
              ))}
              {view === 'list' && (
                <button type="button" className="sb-chip" aria-pressed={showRetired} onClick={() => setShowRetired((v) => !v)}>
                  Show retired
                  <span className="sb-chip-count">{retiredCount}</span>
                </button>
              )}
            </div>
          </>
        )}
        <div className="sb-vault-actions">
          <Button small disabled={download.state.status === 'working'} onClick={() => void download.start()} title="Save the whole second brain as one archive you can open in Obsidian">
            {download.state.status === 'working' ? 'Preparing the download' : 'Download for Obsidian'}
          </Button>
          <Button small aria-haspopup="dialog" onClick={() => setConnecting(true)} title="Let an assistant or a coding agent read the second brain">
            Connect
          </Button>
        </div>
      </div>
      <DownloadNote state={download.state} onDismiss={download.dismiss} onRetry={() => void download.start()} onOpenInBrowser={openLandfallInBrowser} />
      {connecting && <ConnectBrainDialog slug={slug} onClose={() => setConnecting(false)} />}

      {view === 'wiki' ? (
        <WikiView slug={slug} onOpenWhy={openWhy} onOpenArchitecture={() => setView('architecture')} />
      ) : view === 'architecture' ? (
        <ArchitecturePicture slug={slug} />
      ) : view === 'improvements' ? (
        <ImprovementsList slug={slug} onOpenThought={openThought} />
      ) : isLoading ? (
        <SkeletonLines count={3} />
      ) : error ? (
        <ApiErrorNotice error={error} fallback="Could not load the company second brain." what="org memory" />
      ) : entries.length === 0 ? (
        <p className="sb-note">Nothing learned yet. This fills in by itself as incidents are resolved.</p>
      ) : view === 'map' ? (
        live.length === 0 && !selected ? (
          <p className="sb-note">
            {retiredCount > 0 && maturityFilter.size === 0 && !query.trim()
              ? 'Every thought here is retired. The list can show them.'
              : 'Nothing matches your search or filters.'}
          </p>
        ) : (
          <div className="sb-layout">
            <SecondBrainMap
              slug={slug}
              root={root}
              focusId={focusId}
              onFocus={setFocusId}
              selectedEntryId={selectedId}
              onSelect={(entry) => setSelectedId(entry ? entry.id : null)}
            />
            <aside className="sb-panel" aria-label={selected ? 'The selected thought' : 'How to read the map'}>
              {selected ? (
                <>
                  <span className="ds-label sb-thought-subject">
                    {selected.subjectType === 'other' ? CATEGORY_LABEL.other : `${CATEGORY_LABEL[selected.subjectType]} · ${mapSubjectLabel(selected)}`}
                  </span>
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
                </>
              ) : (
                <MapGuide entries={live} retired={retiredCount} />
              )}
            </aside>
          </div>
        )
      ) : grouped.length === 0 ? (
        <p className="sb-note">
          {retiredCount > 0 && !showRetired ? 'Nothing else matches. Retired thoughts are hidden; "Show retired" brings them back.' : 'Nothing matches your search or filters.'}
        </p>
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
      )}

      {canAdminister && thoughts && !isLoading && !error && (
        <div style={{ marginTop: 16 }}>
          {addingEntry ? (
            <AddMemoryEntryForm
              busy={saving}
              onCancel={() => setAddingEntry(false)}
              onSubmit={async (input) => {
                await create(input);
                setAddingEntry(false);
              }}
            />
          ) : (
            <Button variant="outline" small onClick={() => setAddingEntry(true)}>
              Add context
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
