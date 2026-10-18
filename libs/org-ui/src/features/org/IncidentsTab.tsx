// IncidentsTab — the org's incident list, specs/20261018-ui-overhaul (T052,
// FR-020, review "Incidents list"). It was a tall card per incident (about ten
// per screen), three lines of which repeated the title, with no filter, search or
// open/closed split. Now a `DataTable`: severity, title, status, age, category
// and source, with Open / Closed / All and a search above it. Both filters ride
// in the address (`?filter=`, `?q=`, through the host's `writeQuery`, as the
// audit log's do) so a view survives a reload and can be shared, and they go to
// the server (`listIncidents(slug, { status, q })`), so paging and the cursor
// work inside a view, not over a client-side slice.
//
// The tile fields still ride on the list response itself (feature 040 FR-015
// and the incident-tile feature: `selfMonitoring` and the alert source, context
// and entity are folded server-side from each page's marker events). This
// component deliberately makes NO request per row: the old per-row
// `GET .../incidents/:id/state` fired about 50 concurrent requests per page load
// and alone tripped the deployed per-IP edge rate limit (60 req/10s).
//
// What the review removed and where it went:
//   - the "SERVICE" / "UNKNOWN" labels, and a context line equal to the title;
//     the entity prints under the title only when it differs from it, and the
//     alert's own summary is the title's hover when it adds something;
//   - the source chip became a short label with a "Source: ..." tooltip;
//   - the date became a short age with the full date in a tooltip;
//   - the status is a word and a dot (open default, resolved green, archived
//     quiet) instead of a grey word beside a green one;
//   - the two banners are one line each.
// The category stays (specs/639-incident-classification FR-009/FR-010): a
// suggested or confirmed category is its badge; the unclassified state is a
// quiet dash that still carries the explanation.
import React from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  CategoryBadge,
  DataTable,
  EmptyState,
  InfoTip,
  Notice,
  Tabs,
  Tooltip,
  entityKeyOf,
  severityTone,
  tabId,
  tabPanelId,
  type DataTableColumn,
} from '@landfall/warroom-ui';
import {
  getActiveMaintenanceWindows,
  getSelfMonitoringCoverage,
  listIncidents,
  type Incident,
} from '../../api';
import { alertSourceLabel } from '../../lib/alertSourceLabel';
import { handleLinkClick, href, orgHost } from '../../host';
import { ApiErrorNotice, SkeletonLines } from './apiErrors';
import {
  INCIDENT_FILTER_ITEMS,
  contextBeyondTitle,
  entityUnderTitle,
  incidentQueryPatch,
  incidentTitle,
  incidentsQueryKey,
  parseIncidentFilter,
  shortAge,
  statusLook,
  type IncidentFilter,
} from './incidentListModel';

/** How long typing pauses before the search goes to the server and the address. */
export const INCIDENT_SEARCH_DEBOUNCE_MS = 300;

/** The server rejects a longer `q` (`ListIncidentsQuerySchema`), so the box stops at the same length. */
export const INCIDENT_SEARCH_MAX = 120;

/** `lastSweepAt`/`lastGapDetectedAt` as a short local clock time, or a fallback. */
function fmtSweepTime(iso: string | null): string {
  if (!iso) return 'since this replica started';
  return `since ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * Feature 040 US3 (FR-011), contracts/coverage-api.md §5: "coverage unknown"
 * banner on the org incident list — deliberately NOT a green tick. It renders
 * only when `sweepStale || gapsLast24h > 0`, and says only what the endpoint
 * can actually vouch for: it never claims the email fallback works (§6 —
 * `independentChannel.assumedActive` is a hardcoded `true` Landfall cannot
 * verify, and is never surfaced here as confirmation of anything).
 *
 * specs/20261018-ui-overhaul (T052): one line. The "this is not a health check"
 * sentence is an InfoTip beside it, so it is still one hover away.
 */
function CoverageBanner({ slug }: { slug: string }): React.ReactElement | null {
  const coverageQuery = useQuery({
    queryKey: ['selfmon-coverage', slug],
    queryFn: () => getSelfMonitoringCoverage(slug),
    // Best-effort: 404s when self-monitoring isn't enabled for this deployment
    // at all, and the absence of a signal is not itself something to alarm on.
    retry: false,
  });
  const coverage = coverageQuery.data;
  if (!coverage || !(coverage.sweepStale || coverage.gapsLast24h > 0)) {
    return null;
  }
  return (
    <div className="od-inc-banner">
      <Notice tone="warning">
        {coverage.sweepStale
          ? `Self-monitoring coverage unverified ${fmtSweepTime(coverage.lastSweepAt)}.`
          : `Self-monitoring found ${coverage.gapsLast24h} coverage gap${coverage.gapsLast24h === 1 ? '' : 's'} in the last 24h.`}{' '}
        Some alerts may not be recorded.
        <InfoTip label="About this warning">
          This is not a health check. Landfall cannot confirm the separate email fallback is
          working.
        </InfoTip>
      </Notice>
    </div>
  );
}

/**
 * specs/20260910-222116-maintenance-suppression-windows (epic #201, story #230, US3). The
 * "suppression active" indicator, FR-009/FR-010 — silence must never read as health. Follows
 * `CoverageBanner`'s own precedent exactly (S4/S5, senior design review): a `useQuery` mounted
 * only on the `incidents` tab, rendering `null` when there is nothing to show. Unlike
 * `CoverageBanner`, this one polls (`refetchInterval`) — FR-010 requires the indicator to appear
 * and disappear "with no manual step required," which a load-once query cannot satisfy.
 *
 * specs/20261018-ui-overhaul (T052): one line, "silenced, not dropped".
 */
function MaintenanceWindowBanner({
  slug,
  isAdmin,
}: {
  slug: string;
  isAdmin: boolean;
}): React.ReactElement | null {
  const activeQuery = useQuery({
    queryKey: ['maintenance-windows-active', slug],
    queryFn: () => getActiveMaintenanceWindows(slug),
    refetchInterval: 30_000,
  });
  const windows = activeQuery.data?.windows ?? [];
  if (windows.length === 0) return null;
  const historyHref = `${href.org(slug)}&tab=settings&section=maintenance-windows`;
  return (
    <div className="od-inc-banner">
      <Notice tone="warning">
        {windows.length === 1 ? (
          <>
            Maintenance window active: <strong>{windows[0].name}</strong>
            {windows[0].scopeSource || windows[0].scopeServiceId ? (
              <>
                {' '}
                ({[windows[0].scopeSource, windows[0].scopeServiceId].filter(Boolean).join(', ')})
              </>
            ) : null}
            .
          </>
        ) : (
          <>
            {windows.length} maintenance windows active: {windows.map((w) => w.name).join(', ')}.
          </>
        )}{' '}
        Matching alerts are silenced, not dropped.{' '}
        {/* S7: a real entry point, only for the audience that can actually open it — a member's
          own click on this link would 403. */}
        {isAdmin && (
          <a href={historyHref} onClick={(e) => handleLinkClick(e, historyHref)}>
            View suppression history
          </a>
        )}
      </Notice>
    </div>
  );
}

const UNCLASSIFIED_TITLE = 'Unclassified. No source suggested a category and nobody has set one.';

/** The title cell: the link into the room, the row's small flags, and what the entity adds. */
function TitleCell({ slug, incident }: { slug: string; incident: Incident }): React.ReactElement {
  const title = incidentTitle(incident);
  const to = href.warroom(slug, incident.id);
  const context = contextBeyondTitle(incident);
  const entity = entityUnderTitle(incident);
  const link = (
    <a className="od-inc-link" href={to} onClick={(e) => handleLinkClick(e, to)}>
      {title}
    </a>
  );
  return (
    <div className="od-inc-cell">
      <div className="od-inc-titleline">
        {context ? <Tooltip content={context}>{link}</Tooltip> : link}
        {incident.selfMonitoring === true && (
          <Badge
            small
            tone="neutral"
            title="This incident is about Landfall's own infrastructure, not a customer incident"
          >
            Self-monitoring
          </Badge>
        )}
        {/* specs/20261002-124029-practice-rooms: a demo room is marked wherever it
            is listed. The field rides the list response and may be absent. */}
        {incident.synthetic === true && (
          <Badge
            small
            tone="accent"
            title="A demo room on a simulated system. Nothing in it is real."
          >
            Demo
          </Badge>
        )}
      </div>
      {incident.alertEntity && entity && (
        <div className="od-inc-sub">
          {/* 20260921-112107: the entity still leads to its resource page. A link of its own, beside
              the title's, never inside it. */}
          <a
            className="od-inc-entity"
            href={href.resources(slug, entityKeyOf(incident.alertEntity))}
            title={entity.kind ?? undefined}
            onClick={(e) =>
              handleLinkClick(e, href.resources(slug, entityKeyOf(incident.alertEntity!)))
            }
          >
            {entity.text}
          </a>
        </div>
      )}
    </div>
  );
}

function StatusCell({ status }: { status: string | null }): React.ReactElement {
  const look = statusLook(status);
  return (
    <span className={`od-inc-status od-inc-status--${look}`}>
      <span className="od-inc-dot" aria-hidden="true" />
      {status ?? 'open'}
    </span>
  );
}

function incidentColumns(slug: string): DataTableColumn<Incident>[] {
  return [
    // The first column of a `DataTable` is the row's name (its row header, and the whole
    // card's heading under 480px), so the title leads and severity is the narrow second.
    {
      id: 'title',
      header: 'Title',
      priority: 1,
      cell: (i) => <TitleCell slug={slug} incident={i} />,
    },
    {
      id: 'severity',
      header: 'Severity',
      priority: 1,
      width: '84px',
      cell: (i) =>
        i.severity ? (
          <Badge small tone={severityTone(i.severity)}>
            {i.severity.toUpperCase()}
          </Badge>
        ) : (
          <span className="od-muted od-inc-none" title="No severity set">
            –
          </span>
        ),
    },
    {
      id: 'status',
      header: 'Status',
      priority: 2,
      width: '110px',
      cell: (i) => <StatusCell status={i.status} />,
    },
    {
      id: 'age',
      header: 'Age',
      priority: 2,
      width: '72px',
      align: 'end',
      // The full date is a hover tooltip for the pointer and visually hidden text for everyone
      // else (a `<time>` takes no focus, and `dateTime` is not read aloud); no new tab stop.
      cell: (i) => {
        const full = new Date(i.createdAt).toLocaleString();
        return (
          <Tooltip content={full}>
            <time className="od-inc-age" dateTime={i.createdAt}>
              {shortAge(i.createdAt)}
              <span className="ds-table-sr">{`, ${full}`}</span>
            </time>
          </Tooltip>
        );
      },
    },
    {
      id: 'category',
      header: 'Category',
      priority: 3,
      width: '150px',
      // 639-incident-classification (FR-009, FR-010): a category is always shown, in one of
      // three states. Unclassified is a quiet dash, not a chip on every row; it still says
      // what it means to a reader who hovers, and the word is there for a screen reader
      // (`aria-label` on a role-less span is ignored, so it is visually hidden text).
      cell: (i) =>
        i.category === null || i.category === undefined ? (
          <span className="od-muted" title={UNCLASSIFIED_TITLE}>
            <span aria-hidden="true">–</span>
            <span className="ds-table-sr">Unclassified</span>
          </span>
        ) : (
          <CategoryBadge small category={i.category} confirmed={i.categoryConfirmed === true} />
        ),
    },
    {
      id: 'source',
      header: 'Source',
      priority: 3,
      width: '130px',
      cell: (i) =>
        i.alertSource ? (
          <Tooltip content={`Source: ${alertSourceLabel(i.alertSource)}`}>
            <span className="od-inc-source">{alertSourceLabel(i.alertSource)}</span>
          </Tooltip>
        ) : (
          <span className="od-muted">–</span>
        ),
    },
  ];
}

const EMPTY_TITLE: Record<IncidentFilter, string> = {
  open: 'No open incidents',
  closed: 'No closed incidents',
  all: 'No incidents yet',
};

/** Prefix of the segmented tabs' ids, so each tab's `aria-controls` names the results panel. */
const INCIDENT_TABS_ID = 'inc';

/** Debounces a fast-changing value: the result trails `value` by `ms`. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = React.useState(value);
  React.useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

export function IncidentsTab({
  slug,
  isAdmin,
}: {
  slug: string;
  isAdmin: boolean;
}): React.ReactElement {
  // The host owns the address: `&filter=` and `&q=` on the web, the destination
  // state in the Edge panel.
  const [filter, setFilter] = React.useState<IncidentFilter>(() =>
    parseIncidentFilter(orgHost().readQuery('filter')),
  );
  const [search, setSearch] = React.useState(() =>
    (orgHost().readQuery('q') ?? '').slice(0, INCIDENT_SEARCH_MAX),
  );
  const q = useDebounced(search.trim(), INCIDENT_SEARCH_DEBOUNCE_MS);

  // Keep the address in step with the view, only when it differs (the host's
  // write is a state change in the panel).
  React.useEffect(() => {
    const want = incidentQueryPatch(filter, q);
    if (orgHost().readQuery('filter') !== want.filter || orgHost().readQuery('q') !== want.q)
      orgHost().writeQuery(want);
  }, [filter, q]);

  // Keyset-paginated (scale hardening, #122): the listing no longer returns the
  // whole tenant in one response, so reaching every page is part of the feature
  // (FR-023/SC-009), not a follow-up. The filters are in the key, so each view
  // pages on its own cursor.
  const incidentsQuery = useInfiniteQuery({
    queryKey: incidentsQueryKey(slug, filter, q),
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      listIncidents(slug, { cursor: pageParam, status: filter, q }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Keep the rows on screen while a new view loads, so typing does not flash the list away.
    placeholderData: keepPreviousData,
  });
  const rows = incidentsQuery.data?.pages.flatMap((p) => p.items) ?? [];
  const columns = React.useMemo(() => incidentColumns(slug), [slug]);
  const refreshing = incidentsQuery.isPlaceholderData;

  // The whole row opens the room, not just the title: a click on blank space in a row
  // follows that row's title link. Anything with a behaviour of its own (a link, a
  // button) keeps it, and a drag that selected text is not a click. This is not
  // `DataTable.onRowClick`: that wraps the first cell in a button, and this cell holds two
  // links (title, entity), which would nest interactive content.
  const onRowClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement;
    if (
      e.defaultPrevented ||
      target.closest('a, button, input, select, textarea, [role="menuitem"]')
    )
      return;
    if (typeof window !== 'undefined' && window.getSelection?.()?.toString()) return;
    target.closest('tr')?.querySelector<HTMLAnchorElement>('a.od-inc-link')?.click();
  };

  const searching = q !== '';
  const emptyTitle = searching ? `No incidents match "${q}"` : EMPTY_TITLE[filter];

  return (
    <>
      <CoverageBanner slug={slug} />
      <MaintenanceWindowBanner slug={slug} isAdmin={isAdmin} />
      <div className="od-inc-toolbar">
        <Tabs
          variant="segmented"
          aria-label="Incident view"
          idPrefix={INCIDENT_TABS_ID}
          items={INCIDENT_FILTER_ITEMS.map((f) => ({ id: f.id, label: f.label }))}
          value={filter}
          onChange={(id) => setFilter(parseIncidentFilter(id))}
        />
        <input
          type="search"
          className="ds-input od-inc-search"
          name="q"
          placeholder="Search title or number"
          aria-label="Search incidents"
          maxLength={INCIDENT_SEARCH_MAX}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {/* One table serves all three views, so one panel carries the id of the selected tab. */}
      <div
        role="tabpanel"
        id={tabPanelId(INCIDENT_TABS_ID, filter)}
        aria-labelledby={tabId(INCIDENT_TABS_ID, filter)}
      >
        {incidentsQuery.isLoading && <SkeletonLines count={3} />}
        {incidentsQuery.isError && (
          <ApiErrorNotice
            error={incidentsQuery.error}
            fallback="Could not load your incidents."
            what="your incidents"
          />
        )}
        {incidentsQuery.isSuccess && (
          // The title link inside each row is the keyboard path; this click only adds the pointer's wider target.
          <div
            className={`od-inc${refreshing ? ' od-inc--refreshing' : ''}`}
            onClick={onRowClick}
            aria-busy={refreshing}
          >
            {rows.length === 0 ? (
              <div className="od-empty" data-testid="incidents-empty">
                <EmptyState compact title={emptyTitle} />
                {!searching &&
                  filter !== 'closed' &&
                  orgHost().incidentsExtra?.({ slug, placement: 'empty' })}
              </div>
            ) : (
              <DataTable label="Incidents" columns={columns} rows={rows} rowKey={(i) => i.id} />
            )}
          </div>
        )}
        {incidentsQuery.hasNextPage && (
          <div className="od-inc-more">
            <Button
              variant="ghost"
              onClick={() => incidentsQuery.fetchNextPage()}
              busy={incidentsQuery.isFetchingNextPage}
            >
              {incidentsQuery.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
