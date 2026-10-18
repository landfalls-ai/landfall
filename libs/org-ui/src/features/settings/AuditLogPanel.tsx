// AuditLogPanel: Settings, Records, Audit log (feature 20260904-091743, US3;
// reworked by specs/20261018-ui-overhaul, FR-025, research R7, task T067).
//
// What changed from the raw table: each entry is a sentence (`describeAuditEntry`)
// that opens to the exact time and request (a native `<details>`, so a keyboard or
// a finger reaches it; a hover tooltip never opens on touch); heartbeats, polls and
// widget refreshes are hidden unless "Show routine activity" is on (the server filters
// them, `routine=hide`, and never hides a refused request); the filters apply as they
// change and live in the address, so a view can still be shared; and there is one
// Export menu instead of two buttons. The page keeps its shape: newest first, "Load
// more", and an export that is recorded in the log itself.
//
// "Who" matches an actor id exactly, and the table never shows an id (a name, or a role word
// when there is none), so the box alone could not be filled from what is on screen. A row's
// disclosure carries "Show only this actor", which fills it.
import { orgHost } from '../../host';
import React, { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Badge, Button, DataTable, EmptyState, InfoTip, Menu, Tooltip, type DataTableColumn } from '@landfall/warroom-ui';
import { exportAudit, listAuditPage, type AuditExportFormat, type AuditFilter, type AuditLogEntry } from '../../api';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { SectionHeader } from '../shared/SectionHeader';
import { SwitchField } from './SwitchField';
import { auditRawLabel, describeAuditEntry, relativeWhen, whoLabel } from './auditDescribe';
import './settings.css';

/** What the filter bar holds. `showRoutine` is the inverse of the server's `routine=hide`. */
export interface AuditView {
  from?: string;
  to?: string;
  actorId?: string;
  /** "Denied only". */
  denied: boolean;
  incidentId?: string;
  showRoutine: boolean;
}

export function readAuditViewFromUrl(search: string = orgHost().readSearch()): AuditView {
  const p = new URLSearchParams(search);
  return {
    from: p.get('from') || undefined,
    to: p.get('to') || undefined,
    actorId: p.get('actor') || undefined,
    denied: p.get('outcome') === 'denied',
    incidentId: p.get('incident') || undefined,
    showRoutine: p.get('routine') === 'show',
  };
}

/** Write the view into the address without a navigation (a `navigate()` would remount the page). */
export function writeAuditViewToUrl(view: AuditView): void {
  // The host owns the address (P3b): the web rewrites the URL, the Edge
  // panel its destination state; `undefined` deletes a key.
  orgHost().writeQuery({
    from: view.from || undefined,
    to: view.to || undefined,
    actor: view.actorId || undefined,
    outcome: view.denied ? 'denied' : undefined,
    incident: view.incidentId || undefined,
    routine: view.showRoutine ? 'show' : undefined,
  });
}

/** The query the API takes for a view: routine traffic is hidden unless asked for. */
export function auditFilterOf(view: AuditView): AuditFilter {
  return {
    from: view.from,
    to: view.to,
    actorId: view.actorId,
    outcome: view.denied ? 'denied' : undefined,
    incidentId: view.incidentId,
    routine: view.showRoutine ? undefined : 'hide',
  };
}

/** An ISO time as the `datetime-local` input wants it, in the reader's own zone. */
export function isoToLocalInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The inverse: a `datetime-local` value (the reader's zone) as an ISO time; undefined for empty or unreadable. */
export function localInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** How long typing in "Who" waits before the log is asked again. */
const WHO_DEBOUNCE_MS = 350;

interface Row extends AuditLogEntry {
  rowKey: string;
}

/** The exact time of an entry in the reader's own format, or '' when it has none. */
function exactTime(r: AuditLogEntry): string {
  return r.occurredAt ? new Date(r.occurredAt).toLocaleString() : '';
}

/** The actor id a row can filter by: none for a request nobody signed in for. */
function actorOf(r: AuditLogEntry): string | undefined {
  return r.actorId && r.actorId !== 'anonymous' ? r.actorId : undefined;
}

function columns(nowMs: number, onFilterActor: (actorId: string) => void): Array<DataTableColumn<Row>> {
  return [
    {
      id: 'when',
      header: 'When',
      width: '120px',
      cell: (r) => {
        const full = exactTime(r);
        return (
          // The exact time is a hover tooltip for the pointer and visually hidden text
          // for everyone else (a `<time>` takes no focus, and `dateTime` is not read
          // aloud); it is also in the row's own disclosure, for sight without a pointer.
          <Tooltip content={full || 'Unknown time'}>
            <time dateTime={r.occurredAt} className="st-when">
              {relativeWhen(r.occurredAt, nowMs) || 'Unknown'}
              {full && <span className="ds-table-sr">{`, ${full}`}</span>}
            </time>
          </Tooltip>
        );
      },
    },
    { id: 'who', header: 'Who', priority: 2, width: '200px', cell: (r) => <span className="st-who">{whoLabel(r)}</span> },
    {
      id: 'what',
      header: 'What',
      cell: (r) => (
        // The sentence is the disclosure's summary: Tab reaches it, Enter or Space (or a
        // tap) opens the exact time and the exact request, which the sentence leaves out.
        <details className="st-raw">
          <summary className="st-what">{describeAuditEntry(r)}</summary>
          {exactTime(r) && <div className="st-what">{exactTime(r)}</div>}
          <div className="st-what">
            <code>{auditRawLabel(r)}</code>
          </div>
          {actorOf(r) && (
            <div className="st-what">
              <Button variant="ghost" small onClick={() => onFilterActor(actorOf(r) as string)}>
                Show only this actor
              </Button>
            </div>
          )}
        </details>
      ),
    },
    {
      id: 'result',
      header: 'Result',
      width: '96px',
      cell: (r) => (
        <Badge small tone={r.outcome === 'denied' ? 'danger' : 'success'}>
          {r.outcome === 'denied' ? 'Denied' : 'Allowed'}
        </Badge>
      ),
    },
  ];
}

export function AuditLogPanel({ slug }: { slug: string }): React.ReactElement {
  const [view, setView] = useState<AuditView>(() => readAuditViewFromUrl());
  const [whoDraft, setWhoDraft] = useState(view.actorId ?? '');
  const [exporting, setExporting] = useState<AuditExportFormat | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);

  useEffect(() => {
    writeAuditViewToUrl(view);
  }, [view]);

  // "Who" applies as it is typed, after a short pause, so each keystroke is not a request.
  useEffect(() => {
    const next = whoDraft.trim() || undefined;
    if (next === view.actorId) return undefined;
    const t = setTimeout(() => setView((v) => ({ ...v, actorId: next })), WHO_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [whoDraft, view.actorId]);

  const filter = useMemo(() => auditFilterOf(view), [view]);
  const query = useInfiniteQuery({
    queryKey: ['audit-log', slug, filter],
    queryFn: ({ pageParam }: { pageParam: string | null }) => listAuditPage(slug, filter, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows: Row[] = useMemo(
    () => (query.data?.pages.flatMap((p) => p.items) ?? []).map((r, i) => ({ ...r, rowKey: r.id ?? `${r.occurredAt}-${r.action}-${i}` })),
    [query.data],
  );

  async function onExport(format: AuditExportFormat): Promise<void> {
    if (exporting) return;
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
      setExportNote(capped ? 'The export hit its cap of 10,000 entries. Narrow the filter for the rest.' : `Exported ${filename}.`);
      void query.refetch();
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(null);
    }
  }

  const patch = (next: Partial<AuditView>): void => setView((v) => ({ ...v, ...next }));
  const filterByActor = (actorId: string): void => {
    setWhoDraft(actorId);
    patch({ actorId });
  };

  return (
    <section data-testid="audit-log-panel" className="st-section st-audit">
      <SectionHeader
        title="Audit log"
        info={<InfoTip label="About the audit log">Security actions, newest first. Exports are logged.</InfoTip>}
        action={
          <Menu
            label="Export the audit log"
            triggerLabel="Export"
            triggerClassName="ds-btn ds-btn--outline ds-btn--sm"
            items={[
              { id: 'csv', label: 'Export CSV', onSelect: () => void onExport('csv') },
              { id: 'json', label: 'Export JSON', onSelect: () => void onExport('json') },
            ]}
          >
            <span>{exporting ? 'Exporting…' : 'Export'}</span>
            <span aria-hidden="true"> ▾</span>
          </Menu>
        }
      />

      <div className="st-filters" role="group" aria-label="Filter the audit log">
        <div className="st-filter" role="group" aria-label="Date range">
          <span className="st-filter-label">Date range</span>
          <div className="st-range">
            <input
              type="datetime-local"
              aria-label="From"
              value={isoToLocalInput(view.from)}
              onChange={(e) => patch({ from: localInputToIso(e.target.value) })}
            />
            <span className="st-range-to" aria-hidden="true">
              to
            </span>
            <input
              type="datetime-local"
              aria-label="To"
              value={isoToLocalInput(view.to)}
              onChange={(e) => patch({ to: localInputToIso(e.target.value) })}
            />
          </div>
        </div>
        <label className="st-filter st-filter--who">
          <span className="st-filter-label">Who</span>
          <input type="text" value={whoDraft} placeholder="Person or agent id" onChange={(e) => setWhoDraft(e.target.value)} />
        </label>
        <SwitchField label="Denied only" checked={view.denied} onChange={(denied) => patch({ denied })} />
        <SwitchField
          label="Show routine activity"
          info={
            <InfoTip label="About routine activity">
              Heartbeats, polls and widget refreshes. Refused requests always show, even from these.
            </InfoTip>
          }
          checked={view.showRoutine}
          onChange={(showRoutine) => patch({ showRoutine })}
        />
        {view.incidentId && (
          <Button variant="ghost" small onClick={() => patch({ incidentId: undefined })}>
            {`Incident ${view.incidentId.slice(0, 8)}, clear`}
          </Button>
        )}
      </div>

      {exportNote && (
        <p className="st-note" data-testid="audit-export-note" role="status">
          {exportNote}
        </p>
      )}
      {query.isError && <ApiErrorNotice error={query.error} fallback="Could not load the audit log." what="the audit log" />}
      {query.isLoading && <SkeletonLines count={4} />}
      {!query.isLoading && !query.isError && (
        <div data-testid="audit-log-table">
          <DataTable
            label="Audit log"
            columns={columns(Date.now(), filterByActor)}
            rows={rows}
            rowKey={(r) => r.rowKey}
            empty={<EmptyState compact title="No entries match this filter." />}
          />
        </div>
      )}
      {query.hasNextPage && (
        <div className="st-more">
          <Button variant="outline" small onClick={() => void query.fetchNextPage()} busy={query.isFetchingNextPage}>
            {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      )}
    </section>
  );
}
