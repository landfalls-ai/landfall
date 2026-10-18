// MembersPanel: Settings, People and access, Members (specs/20261018-ui-overhaul,
// FR-028, FR-024, task T061). Replaces the invitation form that used to lead the
// page. People come first as a table (members as Active, pending invitations as
// Invited); "Invite people" is the one primary action and opens a side panel with
// the form; revoking an invitation is a row action that asks first.
//
// Role changes are not here: the API has no route for them. The email column is
// not here either: the members route leaves emails out on purpose, so an invited
// row is named by its email and a member by their display name.
//
// The tour gate stays: until the guided demo is finished or skipped the invite
// button is replaced by the reason and both ways out (feature 048, FR-006).
//
// An invitation that has run out of time is a row with one action, "Invite again", which opens the
// invite panel with that address and role filled in (the server revokes only a pending invitation,
// and a fresh one for the same address is allowed). The address is checked before it is sent, as
// the native `type="email"` check no longer runs for a form that is not submitted natively.
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  DataTable,
  Drawer,
  EmptyState,
  Field,
  InfoTip,
  LinkButton,
  Modal,
  type DataTableColumn,
  type MenuItemSpec,
} from '@landfall/warroom-ui';
import { listInvitations, listMembers, revokeInvitation, sendInvitation, type Invitation } from '../api';
import { roleLabel } from '../hooks/useMyRole';
import { ApiErrorNotice, SkeletonLines } from '../features/org/apiErrors';
import { useContactStatus } from '../features/contact/useContactStatus';
import { SectionHeader } from '../features/shared/SectionHeader';
import {
  INVITE_ROLES,
  ROLE_HELP,
  INVITE_EMAIL_ERROR,
  buildPeopleRows,
  contactLabel,
  invitationsMeta,
  inviteRoleOf,
  isPlausibleEmail,
  statusLabel,
  type InviteRole,
  type PersonRow,
} from './membersModel';
import { enterRuns } from '../features/settings/formKeys';
import '../features/settings/settings.css';

/** Why inviting is held back, and where the two ways out go. */
export interface InviteGate {
  /** The tour's own room, or the organization home when there is none. */
  tourHref: string;
  /** Skipping is only possible when there is a tour to skip. */
  canSkip: boolean;
  skipping: boolean;
  onSkip: () => void;
}

interface MembersPanelProps {
  slug: string;
  inviteGate?: InviteGate;
  /** Render with the invite panel open (string-render tests). */
  initialInviteOpen?: boolean;
}

const MEMBERS_KEY = (slug: string): readonly unknown[] => ['org-members', slug];
const INVITATIONS_KEY = (slug: string): readonly unknown[] => ['org-invitations', slug];

function statusTone(row: PersonRow): 'success' | 'accent' | 'warning' {
  if (row.status === 'active') return 'success';
  return row.status === 'invited' ? 'accent' : 'warning';
}

/** The confirmation before an invitation is revoked. Exported for its own test. */
export function RevokeInvitationDialog({
  email,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  email: string;
  busy: boolean;
  error: unknown;
  onConfirm: () => void;
  onCancel: () => void;
}): React.ReactElement {
  return (
    <Modal title="Revoke invitation" onClose={onCancel} width={420}>
      <p className="st-confirm-text">{`${email} will no longer be able to join with this invitation.`}</p>
      {error ? <ApiErrorNotice error={error} fallback="Could not revoke the invitation." /> : null}
      <div className="st-confirm-actions">
        <Button variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onConfirm} busy={busy}>
          {busy ? 'Revoking…' : 'Revoke invitation'}
        </Button>
      </div>
    </Modal>
  );
}

export function MembersPanel({ slug, inviteGate, initialInviteOpen = false }: MembersPanelProps): React.ReactElement {
  const queryClient = useQueryClient();
  const membersQuery = useQuery({ queryKey: MEMBERS_KEY(slug), queryFn: () => listMembers(slug), staleTime: 30_000 });
  const invitationsQuery = useQuery({ queryKey: INVITATIONS_KEY(slug), queryFn: () => listInvitations(slug), staleTime: 30_000 });
  // Admin only, and this section is an admin's: states, never values.
  const contactStatus = useContactStatus(slug, true);

  const [inviteOpen, setInviteOpen] = useState(initialInviteOpen);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InviteRole>('responder');
  const [revoking, setRevoking] = useState<PersonRow | null>(null);
  // Set by a send attempt with an address that cannot be one; cleared as soon as the field changes.
  const [emailError, setEmailError] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () => sendInvitation(slug, email.trim(), role),
    onSuccess: (created: Invitation) => {
      // `invite.sent` is emitted by the server (feature 102).
      queryClient.setQueryData<Invitation[]>(INVITATIONS_KEY(slug), (prev) => [created, ...(prev ?? []).filter((i) => i.id !== created.id)]);
      setEmail('');
      setInviteOpen(false);
    },
  });
  const revoke = useMutation({
    mutationFn: (invitationId: string) => revokeInvitation(slug, invitationId),
    onSuccess: (_void, invitationId) => {
      queryClient.setQueryData<Invitation[]>(INVITATIONS_KEY(slug), (prev) => (prev ?? []).filter((i) => i.id !== invitationId));
      setRevoking(null);
    },
  });

  const rows = buildPeopleRows(membersQuery.data ?? [], invitationsQuery.data ?? []);
  const activeCount = rows.filter((r) => r.status === 'active').length;
  const title = membersQuery.data ? `Members (${activeCount})` : 'Members';
  // The count is the people who have joined; the table also lists the invited, so the heading says so.
  const meta = membersQuery.data ? invitationsMeta(rows) : '';

  const columns: Array<DataTableColumn<PersonRow>> = [
    { id: 'name', header: 'Name', cell: (r) => <span className="st-person">{r.name}</span> },
    { id: 'role', header: 'Role', cell: (r) => roleLabel(r.role) },
    {
      id: 'status',
      header: 'Status',
      priority: 2,
      cell: (r) => (
        <Badge small tone={statusTone(r)}>
          {statusLabel(r.status)}
        </Badge>
      ),
    },
    { id: 'contact', header: 'On-call contact', priority: 3, cell: (r) => contactLabel(r, contactStatus) || '' },
  ];

  const inviteAgain = (row: PersonRow): void => {
    send.reset();
    setEmailError(null);
    setEmail(row.name);
    setRole(inviteRoleOf(row.role));
    setInviteOpen(true);
  };
  const rowActions = (row: PersonRow): MenuItemSpec[] => {
    if (row.status === 'invited' && row.invitationId) return [{ id: 'revoke', label: 'Revoke invitation', onSelect: () => setRevoking(row) }];
    // Not while the tour gate holds inviting back.
    if (row.status === 'expired' && !inviteGate) return [{ id: 'again', label: 'Invite again', onSelect: () => inviteAgain(row) }];
    return [];
  };

  const closeInvite = (): void => {
    setInviteOpen(false);
    setEmailError(null);
    send.reset();
  };
  const submit = (): void => {
    if (email.trim() === '' || send.isPending) return;
    if (!isPlausibleEmail(email)) {
      setEmailError(INVITE_EMAIL_ERROR);
      return;
    }
    send.mutate();
  };

  return (
    <section className="st-section" data-testid="members-panel">
      <SectionHeader
        title={title}
        meta={meta}
        action={
          inviteGate ? null : (
            <Button variant="primary" small onClick={() => setInviteOpen(true)}>
              Invite people
            </Button>
          )
        }
      />

      {inviteGate && (
        <div className="st-gate" data-testid="invite-gate">
          <p className="st-gate-text">Take the tour first, so you know what you are inviting people to.</p>
          <div className="st-gate-actions">
            <LinkButton variant="primary" small href={inviteGate.tourHref}>
              Start the tour
            </LinkButton>
            <Button variant="outline" small disabled={!inviteGate.canSkip} busy={inviteGate.skipping} onClick={inviteGate.onSkip}>
              {inviteGate.skipping ? 'Skipping…' : 'Skip'}
            </Button>
          </div>
        </div>
      )}

      {membersQuery.isLoading && <SkeletonLines count={3} />}
      {membersQuery.isError && <ApiErrorNotice error={membersQuery.error} fallback="Could not load your members." what="your members" />}
      {invitationsQuery.isError && !membersQuery.isError && (
        <ApiErrorNotice error={invitationsQuery.error} fallback="Could not load invitations." what="your invitations" />
      )}
      {revoke.isError && !revoking && <ApiErrorNotice error={revoke.error} fallback="Could not revoke the invitation." />}
      {membersQuery.isSuccess && (
        <DataTable
          label="People"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.key}
          rowActions={rowActions}
          empty={<EmptyState compact title="No one is here yet" />}
        />
      )}

      <Drawer
        open={inviteOpen}
        onOpenChange={(open) => (open ? setInviteOpen(true) : closeInvite())}
        title="Invite people"
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={closeInvite}>
              Cancel
            </Button>
            <Button variant="primary" busy={send.isPending} disabled={email.trim() === ''} onClick={submit}>
              {send.isPending ? 'Sending…' : 'Send invitation'}
            </Button>
          </>
        }
      >
        <form className="st-form" onSubmit={(e) => e.preventDefault()} onKeyDown={enterRuns(submit)}>
          <Field label="Email" required {...(emailError ? { error: emailError } : {})}>
            <input
              type="email"
              required
              placeholder="teammate@company.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailError(null);
              }}
            />
          </Field>
          <Field label="Role" info={<InfoTip label="About roles">{ROLE_HELP}</InfoTip>}>
            <select value={role} onChange={(e) => setRole(e.target.value as InviteRole)}>
              {INVITE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {roleLabel(r)}
                </option>
              ))}
            </select>
          </Field>
          {send.isError && <ApiErrorNotice error={send.error} fallback="Could not send invitation." />}
        </form>
      </Drawer>

      {revoking?.invitationId && (
        <RevokeInvitationDialog
          email={revoking.name}
          busy={revoke.isPending}
          error={revoke.isError ? revoke.error : null}
          onConfirm={() => revoke.mutate(revoking.invitationId as string)}
          onCancel={() => {
            setRevoking(null);
            revoke.reset();
          }}
        />
      )}
    </section>
  );
}
