import React, { useCallback, useEffect, useState } from 'react';
import {
  listInvitations,
  sendInvitation,
  revokeInvitation,
  type Invitation,
} from '../api';
// Feature 048 (task 8): no raw API error code reaches this screen — an
// expired session gets the uniform notice + a way back in, everything else a
// humanized sentence.
import { ApiErrorNotice } from '../features/org/apiErrors';

interface InvitationsProps {
  slug: string;
}

const ROLES = ['admin', 'responder', 'viewer'] as const;
type Role = (typeof ROLES)[number];

export function Invitations({ slug }: InvitationsProps): React.ReactElement {
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  // Feature 048 (task 8): the raw caught error, not a pre-stringified message —
  // rendering needs to tell "session expired" apart from everything else.
  const [listError, setListError] = useState<unknown>(null);

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('responder');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<unknown>(null);

  const [revokingId, setRevokingId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setListError(null);
    try {
      const result = await listInvitations(slug);
      setInvitations(result);
    } catch (err) {
      setListError(err);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onSend(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSendError(null);
    setSending(true);
    try {
      const created = await sendInvitation(slug, email.trim(), role);
      // `invite.sent` is emitted by the server (feature 102). The `count: 1`
      // written here was a literal, so the property could only ever say one.
      setInvitations((prev) => [created, ...prev.filter((i) => i.id !== created.id)]);
      setEmail('');
    } catch (err) {
      setSendError(err);
    } finally {
      setSending(false);
    }
  }

  async function onRevoke(id: string): Promise<void> {
    setRevokingId(id);
    setListError(null);
    try {
      await revokeInvitation(slug, id);
      setInvitations((prev) => prev.filter((i) => i.id !== id));
    } catch (err) {
      setListError(err);
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="card">
      <h1>Invite your team</h1>
      <p className="muted">Send an invitation to add people to this organization.</p>

      <form onSubmit={onSend}>
        <label htmlFor="invite-email">Email</label>
        <input
          id="invite-email"
          type="email"
          required
          placeholder="teammate@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />

        <label htmlFor="invite-role">Role</label>
        <select
          id="invite-role"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {r.charAt(0).toUpperCase() + r.slice(1)}
            </option>
          ))}
        </select>

        {sendError ? <ApiErrorNotice error={sendError} fallback="Could not send invitation." /> : null}
        <button type="submit" disabled={sending || email.trim() === ''} aria-busy={sending || undefined}>
          {sending ? 'Sending…' : 'Send invitation'}
        </button>
      </form>

      <div className="invite-list">
        <h2 className="section-title">Pending &amp; recent</h2>
        {loading ? (
          <p className="muted small">Loading invitations…</p>
        ) : listError ? (
          <ApiErrorNotice error={listError} fallback="Could not load invitations." what="your invitations" />
        ) : invitations.length === 0 ? (
          <p className="muted small">No invitations yet.</p>
        ) : (
          <ul className="invite-items">
            {invitations.map((inv) => (
              <li key={inv.id} className="invite-item">
                <div className="invite-info">
                  <span className="invite-email">{inv.email}</span>
                  <span className="invite-meta">
                    {inv.role} · <span className={`status status-${inv.status}`}>{inv.status}</span>
                  </span>
                </div>
                {inv.status === 'pending' && (
                  <button
                    type="button"
                    className="link danger"
                    disabled={revokingId === inv.id}
                    onClick={() => void onRevoke(inv.id)}
                  >
                    {revokingId === inv.id ? 'Revoking…' : 'Revoke'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
