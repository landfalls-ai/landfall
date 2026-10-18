// RedeemSharePage — where an incident invite email or a pasted share link
// actually lands (feature 048).
//
// The backend has minted `${base}/o/:slug/incidents/:id/share/redeem?ticket=…`
// links since feature 037 — the invite email, and the Share dialog's copied
// link, both promise "an existing account lands directly in this incident; a
// newcomer joins as a named guest". But the SPA never routed that path, so
// every one of those links fell through to the sign-in picker and the ticket
// was silently dropped. This page closes that loop.
//
// Three ways in, in order of least surprise:
//   1. Already signed in → straight to the war room. The visitor's own session
//      governs what they can see; the ticket is not consumed, so the link
//      still works from another device.
//   2. "Continue as {email}" — the magic-link job (feature 037): the ticket
//      re-admits the account it was minted for, no password needed. The email
//      shown is decoded (not verified) from the ticket purely for display; the
//      server re-verifies everything on redeem.
//   3. A named guest — gated server-side by the organization's guest-join
//      setting (feature 024), surfaced here with a plain sentence when off.
import React, { useState } from 'react';
import { getAccessToken, setSession, redeemIncidentShare } from '../api';
import { href } from '../app/routes';
import { Brand } from '@landfall/warroom-ui';
import '../styles.css';

function ticketFromUrl(): string {
  try {
    return new URLSearchParams(window.location.search).get('ticket') ?? '';
  } catch {
    return '';
  }
}

/** Display-only decode of the ticket's `email` claim. Never trusted. */
function ticketEmail(ticket: string): string | null {
  const parts = ticket.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as {
      email?: unknown;
    };
    return typeof payload.email === 'string' ? payload.email : null;
  } catch {
    return null;
  }
}

function humanizeRedeemError(message: string): string {
  if (message.includes('guest_join_disabled')) {
    return 'This organization does not allow guest access. Ask whoever shared the link to invite you as a member instead.';
  }
  if (message.includes('account_required')) {
    // The server refused the member path WITHOUT consuming the ticket, so
    // the guest form below still works with this same link.
    return 'No Landfall account exists for that email yet — join as a guest below, or ask for an organization invitation to get an account.';
  }
  if (/gone|expired|already used|invalid/i.test(message)) {
    return 'This link has expired or was already used — share links are single-use. Ask for a fresh one.';
  }
  return message;
}

export function RedeemSharePage({
  slug,
  incident,
}: {
  slug: string;
  incident: string;
}): React.ReactElement {
  const [ticket] = useState<string>(() => ticketFromUrl());
  const [minterEmail] = useState<string | null>(() => ticketEmail(ticketFromUrl()));
  const [guestName, setGuestName] = useState('');
  const [busy, setBusy] = useState<'member' | 'guest' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const warroomUrl = href.warroom(slug, incident);

  // Already signed in: their own session is the credential — no redeem, no
  // ticket consumed, straight to the room.
  const signedIn = Boolean(getAccessToken());
  React.useEffect(() => {
    if (signedIn) window.location.replace(warroomUrl);
  }, [signedIn, warroomUrl]);

  async function redeem(asGuest: boolean): Promise<void> {
    setError(null);
    setBusy(asGuest ? 'guest' : 'member');
    try {
      const result = await redeemIncidentShare(
        slug,
        incident,
        ticket,
        asGuest ? guestName.trim() : undefined,
      );
      setSession({ accessToken: result.accessToken, refreshToken: result.refreshToken });
      window.location.href = warroomUrl;
    } catch (err) {
      setError(humanizeRedeemError(err instanceof Error ? err.message : 'Could not join.'));
      setBusy(null);
    }
  }

  return (
    <main className="app">
      <div className="brand">
        <Brand size={22} />
      </div>
      {signedIn ? (
        <div className="card">
          <h1>Opening the war room…</h1>
          <p className="muted">You&apos;re already signed in.</p>
        </div>
      ) : !ticket ? (
        <div className="card">
          <h1>This link is incomplete</h1>
          <p className="muted">
            It&apos;s missing its ticket — it may have been trimmed when it was copied. Ask for a
            fresh link.
          </p>
        </div>
      ) : (
        <>
          <div className="card">
            <h1>Join this incident</h1>
            <p className="muted">
              You&apos;ve been invited into a live incident war room. The link is single-use.
            </p>
            {error && <p className="error">{error}</p>}

            {minterEmail && (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={busy !== null}
                  aria-busy={busy !== null || undefined}
                  onClick={() => void redeem(false)}
                >
                  {busy === 'member' ? 'Joining…' : `Continue as ${minterEmail}`}
                </button>
                <p className="muted small">
                  That&apos;s the account this link was created for — continuing signs it in, no
                  password needed.
                </p>
              </>
            )}
          </div>

          <div className="card">
            <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.1rem' }}>
              {minterEmail ? 'Not you? Join as a guest' : 'Join as a guest'}
            </h2>
            <p className="muted small" style={{ marginTop: 0 }}>
              Guests take part under their own name, with access to this incident only.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (guestName.trim()) void redeem(true);
              }}
            >
              <label htmlFor="guest-name">Your name</label>
              <input
                id="guest-name"
                type="text"
                required
                placeholder="Dana from networking"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
              />
              <button
                type="submit"
                disabled={busy !== null || !guestName.trim()}
                aria-busy={busy !== null || undefined}
              >
                {busy === 'guest' ? 'Joining…' : 'Join as guest'}
              </button>
            </form>
            <a className="link" href={href.signIn(warroomUrl)}>
              Have a Landfall account? Sign in instead
            </a>
          </div>
        </>
      )}
    </main>
  );
}
