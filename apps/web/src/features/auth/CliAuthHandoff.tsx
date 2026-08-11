// CliAuthHandoff — feature 043, task T059. contracts/auth-flows.md §5.
//
// The browser half of the CLI sign-in. The `landfall` CLI opens this page with
// a loopback port and a one-time nonce it generated; this page mints a
// CLI-audience session from the ALREADY-AUTHENTICATED browser session and POSTs
// it back to `localhost:<port>`.
//
// ── Why the CLI does not do this itself ───────────────────────────────────
// Because the browser has already solved the hard part. Whoever is looking at
// this page signed in through whichever branch their organization uses —
// password, their own OIDC provider, or (personnel only) Keycloak — and the CLI
// never has to know which. That is FR-056/SC-010 made concrete: one branch
// resolver, in one place, and the CLI is not a second copy of it.
//
// The session minted here inherits the SAME organization pin and `amr` as the
// browser session that authorized it, and is never wider.
//
// ── The stale-token bug (2026-08-11) ──────────────────────────────────────
// This page used to treat "a token is sitting in localStorage" as "this
// browser is authenticated." Those are not the same thing: the web session
// TTL is 1 hour, and unlike every OTHER authenticated route in this app (see
// `App.tsx`'s `RequireSession`, which calls `/me` and clears+redirects on a
// dead session) this page never actually validated the token before using
// it — so a browser that had simply been idle for over an hour presented a
// dead token, the server refused it with the uniform 401, and the page dead-
// ended on an error telling the person to make sure `landfall login` was
// still running — which was never the problem, and which they could only
// recover from by manually clearing browser storage. Operators cannot ask
// every CLI user to do that.
//
// The fix: both "no token at all" and "a token the server just refused as
// dead" now do the SAME thing every other authenticated route in this app
// does — clear whatever's stale and redirect to sign-in, carrying this exact
// URL (port + nonce + org) as `returnTo`. `safeReturnTo` special-cases
// `/cli-auth` as org-agnostic, so a successful sign-in lands right back here
// and the handoff just runs. `landfall login` is then one-shot regardless of
// whether the browser was already authenticated — no manual steps, ever.
import React, { useEffect, useState } from 'react';
import { cliHandoff, getAccessToken, clearAccessToken } from '../../api';
import { AuthBrandHeader } from './AuthBrandHeader';
import { href } from '../../app/routes';
import { isSessionExpired } from '../org/apiErrors';

type Phase = 'working' | 'done' | 'error';

/** Same redirect `App.tsx`'s `RequireSession` and `apiErrors.tsx`'s
 * `signInAgain` already use elsewhere: carry the current URL as `returnTo` so
 * a successful sign-in comes right back here. */
function redirectToSignIn(): void {
  const destination = window.location.pathname + window.location.search;
  window.location.href = href.signIn(destination);
}

export function CliAuthHandoff(): React.ReactElement {
  const [phase, setPhase] = useState<Phase>('working');
  const [message, setMessage] = useState<string>('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const port = Number(params.get('port'));
    const nonce = params.get('nonce') ?? '';
    const orgSlug = params.get('org') ?? undefined;

    // The port is validated here AND server-side. It is only ever used to
    // build a `http://localhost:<port>` URL — never a hostname the caller
    // supplied, which is the whole reason the CLI passes a port rather than a
    // callback URL.
    //
    // ── localhost, not 127.0.0.1 (2026-08-11) ────────────────────────────
    // The CLI's loopback listener binds only `127.0.0.1` (IPv4), and this
    // used to fetch that literal IP. Chrome and Firefox treat an IP-literal
    // loopback address as a "potentially trustworthy" target exempt from
    // mixed-content blocking (per the Secure Contexts spec); WebKit/Safari
    // does not extend that exemption to the raw IP, only to the hostname
    // `localhost` — so this https page's fetch to `http://127.0.0.1:<port>`
    // was silently blocked in Safari ("Fetch API cannot load ... due to
    // access control checks" — no error Safari attributes to a real cause).
    // `localhost` resolves to the same loopback interface on every platform
    // this CLI ships for, and is what every other loopback-OAuth CLI (gcloud,
    // aws sso, gh) already uses for exactly this reason (RFC 8252 §7.3).
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !nonce) {
      setPhase('error');
      setMessage('This link is malformed. Run `landfall login` again.');
      return;
    }

    if (!getAccessToken()) {
      redirectToSignIn();
      return;
    }

    void (async () => {
      try {
        const session = await cliHandoff(port, orgSlug);
        // The nonce goes back with the token so the CLI can prove this response
        // came from the flow it started, and not from an unrelated local
        // process posting to its listener.
        const res = await fetch(`http://localhost:${port}/callback`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...session, nonce }),
        });
        if (!res.ok) throw new Error(`the CLI rejected the handoff (${res.status})`);
        setPhase('done');
        setMessage('You can close this tab and return to your terminal.');
      } catch (err) {
        // A dead browser session (the uniform 401) gets the SAME automatic
        // sign-in-and-return treatment as never having a token at all —
        // this is the fix, not the message below, which stays for the one
        // case it was always right about: the CLI's local listener itself
        // being unreachable (process exited, port closed, blocked).
        if (isSessionExpired(err)) {
          clearAccessToken();
          redirectToSignIn();
          return;
        }
        setPhase('error');
        setMessage(
          err instanceof Error
            ? `${err.message}. Make sure \`landfall login\` is still running.`
            : 'Something went wrong.',
        );
      }
    })();
  }, []);

  return (
    <main className="app">
      {/* Feature 103, User Story 5 (FR-017): the CLI browser-handoff variant
          of the sign-in page gets the same Beacon + storm-to-shore header. */}
      <AuthBrandHeader />
      <div className="card">
        <h1>
          {phase === 'working' && 'Connecting your command line…'}
          {phase === 'done' && 'Command line connected'}
          {phase === 'error' && 'Could not connect'}
        </h1>
        <p>{message || 'Handing your session to the Landfall CLI.'}</p>
      </div>
    </main>
  );
}
