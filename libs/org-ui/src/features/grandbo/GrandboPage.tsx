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
import React, { useMemo, useState } from 'react';
import { Badge, Button, SectionLabel } from '@landfall/warroom-ui';
import grandboFigure from '../../assets/figures-catalogue/grandbo.svg';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useGrandbo } from './useGrandbo';
import { AddMemoryEntryForm } from './AddMemoryEntryForm';
import { GrandboEntryDetail } from './GrandboEntryDetail';
import type { GrandboEntry, MemoryConfidence, MemoryEntryStatus } from '../../api';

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
}: {
  slug: string;
  entry: GrandboEntry;
  onSave: (patch: { title?: string; summary?: string }) => Promise<void>;
  onDelete: () => Promise<void>;
  canAdminister: boolean;
  busy: boolean;
}): React.ReactElement {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(entry.title);
  const [summary, setSummary] = useState(entry.summary);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [expanded, setExpanded] = useState(false);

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

export function GrandboPage({ slug }: { slug: string }): React.ReactElement {
  const { entries, canAdminister, isLoading, error, correct, remove, create, saving } = useGrandbo(slug);
  const [query, setQuery] = useState('');
  const [confidenceFilter, setConfidenceFilter] = useState<Set<MemoryConfidence>>(new Set());
  const [statusFilter, setStatusFilter] = useState<Set<MemoryEntryStatus>>(new Set());
  const [addingEntry, setAddingEntry] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (q && !`${e.title} ${e.summary} ${e.subjectKey}`.toLowerCase().includes(q)) return false;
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

  function toggleFilter<T>(set: Set<T>, setSet: (s: Set<T>) => void, value: T): void {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setSet(next);
  }

  if (isLoading) return <SkeletonLines count={3} />;
  if (error) return <ApiErrorNotice error={error} fallback="Could not load organization memory." what="org memory" />;

  return (
    <div className="card" style={{ maxWidth: 'none' }}>
      <div className="ds-figurehead">
        <div className="ds-figurehead-text">
          {/* Same eyebrow the marketing site's org-memory section leads with
              (apps/marketing/src/App.tsx:466) — reused wording, not new copy. */}
          <SectionLabel className="ds-label--eyebrow" style={{ display: 'block' }}>
            Institutional memory
          </SectionLabel>
          <h1 style={{ marginTop: 6 }}>Grandbo</h1>
          <p className="muted" style={{ marginBottom: 0 }}>
            What this organization has learned across past incidents — extracted only from corroborated findings,
            never raw chatter, plus whatever an admin has added by hand. Each entry is filed under what its
            finding was about (a service, an alert, a vendor, or the incident it came from), and an entry whose
            finding never entered its incident's shared context is marked downgraded with that reason. A downgraded
            entry stays visible: knowing a wrong conclusion was later corrected is itself worth keeping.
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
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            <input
              type="search"
              placeholder="Search title, summary, or subject…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ flex: 1, minWidth: 220 }}
              aria-label="Search Grandbo"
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
