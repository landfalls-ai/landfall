// ImprovementsList: what the learning reviews recommend we improve (feature
// 20261002-second-brain-learning-cycle, User Story 5, FR-022 and FR-023).
//
// Each recommendation says what to do, what kind of action it is, how to tell
// it is done, and which incident and lesson it came from. Anyone taking part in
// incidents can give it an owner and a link to their own tracker, and mark it
// done or dismissed.
//
// LANDFALL TRACKS THESE AND NEVER APPLIES ONE (constitution principle V). There
// is no button here that changes anything outside this list, and the copy says
// so in plain words.
//
// UI overhaul (specs/20261018-ui-overhaul, User Story 6, T074): a table by
// priority instead of a wall of cards. A row is a done check, the title with its
// kind chip and an InfoTip saying what that kind means, a one-line "Done when" and
// the owner. A row opens a side panel (`Drawer`) with the owner, the tracker link,
// the priority, where it came from, and the form to change them; Edit and Dismiss
// (or Reopen) are in the row's menu. Nothing says "nobody yet" or "no link yet".
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DataTable, Drawer, InfoTip, Tooltip, type DataTableColumn, type MenuItemSpec } from '@landfall/warroom-ui';
import { handleLinkClick, href } from '../../host';
import { ApiErrorNotice, SkeletonLines, humanizeApiError } from '../org/apiErrors';
import { listImprovements, updateImprovement, type Improvement, type ImprovementKind, type ImprovementPatch, type ImprovementStatus, type Priority } from '../../api';
import { IncidentLink } from './BeliefWhyPanel';
import { ToolbarFilter } from './SecondBrainToolbar';
import { IMPROVEMENT_KIND_LABEL, PRIORITY_LABEL, PRIORITY_ORDER, friendlyDate, historyActor, withQuery } from './belief';

/** The one sentence that says what this list is not: Landfall never makes a change. */
export const IMPROVEMENTS_NOTE = 'Landfall tracks these and never applies a change.';

/** What each kind of improvement is for, in an InfoTip on its chip. */
export const KIND_MEANING: Record<ImprovementKind, string> = {
  investigate: 'Find out something the incident left open.',
  mitigate: 'Reduce the impact when this happens again.',
  repair: 'Fix what broke.',
  detect: 'Notice it sooner next time.',
  prevent: 'Stop it from happening again.',
};

const STATUS_FILTERS: ReadonlyArray<{ id: ImprovementStatus; label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'done', label: 'Done' },
  { id: 'dismissed', label: 'Dismissed' },
];

const EMPTY: Record<ImprovementStatus, string> = {
  open: 'No open improvements. One appears here when a learning review recommends it.',
  done: 'Nothing marked done yet.',
  dismissed: 'Nothing dismissed.',
};

/** A tracker link has to be http or https; the server checks it too. Empty clears it. */
export function validLinkUrl(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Improvements by priority, in priority order; within one, oldest first. Empty groups are left out. */
export function groupByPriority(items: readonly Improvement[]): Array<{ priority: Priority; items: Improvement[] }> {
  return PRIORITY_ORDER.map((priority) => ({
    priority,
    items: items.filter((i) => i.priority === priority).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.title.localeCompare(b.title)),
  })).filter((g) => g.items.length > 0);
}

/** A dash for a value nobody has set, with the words for a screen reader. */
function Dash({ what }: { what: string }): React.ReactElement {
  return (
    <>
      <span aria-hidden="true" className="sb-dash">
        -
      </span>
      <span className="sb-sr">{what}</span>
    </>
  );
}

/** The done check, the kind chip and its InfoTip: what comes before a row's title. */
function ImprovementLead({ item, canUpdate, busy, onToggleDone }: { item: Improvement; canUpdate: boolean; busy: boolean; onToggleDone: (done: boolean) => void }): React.ReactElement {
  const kind = IMPROVEMENT_KIND_LABEL[item.kind] ?? item.kind;
  return (
    <span className="sb-imp-lead">
      {canUpdate && (
        <input
          type="checkbox"
          className="sb-imp-check"
          checked={item.status === 'done'}
          disabled={busy}
          aria-label={`Mark done: ${item.title}`}
          onChange={(e) => onToggleDone(e.target.checked)}
        />
      )}
      <span className="sb-pill sb-pill--lens">{kind}</span>
      {KIND_MEANING[item.kind] && <InfoTip label={`What ${kind} means`}>{KIND_MEANING[item.kind]}</InfoTip>}
    </span>
  );
}

export interface ImprovementPanelProps {
  slug: string;
  item: Improvement;
  /** Whether the panel is showing. It stays mounted so focus returns to what opened it. */
  open: boolean;
  /** The form instead of the facts. */
  editing: boolean;
  busy: boolean;
  failure: unknown;
  canUpdate: boolean;
  onClose: () => void;
  onEdit: () => void;
  onSave: (patch: ImprovementPatch) => void;
  onOpenThought?: (entryId: string) => void;
}

/** The side panel of one improvement: its facts, or the form to change them. */
export function ImprovementPanel({ slug, item, open, editing, busy, failure, canUpdate, onClose, onEdit, onSave, onOpenThought }: ImprovementPanelProps): React.ReactElement {
  const [owner, setOwner] = useState(item.ownerName ?? '');
  const [link, setLink] = useState(item.linkUrl ?? '');
  const [priority, setPriority] = useState<Priority>(item.priority);
  // The form starts from what the improvement says now, each time it is opened for editing.
  React.useEffect(() => {
    if (!editing) return;
    setOwner(item.ownerName ?? '');
    setLink(item.linkUrl ?? '');
    setPriority(item.priority);
  }, [editing, item.id]);
  const linkOk = validLinkUrl(link);
  const lessonHref = item.sourceEntryId ? withQuery(href.grandbo(slug), { thought: item.sourceEntryId }) : undefined;
  const changedBy = historyActor(item.statusChangedBy);
  const kind = IMPROVEMENT_KIND_LABEL[item.kind] ?? item.kind;
  const when = friendlyDate(item.statusChangedAt);

  const footer = editing ? (
    <>
      <Button variant="ghost" small disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      <Button variant="primary" small disabled={!linkOk} busy={busy} onClick={() => onSave({ ownerName: owner.trim() || null, linkUrl: link.trim() || null, priority })}>
        Save
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost" small onClick={onClose}>
        Close
      </Button>
      {canUpdate && (
        <Button variant="primary" small onClick={onEdit} aria-label={`Edit owner, link and priority of ${item.title}`}>
          Edit
        </Button>
      )}
    </>
  );

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()} title={item.title} description={`${kind}. ${PRIORITY_LABEL[item.priority]}.`} size="sm" footer={footer}>
      {editing ? (
        <div className="sb-form">
          <label className="sb-field-label" htmlFor={`sb-imp-owner-${item.id}`}>
            Owner
          </label>
          <input id={`sb-imp-owner-${item.id}`} className="sb-input" value={owner} onChange={(e) => setOwner(e.target.value)} disabled={busy} placeholder="A person or a team" />
          <label className="sb-field-label" htmlFor={`sb-imp-link-${item.id}`}>
            Link to your tracker
          </label>
          <input
            id={`sb-imp-link-${item.id}`}
            className="sb-input"
            type="url"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            disabled={busy}
            placeholder="https://"
            aria-invalid={!linkOk}
            aria-describedby={linkOk ? undefined : `sb-imp-link-help-${item.id}`}
          />
          {!linkOk && (
            <p className="ds-error" id={`sb-imp-link-help-${item.id}`}>
              A link has to start with http:// or https://.
            </p>
          )}
          <label className="sb-field-label" htmlFor={`sb-imp-priority-${item.id}`}>
            Priority
          </label>
          <select id={`sb-imp-priority-${item.id}`} className="sb-input" value={priority} onChange={(e) => setPriority(e.target.value as Priority)} disabled={busy}>
            {PRIORITY_ORDER.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <dl className="sb-imp-facts">
          <div>
            <dt>Done when</dt>
            <dd>{item.endState}</dd>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>{item.ownerName || <Dash what="No owner" />}</dd>
          </div>
          <div>
            <dt>Tracker</dt>
            <dd>
              {item.linkUrl && validLinkUrl(item.linkUrl) ? (
                <a className="sb-link" href={item.linkUrl} target="_blank" rel="noopener noreferrer">
                  Open the ticket
                </a>
              ) : (
                <Dash what="No link" />
              )}
            </dd>
          </div>
          <div>
            <dt>Priority</dt>
            <dd>{PRIORITY_LABEL[item.priority]}</dd>
          </div>
          <div>
            <dt>From</dt>
            <dd>
              <IncidentLink slug={slug} incidentId={item.sourceIncidentId} displayId={item.sourceIncidentDisplayId} />
              {item.sourceEntryId && lessonHref && (
                <>
                  , lesson{' '}
                  <a
                    className="sb-link"
                    href={lessonHref}
                    onClick={(e) => {
                      // On the incident memory page itself the thought opens in place; the
                      // address stays a real link, so it can be opened in a new tab.
                      if (onOpenThought && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                        e.preventDefault();
                        onClose();
                        onOpenThought(item.sourceEntryId as string);
                      } else {
                        handleLinkClick(e, lessonHref);
                      }
                    }}
                  >
                    {item.sourceEntryTitle ?? 'open the lesson'}
                  </a>
                </>
              )}
            </dd>
          </div>
        </dl>
      )}
      {!editing && item.status !== 'open' && (
        <p className="sb-note">
          {item.status === 'done' ? 'Marked done' : 'Dismissed'}
          {changedBy ? ` by ${changedBy}` : ''}
          {when ? ` on ${when}` : ''}.
        </p>
      )}
      {failure ? (
        <p className="ds-error" role="alert">
          {humanizeApiError(failure, 'That change could not be saved.')}
        </p>
      ) : null}
    </Drawer>
  );
}

export interface ImprovementsListViewProps {
  slug: string;
  status: ImprovementStatus;
  onStatus?: (status: ImprovementStatus) => void;
  items?: readonly Improvement[];
  isLoading?: boolean;
  error?: unknown;
  busy?: boolean;
  onUpdate?: (id: string, patch: ImprovementPatch) => Promise<unknown>;
  /** For tests: the improvement whose edit form starts open. */
  initialEditingId?: string;
  /** For tests: the improvement whose facts start open. */
  initialOpenId?: string;
  /** Open a source lesson in place, on the incident memory page. */
  onOpenThought?: (entryId: string) => void;
  /** The page's one toolbar row; given what this view puts in it. Without it the view draws its own small row. */
  toolbar?: (controls: React.ReactNode) => React.ReactNode;
}

/** The status switch: single choice among Open, Done and Dismissed. */
export function StatusChips({ status, onStatus }: { status: ImprovementStatus; onStatus?: (status: ImprovementStatus) => void }): React.ReactElement {
  return (
    <div className="sb-filter" role="group" aria-label="Which improvements to show">
      {STATUS_FILTERS.map((f) => (
        <button key={f.id} type="button" className="sb-chip" aria-pressed={status === f.id} onClick={() => onStatus?.(f.id)}>
          {f.label}
        </button>
      ))}
    </div>
  );
}

export function ImprovementsListView({
  slug,
  status,
  onStatus,
  items,
  isLoading = false,
  error,
  busy = false,
  onUpdate,
  initialEditingId,
  initialOpenId,
  onOpenThought,
  toolbar,
}: ImprovementsListViewProps): React.ReactElement {
  const groups = groupByPriority(items ?? []);
  const [panel, setPanel] = useState<{ id: string; editing: boolean } | null>(() => (initialEditingId ? { id: initialEditingId, editing: true } : initialOpenId ? { id: initialOpenId, editing: false } : null));
  const [failure, setFailure] = useState<unknown>(null);
  const canUpdate = Boolean(onUpdate);
  const current = panel ? (items ?? []).find((i) => i.id === panel.id) : undefined;
  // The panel stays mounted after it closes (focus returns to what opened it) and keeps showing the last improvement.
  const lastShown = React.useRef<Improvement | null>(null);
  if (current) lastShown.current = current;
  const shown = current ?? lastShown.current;

  /** Sends a change; true when it was saved. A failure is kept to be told, never thrown. */
  const send = async (item: Improvement, patch: ImprovementPatch): Promise<boolean> => {
    setFailure(null);
    try {
      await onUpdate?.(item.id, patch);
      return true;
    } catch (err) {
      setFailure(err);
      return false;
    }
  };

  const filterLabel = STATUS_FILTERS.find((f) => f.id === status)?.label ?? 'Open';
  const controls = (
    <ToolbarFilter label="Which improvements to show" buttonLabel={status === 'open' ? 'Filter' : `Filter: ${filterLabel}`}>
      <StatusChips status={status} onStatus={onStatus} />
    </ToolbarFilter>
  );

  const columns: DataTableColumn<Improvement>[] = [
    {
      id: 'title',
      header: 'Improvement',
      cell: (item) => (
        <span className="sb-imp-name">
          <ImprovementLead item={item} canUpdate={canUpdate} busy={busy} onToggleDone={(done) => void send(item, { status: done ? 'done' : 'open' })} />
          <button type="button" className="sb-imp-open" onClick={() => setPanel({ id: item.id, editing: false })}>
            {item.title}
          </button>
        </span>
      ),
    },
    {
      id: 'done-when',
      header: 'Done when',
      priority: 2,
      cell: (item) => (
        <Tooltip content={item.endState}>
          <span className="sb-imp-done-text">{item.endState}</span>
        </Tooltip>
      ),
    },
    {
      id: 'owner',
      header: 'Owner',
      priority: 3,
      width: '160px',
      cell: (item) => (item.ownerName ? <span className="sb-imp-owner">{item.ownerName}</span> : <Dash what="No owner" />),
    },
  ];

  const rowActions = canUpdate
    ? (item: Improvement): MenuItemSpec[] => [
        { id: 'edit', label: 'Edit', onSelect: () => setPanel({ id: item.id, editing: true }) },
        item.status === 'open'
          ? { id: 'dismiss', label: 'Dismiss', onSelect: () => void send(item, { status: 'dismissed' }) }
          : { id: 'reopen', label: 'Reopen', onSelect: () => void send(item, { status: 'open' }) },
      ]
    : undefined;

  return (
    <div className="sb-improvements" data-testid="improvements">
      {toolbar ? toolbar(controls) : <div className="sb-subbar">{controls}</div>}
      <p className="sb-note">{IMPROVEMENTS_NOTE}</p>
      {failure && !current ? (
        <p className="ds-error" role="alert">
          {humanizeApiError(failure, 'That change could not be saved.')}
        </p>
      ) : null}
      {isLoading ? (
        <SkeletonLines count={3} />
      ) : error ? (
        <ApiErrorNotice error={error} fallback="Could not load the improvements." what="the improvements" />
      ) : groups.length === 0 ? (
        <p className="sb-note">{EMPTY[status]}</p>
      ) : (
        groups.map((g) => (
          <section key={g.priority} className="sb-imp-group" aria-label={PRIORITY_LABEL[g.priority]}>
            <h3 className="sb-why-heading">
              {PRIORITY_LABEL[g.priority]} <span className="sb-chip-count">{g.items.length}</span>
            </h3>
            <DataTable label={`${PRIORITY_LABEL[g.priority]} improvements`} columns={columns} rows={g.items} rowKey={(item) => item.id} rowActions={rowActions} />
          </section>
        ))
      )}
      {shown && (
        <ImprovementPanel
          key={shown.id}
          slug={slug}
          item={shown}
          open={Boolean(panel && current)}
          editing={Boolean(panel?.editing)}
          busy={busy}
          failure={failure}
          canUpdate={canUpdate}
          onClose={() => {
            setFailure(null);
            setPanel(null);
          }}
          onEdit={() => setPanel({ id: shown.id, editing: true })}
          onSave={(patch) =>
            void send(shown, patch).then((saved) => {
              if (saved) setPanel(null);
            })
          }
          onOpenThought={onOpenThought}
        />
      )}
    </div>
  );
}

/** Loads improvements for the chosen status and draws {@link ImprovementsListView}. */
export function ImprovementsList({
  slug,
  onOpenThought,
  toolbar,
}: {
  slug: string;
  onOpenThought?: (entryId: string) => void;
  toolbar?: (controls: React.ReactNode) => React.ReactNode;
}): React.ReactElement {
  const [status, setStatus] = useState<ImprovementStatus>('open');
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['improvements', slug, status], queryFn: () => listImprovements(slug, status) });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ImprovementPatch }) => updateImprovement(slug, id, patch),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['improvements', slug] }),
        // The home page's "Suggested improvements" reads the same data through the overview.
        queryClient.invalidateQueries({ queryKey: ['org-overview', slug] }),
      ]),
  });
  return (
    <ImprovementsListView
      slug={slug}
      status={status}
      onStatus={setStatus}
      items={data}
      isLoading={isLoading}
      error={error}
      busy={update.isPending}
      onUpdate={(id, patch) => update.mutateAsync({ id, patch })}
      onOpenThought={onOpenThought}
      toolbar={toolbar}
    />
  );
}
