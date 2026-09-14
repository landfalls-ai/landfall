// AuditLogPanel — Settings → Audit log (feature 20260904-091743, US3). Filters
// live in the address so a view can be shared with another admin; the list is
// newest first with "load more"; export is a server-produced CSV or JSON file
// handed to the browser, and the export itself is recorded in the log.
import { orgHost } from '../../host';
import React, { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Badge, Button } from '@landfall/warroom-ui';
import { exportAudit, listAuditPage, type AuditExportFormat, type AuditFilter } from '../../api';

export function readAuditFilterFromUrl(search: string = orgHost().readSearch()): AuditFilter {
  const p = new URLSearchParams(search);
  const outcome = p.get('outcome');
  return {
    from: p.get('from') || undefined,
    to: p.get('to') || undefined,
    actorId: p.get('actor') || undefined,
    outcome: outcome === 'allowed' || outcome === 'denied' ? outcome : undefined,
    incidentId: p.get('incident') || undefined,
  };
}

/** Write the filter into the address without a navigation (a `navigate()` would remount the page). */
export function writeAuditFilterToUrl(filter: AuditFilter): void {
  // The host owns the address (P3b): the web rewrites the URL, the Edge
  // panel its destination state; `undefined` deletes a key.
  orgHost().writeQuery({
    from: filter.from || undefined,
    to: filter.to || undefined,
    actor: filter.actorId || undefined,
    outcome: filter.outcome || undefined,
    incident: filter.incidentId || undefined,
  });
}

function fmt(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function AuditLogPanel({ slug }: { slug: string }): React.ReactElement {
  const [filter, setFilter] = useState<AuditFilter>(() => readAuditFilterFromUrl());
  const [draft, setDraft] = useState<AuditFilter>(filter);
  const [exporting, setExporting] = useState<AuditExportFormat | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);

  useEffect(() => {
    writeAuditFilterToUrl(filter);
  }, [filter]);

  const query = useInfiniteQuery({
    queryKey: ['audit-log', slug, filter],
    queryFn: ({ pageParam }: { pageParam: string | null }) => listAuditPage(slug, filter, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  async function onExport(format: AuditExportFormat): Promise<void> {
    setExporting(format);
    setExportNote(null);
    try {
      const { blob, filename, capped } = await exportAudit(slug, filter, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportNote(capped ? 'The export hit its cap of 10,000 entries; narrow the filter for the rest.' : `Exported ${filename}.`);
      void query.refetch();
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(null);
    }
  }

  return (
    <section className="card" data-testid="audit-log-panel" style={{ maxWidth: 'none' }}>
      <h2>Audit log</h2>
      <p className="muted small">
        Every security-relevant action in this organization, newest first. Exports are recorded here too.
      </p>
      <form
        className="od-filter-row"
        // The global `form` rule stacks fields in a column; this one is a row.
        style={{ display: 'flex', flexDirection: 'row', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          setFilter(draft);
        }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 0 }}>
          From
          <input type="datetime-local" value={draft.from ? draft.from.slice(0, 16) : ''} onChange={(e) => setDraft({ ...draft, from: e.target.value ? new Date(e.target.value).toISOString() : undefined })} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 0 }}>
          To
          <input type="datetime-local" value={draft.to ? draft.to.slice(0, 16) : ''} onChange={(e) => setDraft({ ...draft, to: e.target.value ? new Date(e.target.value).toISOString() : undefined })} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 0 }}>
          Actor id
          <input type="text" value={draft.actorId ?? ''} placeholder="user or system id" onChange={(e) => setDraft({ ...draft, actorId: e.target.value || undefined })} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 0 }}>
          Outcome
          <select value={draft.outcome ?? ''} onChange={(e) => setDraft({ ...draft, outcome: (e.target.value || undefined) as AuditFilter['outcome'] })}>
            <option value="">any</option>
            <option value="allowed">allowed</option>
            <option value="denied">denied</option>
          </select>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 0 }}>
          Incident id
          <input type="text" value={draft.incidentId ?? ''} onChange={(e) => setDraft({ ...draft, incidentId: e.target.value || undefined })} />
        </label>
        <Button variant="primary" small type="submit">
          Apply
        </Button>
        <Button variant="outline" small onClick={() => void onExport('csv')} disabled={exporting !== null}>
          {exporting === 'csv' ? 'Exporting…' : 'Export CSV'}
        </Button>
        <Button variant="outline" small onClick={() => void onExport('json')} disabled={exporting !== null}>
          {exporting === 'json' ? 'Exporting…' : 'Export JSON'}
        </Button>
      </form>
      {exportNote && <p className="muted small" data-testid="audit-export-note">{exportNote}</p>}
      {query.isError && <p className="error">{query.error instanceof Error ? query.error.message : 'Could not load the audit log'}</p>}
      <div className="table-wrap">
        <table className="od-table" data-testid="audit-log-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id ?? `${r.occurredAt}-${r.action}`}>
                <td className="mono">{fmt(r.occurredAt)}</td>
                <td>
                  {r.actorDisplayName ?? r.actorId} <span className="muted small">· {r.actorType}</span>
                </td>
                <td className="mono">{r.action}</td>
                <td className="mono">{[r.targetType, r.targetId].filter(Boolean).join(' ')}{r.incidentId ? ` · incident ${r.incidentId.slice(0, 8)}` : ''}</td>
                <td>
                  <Badge small tone={r.outcome === 'denied' ? 'danger' : 'success'}>
                    {r.outcome}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {query.status === 'success' && rows.length === 0 && <p className="muted small">No entries match this filter.</p>}
      {query.hasNextPage && (
        <Button variant="outline" small onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
          {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </Button>
      )}
    </section>
  );
}
