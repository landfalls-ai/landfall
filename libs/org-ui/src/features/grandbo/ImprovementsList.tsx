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
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@landfall/warroom-ui';
import { handleLinkClick, href } from '../../host';
import { ApiErrorNotice, SkeletonLines, humanizeApiError } from '../org/apiErrors';
import { listImprovements, updateImprovement, type Improvement, type ImprovementKind, type ImprovementPatch, type ImprovementStatus, type Priority } from '../../api';
import { IncidentLink } from './BeliefWhyPanel';
import { IMPROVEMENT_KIND_LABEL, PRIORITY_LABEL, PRIORITY_ORDER, friendlyDate, historyActor, withQuery } from './belief';

export const IMPROVEMENTS_LEAD =
  'What the learning reviews recommend. Landfall tracks these here and never applies a change to your systems: a person does the work in your own tools, then marks it done.';

const KIND_MEANING: Record<ImprovementKind, string> = {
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

function ImprovementCard({
  slug,
  item,
  busy,
  onUpdate,
  initialEditing = false,
  onOpenThought,
}: {
  slug: string;
  item: Improvement;
  busy: boolean;
  onUpdate?: (id: string, patch: ImprovementPatch) => Promise<unknown>;
  initialEditing?: boolean;
  onOpenThought?: (entryId: string) => void;
}): React.ReactElement {
  const [editing, setEditing] = useState(initialEditing);
  const [owner, setOwner] = useState(item.ownerName ?? '');
  const [link, setLink] = useState(item.linkUrl ?? '');
  const [priority, setPriority] = useState<Priority>(item.priority);
  const [failure, setFailure] = useState<unknown>(null);
  const linkOk = validLinkUrl(link);
  const lessonHref = item.sourceEntryId ? withQuery(href.grandbo(slug), { thought: item.sourceEntryId }) : undefined;
  const changedBy = historyActor(item.statusChangedBy);

  const send = async (patch: ImprovementPatch): Promise<void> => {
    setFailure(null);
    try {
      await onUpdate?.(item.id, patch);
      setEditing(false);
    } catch (err) {
      setFailure(err);
    }
  };

  return (
    <li className="sb-imp" data-testid="improvement">
      <div className="sb-imp-head">
        <span className="sb-pill sb-pill--lens" title={KIND_MEANING[item.kind]}>
          {IMPROVEMENT_KIND_LABEL[item.kind] ?? item.kind}
        </span>
        <h4 className="sb-imp-title">{item.title}</h4>
      </div>
      <p className="sb-imp-done">
        <span className="sb-imp-label">Done when</span> {item.endState}
      </p>
      <p className="sb-imp-source">
        From <IncidentLink slug={slug} incidentId={item.sourceIncidentId} displayId={item.sourceIncidentDisplayId} />
        {item.sourceEntryId && lessonHref && (
          <>
            , lesson{' '}
            <a
              className="sb-link"
              href={lessonHref}
              onClick={(e) => {
                // On the second brain page itself the thought opens in place; the
                // address stays a real link, so it can be opened in a new tab.
                if (onOpenThought && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                  e.preventDefault();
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
      </p>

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
            aria-describedby={`sb-imp-link-help-${item.id}`}
          />
          <p className={linkOk ? 'sb-note' : 'ds-error'} id={`sb-imp-link-help-${item.id}`}>
            {linkOk ? 'The ticket or task where the work happens.' : 'A link has to start with http:// or https://.'}
          </p>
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
          <div className="sb-actions">
            <Button variant="primary" small disabled={!linkOk} busy={busy} onClick={() => send({ ownerName: owner.trim() || null, linkUrl: link.trim() || null, priority })}>
              Save
            </Button>
            <Button variant="ghost" small disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <p className="sb-imp-meta">
          <span>
            <span className="sb-imp-label">Owner</span> {item.ownerName || 'nobody yet'}
          </span>
          <span>
            <span className="sb-imp-label">Tracker</span>{' '}
            {item.linkUrl && validLinkUrl(item.linkUrl) ? (
              <a className="sb-link" href={item.linkUrl} target="_blank" rel="noopener noreferrer">
                open the ticket
              </a>
            ) : (
              'no link yet'
            )}
          </span>
          {onUpdate && (
            <button type="button" className="sb-link sb-link--button" disabled={busy} onClick={() => setEditing(true)} aria-label={`Edit owner, link and priority of ${item.title}`}>
              Edit
            </button>
          )}
        </p>
      )}

      {item.status !== 'open' && (
        <p className="sb-note">
          {item.status === 'done' ? 'Marked done' : 'Dismissed'}
          {changedBy ? ` by ${changedBy}` : ''}
          {friendlyDate(item.statusChangedAt) ? ` on ${friendlyDate(item.statusChangedAt)}` : ''}.
        </p>
      )}

      {onUpdate && !editing && (
        <div className="sb-actions">
          {item.status === 'open' ? (
            <>
              <Button small disabled={busy} onClick={() => send({ status: 'done' })}>
                Mark done
              </Button>
              <Button variant="ghost" small disabled={busy} onClick={() => send({ status: 'dismissed' })}>
                Dismiss
              </Button>
            </>
          ) : (
            <Button variant="ghost" small disabled={busy} onClick={() => send({ status: 'open' })}>
              Reopen
            </Button>
          )}
        </div>
      )}
      {failure ? (
        <p className="ds-error" role="alert">
          {humanizeApiError(failure, 'That change could not be saved.')}
        </p>
      ) : null}
    </li>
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
  /** Open a source lesson in place, on the second brain page. */
  onOpenThought?: (entryId: string) => void;
}

export function ImprovementsListView({ slug, status, onStatus, items, isLoading = false, error, busy = false, onUpdate, initialEditingId, onOpenThought }: ImprovementsListViewProps): React.ReactElement {
  const groups = groupByPriority(items ?? []);
  return (
    <div className="sb-improvements" data-testid="improvements">
      <p className="sb-guide-text">{IMPROVEMENTS_LEAD}</p>
      <div className="sb-view" role="group" aria-label="Which improvements to show">
        {STATUS_FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={status === f.id} onClick={() => onStatus?.(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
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
            <ul className="sb-imp-list">
              {g.items.map((item) => (
                <ImprovementCard key={item.id} slug={slug} item={item} busy={busy} onUpdate={onUpdate} initialEditing={item.id === initialEditingId} onOpenThought={onOpenThought} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

/** Loads improvements for the chosen status and draws {@link ImprovementsListView}. */
export function ImprovementsList({ slug, onOpenThought }: { slug: string; onOpenThought?: (entryId: string) => void }): React.ReactElement {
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
    />
  );
}
