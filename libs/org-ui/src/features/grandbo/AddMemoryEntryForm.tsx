// AddMemoryEntryForm.tsx — Grandbo epic Story 3 (an admin's direct,
// manually-authored entry). Only ever rendered when the caller's own
// `canAdminister` flag is true (FR-020) — the server independently 403s a
// non-admin regardless (FR-012), this is belt-and-suspenders on the client.
import React, { useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import type { MemorySubjectType } from '../../api';

const SUBJECT_TYPES: MemorySubjectType[] = ['service', 'dependency', 'alert_pattern', 'vendor', 'runbook', 'other'];

export function AddMemoryEntryForm({
  onSubmit,
  onCancel,
  busy,
}: {
  onSubmit: (input: { subjectType: MemorySubjectType; subjectKey: string; title: string; summary: string }) => Promise<void>;
  onCancel: () => void;
  busy: boolean;
}): React.ReactElement {
  const [subjectType, setSubjectType] = useState<MemorySubjectType>('other');
  const [subjectKey, setSubjectKey] = useState('');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');

  const canSubmit = subjectKey.trim().length > 0 && title.trim().length > 0 && summary.trim().length > 0;

  return (
    <div className="doc-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <label className="ds-label" htmlFor="grandbo-add-subject-type">
        Subject type
      </label>
      <select
        id="grandbo-add-subject-type"
        value={subjectType}
        onChange={(e) => setSubjectType(e.target.value as MemorySubjectType)}
        disabled={busy}
      >
        {SUBJECT_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <label className="ds-label" htmlFor="grandbo-add-subject-key">
        Subject (e.g. a service or vendor name)
      </label>
      <input id="grandbo-add-subject-key" value={subjectKey} onChange={(e) => setSubjectKey(e.target.value)} disabled={busy} />
      <label className="ds-label" htmlFor="grandbo-add-title">
        Title
      </label>
      <input id="grandbo-add-title" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
      <label className="ds-label" htmlFor="grandbo-add-summary">
        Summary
      </label>
      <textarea id="grandbo-add-summary" value={summary} onChange={(e) => setSummary(e.target.value)} disabled={busy} rows={3} />
      <div style={{ display: 'flex', gap: 8 }}>
        <Button
          variant="primary"
          small
          disabled={!canSubmit} busy={busy}
          onClick={async () => {
            await onSubmit({ subjectType, subjectKey: subjectKey.trim(), title: title.trim(), summary: summary.trim() });
            setSubjectKey('');
            setTitle('');
            setSummary('');
          }}
        >
          Add to the second brain
        </Button>
        <Button variant="ghost" small disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
