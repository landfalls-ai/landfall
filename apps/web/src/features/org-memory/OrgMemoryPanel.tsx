// OrgMemoryPanel — Story 6's admin UI (feature 054). A list with confidence/
// status badges (mirrors VettingPanel.tsx's doc-row shape) + an inline edit
// form per selected entry (mirrors IdentityProviderSettings.tsx/
// ProviderDetail.tsx) + delete with a per-row busy state (mirrors
// Invitations.tsx's revokingId pattern). No client-side admin check — this
// renders for any org member; the server 403s a non-admin, shown via the
// existing ApiErrorNotice/humanizeApiError convention (R12).
import React, { useState } from 'react';
import { Badge, Button } from '../../ds';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useOrgMemory } from './useOrgMemory';
import type { MemoryEntry, MemoryEntryStatus } from '../../api';

export function statusTone(status: MemoryEntryStatus): 'neutral' | 'danger' | 'warning' | 'success' {
  if (status === 'conflicted') return 'danger';
  if (status === 'downgraded') return 'warning';
  if (status === 'active') return 'success';
  return 'neutral';
}

function EntryRow({
  entry,
  onSave,
  onDelete,
  busy,
}: {
  entry: MemoryEntry;
  onSave: (patch: { title?: string; summary?: string }) => Promise<void>;
  onDelete: () => Promise<void>;
  busy: boolean;
}): React.ReactElement {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(entry.title);
  const [summary, setSummary] = useState(entry.summary);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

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
    <div className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
      <span style={{ flex: 1, minWidth: 220 }}>
        <b>{entry.title}</b>
        <span className="ds-muted" style={{ display: 'block' }}>
          {entry.summary}
        </span>
      </span>
      <Badge small tone={entry.confidence === 'established' ? 'success' : 'neutral'}>
        {entry.confidence}
      </Badge>
      <Badge small tone={statusTone(entry.status)}>
        {entry.status}
      </Badge>
      <span className="ds-mono ds-muted">
        from {entry.sourceIncidentIds.length} incident{entry.sourceIncidentIds.length === 1 ? '' : 's'}
      </span>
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
    </div>
  );
}

export function OrgMemoryPanel({ slug }: { slug: string }): React.ReactElement {
  const { entries, isLoading, error, correct, remove, saving } = useOrgMemory(slug);

  if (isLoading) return <SkeletonLines count={3} />;
  if (error) return <ApiErrorNotice error={error} fallback="Could not load organization memory." what="org memory" />;

  return (
    // #988: was the design-system `Card`/`SectionLabel` (936px, all-caps
    // label) — the one outlier that made Org Memory's column visibly wider
    // than every other Settings tab. `Card` itself is untouched; it's the
    // shared canvas/widget idiom used elsewhere in the app, not a
    // Settings-specific one. The per-row `Button`s below are unchanged —
    // they're a deliberate, internally-consistent mini design of their own,
    // not part of this collision.
    <div className="card">
      <h1>Org memory</h1>
      <p className="muted">
        What this organization has learned across past incidents — extracted only from corroborated
        findings, never raw chatter. A downgraded entry stays visible: knowing a wrong conclusion was
        later corrected is itself worth keeping.
      </p>
      {entries.length === 0 ? (
        <p className="muted small">Nothing recorded yet — this fills in as incidents close.</p>
      ) : (
        entries.map((entry) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            busy={saving}
            onSave={(patch) => correct(entry.id, patch).then(() => undefined)}
            onDelete={() => remove(entry.id)}
          />
        ))
      )}
    </div>
  );
}
