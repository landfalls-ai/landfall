// FollowUpsSection: the follow-ups of one incident, on its postmortem (feature
// 20261017-120818-jira-follow-ups, User Stories 1 and 2).
//
// A follow-up is a thing somebody will do after the incident. This section lists
// them with a status and an owner, offers the ones the room already suggested
// (accept or dismiss), lets a person add their own, and, when Jira is connected
// and writing is on, creates one Jira ticket per follow-up on that person's
// click. Status then flows from Jira to Landfall only: this section never edits
// a Jira issue.
//
// Everything is plain text. Nothing here renders markup from the server, and no
// id is shown: people see names, the Jira key and the status.
//
// `FollowUpsView` is pure (data and handlers in, markup out) for the
// string-rendered tests; `FollowUpsSection` wires it to the api.
import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, InfoTip, READ_ONLY_HINT } from '@landfall/warroom-ui';
import {
  createFollowUp,
  dismissCandidate,
  listFollowUps,
  listMembers,
  pushToJira,
  updateFollowUp,
  type FollowUpCandidate,
  type FollowUpStatus,
  type FollowUpView,
  type FollowUpsList,
  type OrgMember,
  type PushBlockedReason,
} from '../../api';
import { useMyRole } from '../../hooks/useMyRole';
import { SkeletonLines } from '../org/apiErrors';
import './follow-ups.css';

export const FOLLOW_UPS_TITLE = 'Follow-ups';
// specs/20261018-ui-overhaul T077 (FR-009): the intro paragraph became an InfoTip beside the title.
export const FOLLOW_UPS_INTRO = 'Jira reports progress here. Landfall never edits tickets.';
export const FOLLOW_UPS_EMPTY = 'No follow-ups yet. Add one below.';
export const FOLLOW_UPS_FAILED = 'The follow-ups could not be loaded.';

export const STATUS_LABEL: Record<FollowUpStatus, string> = {
  open: 'Open',
  'in-progress': 'In progress',
  done: 'Done',
  dropped: 'Dropped',
};
const STATUS_ORDER: readonly FollowUpStatus[] = ['open', 'in-progress', 'done', 'dropped'];

/** Why the Jira button is off, in words a person can act on. */
export const BLOCKED_COPY: Record<PushBlockedReason, string> = {
  'not-connected': 'Jira is not connected. An admin can connect it under Integrations.',
  'write-disabled': 'Creating tickets is switched off. An admin can turn on writing in the Jira integration settings.',
  'practice-room': 'Demo rooms never create real tickets.',
};

export const UNAVAILABLE_COPY = {
  'not-found': 'Ticket unavailable: Jira no longer has it.',
  forbidden: 'Ticket unavailable: Landfall is not allowed to read it.',
  unauthorized: 'Ticket unavailable: the Jira sign-in no longer works.',
} as const;

/** "checked 14:05", in the reader's own clock. Empty when the time is not a date. */
export function checkedAtLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `checked ${hh}:${mm}`;
}

/** Only an http(s) address becomes a link; anything else stays text. */
function safeHref(url: string): string | undefined {
  return /^https?:\/\//i.test(url) ? url : undefined;
}

export interface FollowUpHandlers {
  onStatus: (followUpId: string, status: FollowUpStatus) => void;
  onOwner: (followUpId: string, ownerUserId: string) => void;
  onDescription: (followUpId: string, description: string) => void;
  onAccept: (candidate: FollowUpCandidate) => void;
  onDismiss: (candidate: FollowUpCandidate) => void;
  onAdd: (description: string, ownerUserId?: string) => void;
  onPush: (followUpId: string) => void;
}

export interface FollowUpsViewProps extends FollowUpHandlers {
  data: FollowUpsList;
  members: readonly OrgMember[];
  /** Follow-ups whose Jira ticket is being created right now. */
  pushing?: ReadonlySet<string>;
  /** A short failure line per follow-up, from the last attempt. */
  errors?: Readonly<Record<string, string>>;
  /** A failure line for the section (add, accept, dismiss). */
  notice?: string;
  busy?: boolean;
  /**
   * A viewer (landfalls-ai/landfall#2408): the server refuses every follow-up write for them. The list and the
   * suggestions read the same. Status, owner and Create in Jira stay in view, disabled with the reason (the way
   * the Jira button already shows an unavailable action); Edit, Drop, Accept, Dismiss and the add form are
   * not drawn, and one line says why.
   */
  readOnly?: boolean;
}

function JiraStatus({ followUp }: { followUp: FollowUpView }): React.ReactElement | null {
  const { link, external } = followUp;
  if (!link) return null;
  const href = safeHref(link.issueUrl);
  return (
    <div className="fu-jira" data-testid="followup-jira">
      {href ? (
        <a className="fu-jira-key" href={href} target="_blank" rel="noreferrer noopener" title="Open this ticket in Jira">
          {link.issueKey}
        </a>
      ) : (
        <span className="fu-jira-key">{link.issueKey}</span>
      )}
      {external?.unavailable ? (
        <span className="fu-jira-note fu-jira-note--warn">{UNAVAILABLE_COPY[external.unavailable]}</span>
      ) : external ? (
        <span className="fu-jira-note">
          Jira: {external.statusName}
          {checkedAtLabel(external.checkedAt) ? ` (${checkedAtLabel(external.checkedAt)})` : ''}
        </span>
      ) : (
        <span className="fu-jira-note">Created in Jira. Its status shows here once Jira has been checked.</span>
      )}
    </div>
  );
}

function JiraButton({
  followUp,
  data,
  pushing,
  error,
  onPush,
  readOnly = false,
}: {
  followUp: FollowUpView;
  data: FollowUpsList;
  pushing: boolean;
  error?: string;
  onPush: (id: string) => void;
  readOnly?: boolean;
}): React.ReactElement | null {
  if (followUp.link || followUp.status === 'dropped') return null;
  const blocked = !data.pushAllowed;
  const reason = data.pushBlockedReason ? BLOCKED_COPY[data.pushBlockedReason] : undefined;
  return (
    <div className="fu-push">
      <Button
        small
        variant="outline"
        disabled={readOnly || blocked} busy={pushing}
        title={readOnly ? READ_ONLY_HINT : blocked ? reason : undefined}
        onClick={() => onPush(followUp.followUpId)}
      >
        {pushing ? 'Creating in Jira…' : 'Create in Jira'}
      </Button>
      {blocked && reason && (
        <span className="fu-hint">{reason}</span>
      )}
      {error && (
        <span className="fu-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

function FollowUpRow({
  followUp,
  data,
  members,
  pushing,
  error,
  handlers,
  readOnly = false,
}: {
  followUp: FollowUpView;
  data: FollowUpsList;
  members: readonly OrgMember[];
  pushing: boolean;
  error?: string;
  handlers: FollowUpHandlers;
  readOnly?: boolean;
}): React.ReactElement {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(followUp.description);
  const dropped = followUp.status === 'dropped';
  // The owner is stored by id and shown by name. A name the member list does not
  // carry any more (someone who left) stays on the row as text.
  const ownerKnown = followUp.ownerUserId ? members.some((m) => m.userId === followUp.ownerUserId) : false;
  return (
    <li className={`fu-row${dropped ? ' fu-row--dropped' : ''}`} data-testid="followup-row">
      <div className="fu-main">
        {editing ? (
          <div className="fu-edit">
            <textarea
              className="fu-textarea"
              aria-label="Follow-up description"
              value={draft}
              maxLength={2000}
              onChange={(e) => setDraft(e.target.value)}
            />
            <div className="fu-actions">
              <Button
                small
                variant="primary"
                disabled={!draft.trim() || draft.trim() === followUp.description}
                onClick={() => {
                  handlers.onDescription(followUp.followUpId, draft.trim());
                  setEditing(false);
                }}
              >
                Save
              </Button>
              <Button
                small
                variant="ghost"
                onClick={() => {
                  setDraft(followUp.description);
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <p className="fu-text">{followUp.description}</p>
        )}
        <div className="fu-meta">
          <span>Added by {followUp.createdBy}</span>
          {followUp.source.kind !== 'manual' && <span>from a {followUp.source.kind === 'improvement' ? 'suggested improvement' : 'suggested fix'}</span>}
        </div>
        <JiraStatus followUp={followUp} />
        <JiraButton followUp={followUp} data={data} pushing={pushing} error={error} onPush={handlers.onPush} readOnly={readOnly} />
      </div>
      <div className="fu-controls">
        <label className="fu-field">
          <span>Status</span>
          <select
            value={followUp.status}
            disabled={readOnly}
            title={readOnly ? READ_ONLY_HINT : undefined}
            onChange={(e) => handlers.onStatus(followUp.followUpId, e.target.value as FollowUpStatus)}
          >
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="fu-field">
          <span>Owner</span>
          <select
            value={ownerKnown ? followUp.ownerUserId : ''}
            disabled={readOnly}
            title={readOnly ? READ_ONLY_HINT : undefined}
            onChange={(e) => e.target.value && handlers.onOwner(followUp.followUpId, e.target.value)}
          >
            <option value="" disabled>
              {followUp.ownerName && !ownerKnown ? followUp.ownerName : 'No owner'}
            </option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.displayName}
              </option>
            ))}
          </select>
        </label>
        {!editing && !readOnly && (
          <div className="fu-actions">
            <Button small variant="ghost" onClick={() => setEditing(true)}>
              Edit
            </Button>
            {!dropped && (
              <Button small variant="ghost" onClick={() => handlers.onStatus(followUp.followUpId, 'dropped')}>
                Drop
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function Candidates({
  candidates,
  handlers,
  busy,
  readOnly = false,
}: {
  candidates: readonly FollowUpCandidate[];
  handlers: FollowUpHandlers;
  busy?: boolean;
  readOnly?: boolean;
}): React.ReactElement | null {
  if (candidates.length === 0) return null;
  return (
    <div className="fu-candidates" data-testid="followup-candidates">
      <h4 className="fu-sub">Suggested by the room</h4>
      <ul className="fu-list">
        {candidates.map((c) => (
          <li key={c.candidateKey} className="fu-row fu-row--candidate" data-testid="followup-candidate">
            <p className="fu-text">{c.text}</p>
            {!readOnly && (
              <div className="fu-actions">
                <Button small variant="primary" busy={busy} onClick={() => handlers.onAccept(c)}>
                  Accept
                </Button>
                <Button small variant="ghost" disabled={busy} onClick={() => handlers.onDismiss(c)}>
                  Dismiss
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddForm({ members, onAdd, busy }: { members: readonly OrgMember[]; onAdd: FollowUpHandlers['onAdd']; busy?: boolean }): React.ReactElement {
  const [text, setText] = useState('');
  const [owner, setOwner] = useState('');
  return (
    <form
      className="fu-add"
      onSubmit={(e) => {
        e.preventDefault();
        const description = text.trim();
        if (!description) return;
        onAdd(description, owner || undefined);
        setText('');
        setOwner('');
      }}
    >
      <label className="fu-field fu-field--grow">
        <span>Add a follow-up</span>
        <input
          type="text"
          value={text}
          maxLength={2000}
          placeholder="What should happen next?"
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <label className="fu-field">
        <span>Owner</span>
        <select value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">No owner</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.displayName}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" small variant="primary" disabled={!text.trim()} busy={busy}>
        Add
      </Button>
    </form>
  );
}

export function FollowUpsView(props: FollowUpsViewProps): React.ReactElement {
  const { data, members, pushing, errors, notice, busy, readOnly = false } = props;
  return (
    <div className="fu-section" data-testid="followups-section">
      <div className="doc-section-title fu-title">
        {FOLLOW_UPS_TITLE}
        <InfoTip label="About follow-ups">{FOLLOW_UPS_INTRO}</InfoTip>
      </div>
      {notice && (
        <p className="fu-error" role="alert">
          {notice}
        </p>
      )}
      {data.followUps.length === 0 ? (
        <p className="fu-empty">{FOLLOW_UPS_EMPTY}</p>
      ) : (
        <ul className="fu-list">
          {data.followUps.map((f) => (
            <FollowUpRow
              key={f.followUpId}
              followUp={f}
              data={data}
              members={members}
              pushing={pushing?.has(f.followUpId) ?? false}
              error={errors?.[f.followUpId]}
              handlers={props}
              readOnly={readOnly}
            />
          ))}
        </ul>
      )}
      <Candidates candidates={data.candidates} handlers={props} busy={busy} readOnly={readOnly} />
      {readOnly ? (
        <p className="fu-hint" data-testid="followups-read-only">
          {READ_ONLY_HINT}
        </p>
      ) : (
        <AddForm members={members} onAdd={props.onAdd} busy={busy} />
      )}
    </div>
  );
}

const PUSH_POLL_MS = 3000;
const PUSH_POLL_WINDOW_MS = 60_000;

/** Loads the incident's follow-ups and draws {@link FollowUpsView}. */
export function FollowUpsSection({ slug, incident }: { slug: string; incident: string }): React.ReactElement {
  const qc = useQueryClient();
  // A viewer reads the follow-ups and changes none of them (landfalls-ai/landfall#2408).
  const { isReadOnly: readOnly } = useMyRole(slug);
  const key = ['follow-ups', slug, incident] as const;
  const [pushing, setPushing] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | undefined>();
  const pushDeadline = useRef(0);

  const list = useQuery({
    queryKey: key,
    queryFn: () => listFollowUps(slug, incident),
    retry: false,
    // A ticket that is still being created resolves by itself: keep asking for a minute.
    refetchInterval: () => (pushing.size > 0 && Date.now() < pushDeadline.current ? PUSH_POLL_MS : false),
  });
  const membersQ = useQuery({ queryKey: ['org-members', slug], queryFn: () => listMembers(slug), retry: false, staleTime: 60_000 });

  // Stop showing "Creating in Jira" once the follow-up carries its link or the window ends.
  useEffect(() => {
    if (pushing.size === 0 || !list.data) return;
    const stillWaiting = new Set<string>();
    for (const id of pushing) {
      const f = list.data.followUps.find((x) => x.followUpId === id);
      if (f && !f.link && Date.now() < pushDeadline.current) stillWaiting.add(id);
    }
    if (stillWaiting.size !== pushing.size) setPushing(stillWaiting);
  }, [list.data, pushing]);

  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const fail = (what: string) => (e: unknown) => setNotice(`${what}${e instanceof Error && e.message ? `: ${e.message}` : '.'}`);

  const create = useMutation({
    mutationFn: (v: Parameters<typeof createFollowUp>[2]) => createFollowUp(slug, incident, v),
    onSuccess: () => { setNotice(undefined); return refresh(); },
    onError: fail('The follow-up could not be added'),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; patch: Parameters<typeof updateFollowUp>[3] }) => updateFollowUp(slug, incident, v.id, v.patch),
    onSuccess: () => { setNotice(undefined); return refresh(); },
    onError: fail('The follow-up could not be changed'),
  });
  const dismiss = useMutation({
    mutationFn: (c: FollowUpCandidate) => dismissCandidate(slug, incident, c.candidateKey),
    onSuccess: () => { setNotice(undefined); return refresh(); },
    onError: fail('The suggestion could not be dismissed'),
  });

  const onPush = (id: string): void => {
    setErrors((e) => ({ ...e, [id]: '' }));
    pushDeadline.current = Date.now() + PUSH_POLL_WINDOW_MS;
    setPushing((s) => new Set(s).add(id));
    pushToJira(slug, incident, id)
      .then((res) => {
        if (res.status === 'linked') {
          setPushing((s) => { const n = new Set(s); n.delete(id); return n; });
        }
        return refresh();
      })
      .catch((e: unknown) => {
        setPushing((s) => { const n = new Set(s); n.delete(id); return n; });
        const msg = e instanceof Error && e.message ? e.message : '';
        setErrors((x) => ({ ...x, [id]: `The ticket could not be created${msg ? `: ${msg}` : '.'}` }));
        return refresh();
      });
  };

  if (list.isLoading) return <div className="fu-section"><SkeletonLines count={3} /></div>;
  if (list.error || !list.data) {
    return (
      <div className="fu-section" data-testid="followups-section">
        <div className="doc-section-title">{FOLLOW_UPS_TITLE}</div>
        <p className="fu-error" role="alert">{FOLLOW_UPS_FAILED}</p>
        <Button small variant="outline" onClick={() => void list.refetch()}>Try again</Button>
      </div>
    );
  }

  return (
    <FollowUpsView
      data={list.data}
      members={membersQ.data ?? []}
      pushing={pushing}
      errors={errors}
      notice={notice}
      busy={create.isPending || update.isPending || dismiss.isPending}
      readOnly={readOnly}
      onStatus={(id, status) => update.mutate({ id, patch: { status } })}
      onOwner={(id, ownerUserId) => update.mutate({ id, patch: { ownerUserId } })}
      onDescription={(id, description) => update.mutate({ id, patch: { description } })}
      onAccept={(c) => create.mutate({ description: c.text, source: { kind: c.source.kind, ref: c.candidateKey } })}
      onDismiss={(c) => dismiss.mutate(c)}
      onAdd={(description, ownerUserId) => create.mutate({ description, ...(ownerUserId ? { ownerUserId } : {}), source: { kind: 'manual' } })}
      onPush={onPush}
    />
  );
}
