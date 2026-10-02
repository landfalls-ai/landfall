// GrandboPage — was OrgMemoryPanel.tsx (feature 054 Story 6's admin UI),
// relocated + extended for the Grandbo Context Lake Explorer epic
// (specs/20260818-180433-grandbo-context-lake-explorer). Same doc-row shape
// (mirrors VettingPanel.tsx) + inline edit form (mirrors
// IdentityProviderSettings.tsx/ProviderDetail.tsx) + delete with a per-row
// busy state (mirrors Invitations.tsx's revokingId pattern) — relocated and
// reskinned, not rebuilt (FR-002/R6). New: client-side search/filter/group
// (Story 2, R7), manual add gated on `canAdminister` (Story 3, R14/FR-020),
// and an expandable per-entry detail showing source + "used in" (Story 4).
//
// Brand pass (2026-08-19): the page named after the character finally shows
// her. `grandbo.svg` is copied verbatim from
// apps/marketing/src/assets/figures-catalogue/ — apps/web cannot import across
// another Vite app's `src/` boundary, so a byte-identical copy is the
// established route (see AuthBrandHeader.tsx:1-21 / feature 103 research R5).
// The placement mirrors the one the marketing site already uses and that
// already passed review there: Grandbo as the personification of institutional
// memory (figures-catalogue/README.md:18-20, App.tsx:462-489).
//
// Second brain pass (operator, 2026-10-02): the destination is now called the
// company second brain, and it opens as a MIND MAP a person drills into
// (`SecondBrainMap`, laid out by `mindmap.ts`): kinds of things, then the thing,
// then the thoughts about it, then what each thought connects to. The list is
// still here, one click away, with everything it could do before. Search and the
// filters apply to both views.
import React, { useMemo, useState } from 'react';
import { Badge, Button, SectionLabel } from '@landfall/warroom-ui';
import grandboFigure from '../../assets/figures-catalogue/grandbo.svg';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useGrandbo } from './useGrandbo';
import { AddMemoryEntryForm } from './AddMemoryEntryForm';
import { GrandboEntryDetail } from './GrandboEntryDetail';
import { SecondBrainMap } from './SecondBrainMap';
import { CATEGORY_LABEL, CATEGORY_ORDER, ROOT_ID, buildMindMap, subjectLabel as mapSubjectLabel, thoughtId } from './mindmap';
import type { GrandboEntry, MemoryConfidence, MemoryEntryStatus } from '../../api';
import './second-brain.css';

export function statusTone(status: MemoryEntryStatus): 'neutral' | 'danger' | 'warning' | 'success' {
  if (status === 'conflicted') return 'danger';
  if (status === 'downgraded') return 'warning';
  if (status === 'active') return 'success';
  return 'neutral';
}

const CONFIDENCE_OPTIONS: MemoryConfidence[] = ['established', 'unconfirmed'];
// 'deleted' is never in scope here — the member-facing entries route already
// excludes it server-side (FR-007); offering it as a filter option would
// imply results a search could ever actually return.
const STATUS_OPTIONS: MemoryEntryStatus[] = ['active', 'conflicted', 'downgraded'];

function subjectLabel(entry: GrandboEntry): string {
  return `${entry.subjectType}: ${entry.subjectKey}`;
}

function EntryRow({
  slug,
  entry,
  onSave,
  onDelete,
  canAdminister,
  busy,
  defaultExpanded = false,
}: {
  slug: string;
  entry: GrandboEntry;
  onSave: (patch: { title?: string; summary?: string }) => Promise<void>;
  onDelete: () => Promise<void>;
  canAdminister: boolean;
  busy: boolean;
  /** Open with the source and "used in" detail showing (the map's thought panel). */
  defaultExpanded?: boolean;
}): React.ReactElement {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(entry.title);
  const [summary, setSummary] = useState(entry.summary);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (editing) {
    return (
      <div className="doc-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
        <textarea value={summary} onChange={(e) => setSummary(e.target.value)} disabled={busy} rows={3} />
        <div style={{ display: 'flex', gap: 8 }}>
          <Button
            variant="primary"
            small
            disabled={busy}
            onClick={async () => {
              await onSave({ title, summary });
              setEditing(false);
            }}
          >
            Save
          </Button>
          <Button variant="ghost" small disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          style={{ flex: 1, minWidth: 220, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          <b>{entry.title}</b>
          <span className="ds-muted" style={{ display: 'block' }}>
            {entry.summary}
          </span>
        </button>
        <Badge small tone={entry.confidence === 'established' ? 'success' : 'neutral'}>
          {entry.confidence}
        </Badge>
        <Badge small tone={statusTone(entry.status)}>
          {entry.status}
        </Badge>
        <span className="ds-mono ds-muted">
          {entry.createdByName ? 'added by hand' : `from ${entry.sourceIncidents.length} incident${entry.sourceIncidents.length === 1 ? '' : 's'}`}
        </span>
        <Button variant="ghost" small onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Hide details' : 'Details'}
        </Button>
        {canAdminister && (
          <>
            <Button variant="ghost" small disabled={busy} onClick={() => setEditing(true)}>
              Edit
            </Button>
            {confirmingDelete ? (
              <>
                <Button
                  variant="ghost"
                  small
                  disabled={busy}
                  onClick={async () => {
                    await onDelete();
                    setConfirmingDelete(false);
                  }}
                >
                  Confirm delete
                </Button>
                <Button variant="ghost" small disabled={busy} onClick={() => setConfirmingDelete(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="ghost" small disabled={busy} onClick={() => setConfirmingDelete(true)}>
                Delete
              </Button>
            )}
          </>
        )}
      </div>
      {expanded && <GrandboEntryDetail slug={slug} entry={entry} />}
    </>
  );
}

/** What the panel beside the map says when no thought is selected: how to read the map, and what is in it. */
function MapGuide({ entries }: { entries: GrandboEntry[] }): React.ReactElement {
  return (
    <>
      <h2>How to read this</h2>
      <p className="sb-guide-text">
        The centre is where you are. Each branch is something this organization has learned about. Click a branch to go
        deeper, click a thought to read it here, and click the centre to go back up.
      </p>
      <p className="sb-guide-text">
        Each thought is filed under what its finding was about: a service, a dependency, an alert, a vendor, a runbook,
        or the incident it came from. A dashed outline marks a thought that was later downgraded, a red one a thought
        in conflict. Both stay on the map: knowing a wrong conclusion was corrected is worth keeping.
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
  const { entries, canAdminister, isLoading, error, correct, remove, create, saving } = useGrandbo(slug);
  const [query, setQuery] = useState('');
  const [confidenceFilter, setConfidenceFilter] = useState<Set<MemoryConfidence>>(new Set());
  const [statusFilter, setStatusFilter] = useState<Set<MemoryEntryStatus>>(new Set());
  const [addingEntry, setAddingEntry] = useState(false);
  const [view, setView] = useState<'map' | 'list'>('map');
  const [focusId, setFocusId] = useState<string>(ROOT_ID);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (q && !`${e.title} ${e.summary} ${e.subjectKey} ${e.tags.join(' ')}`.toLowerCase().includes(q)) return false;
      if (confidenceFilter.size > 0 && !confidenceFilter.has(e.confidence)) return false;
      if (statusFilter.size > 0 && !statusFilter.has(e.status)) return false;
      return true;
    });
  }, [entries, query, confidenceFilter, statusFilter]);

  const grouped = useMemo(() => {
    const groups = new Map<string, GrandboEntry[]>();
    for (const entry of filtered) {
      const key = subjectLabel(entry);
      const existing = groups.get(key);
      if (existing) existing.push(entry);
      else groups.set(key, [entry]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [filtered]);

  const root = useMemo(() => buildMindMap(filtered, 'Second brain'), [filtered]);
  const selected = selectedId ? (filtered.find((e) => e.id === selectedId) ?? null) : null;

  function toggleFilter<T>(set: Set<T>, setSet: (s: Set<T>) => void, value: T): void {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setSet(next);
  }

  if (isLoading) return <SkeletonLines count={3} />;
  if (error) return <ApiErrorNotice error={error} fallback="Could not load the company second brain." what="org memory" />;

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
            What this organization has learned across past incidents, as a map you can walk. Thoughts come only from
            corroborated findings, never raw chatter, plus whatever an admin has added by hand.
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

      {entries.length === 0 ? (
        <p className="muted small">Nothing recorded yet — this fills in as incidents close.</p>
      ) : (
        <>
          <div className="sb-toolbar">
            <div className="sb-view" role="group" aria-label="How to show the second brain">
              <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>
                Map
              </button>
              <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                List
              </button>
            </div>
            <input
              type="search"
              placeholder="Search title, summary, subject or tag…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search the second brain"
            />
            {CONFIDENCE_OPTIONS.map((c) => (
              <label key={c} className="muted small" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={confidenceFilter.has(c)} onChange={() => toggleFilter(confidenceFilter, setConfidenceFilter, c)} />
                {c}
              </label>
            ))}
            {STATUS_OPTIONS.map((s) => (
              <label key={s} className="muted small" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={statusFilter.has(s)} onChange={() => toggleFilter(statusFilter, setStatusFilter, s)} />
                {s}
              </label>
            ))}
          </div>

          {grouped.length === 0 ? (
            <p className="muted small">Nothing matches your search or filters.</p>
          ) : view === 'map' ? (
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
                    <EntryRow
                      key={selected.id}
                      slug={slug}
                      entry={selected}
                      canAdminister={canAdminister}
                      busy={saving}
                      defaultExpanded
                      onSave={(patch) => correct(selected.id, patch).then(() => undefined)}
                      onDelete={async () => {
                        await remove(selected.id);
                        setSelectedId(null);
                        if (focusId === thoughtId(selected.id)) setFocusId(ROOT_ID);
                      }}
                    />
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
                  <MapGuide entries={filtered} />
                )}
              </aside>
            </div>
          ) : (
            grouped.map(([subject, groupEntries]) => (
              <div key={subject} style={{ marginBottom: 16 }}>
                <span className="ds-label" style={{ display: 'block', marginBottom: 4 }}>
                  {subject}
                </span>
                {groupEntries.map((entry) => (
                  <EntryRow
                    key={entry.id}
                    slug={slug}
                    entry={entry}
                    canAdminister={canAdminister}
                    busy={saving}
                    onSave={(patch) => correct(entry.id, patch).then(() => undefined)}
                    onDelete={() => remove(entry.id)}
                  />
                ))}
              </div>
            ))
          )}
        </>
      )}

      {canAdminister && (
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
