// CliAuthHandoff — feature 043, task T059. contracts/auth-flows.md §5.
//
// The browser half of the CLI sign-in. The `landfall` CLI opens this page with
// a loopback port and a one-time nonce it generated; this page mints a
// CLI-audience session from the ALREADY-AUTHENTICATED browser session.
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
// it. Fix: both "no token at all" and "a token the server just refused as
// dead" now redirect to sign-in carrying this exact URL as `returnTo`.
// `safeReturnTo` special-cases `/cli-auth` as org-agnostic, so a successful
// sign-in lands right back here and the handoff just runs.
//
// ── The Safari mixed-content bug (2026-08-11) ─────────────────────────────
// The second half of this page used to POST the minted session to
// `http://<host>:<port>/callback` (the CLI's own loopback listener) — first
// tried as `127.0.0.1`, then `localhost` after a Safari report, neither of
// which actually fixed it: WebKit refuses an `https:` page's `fetch()` to
// ANY `http:` target outright (confirmed live — zero entry in Safari's own
// Network panel for the request, meaning it never even attempted to send
// it; a real CORS failure would still show an OPTIONS entry). No hostname
// choice fixes a categorical block.
//
// The real fix (feature 105) is architectural: `cliHandoff()` now ALSO
// stores a redeemable grant server-side (keyed by the same nonce), which the
// CLI can retrieve over an ordinary server-to-server HTTPS poll — entirely
// outside the browser, so CORS/mixed-content never enter into it. The push
// below is KEPT as a best-effort fast path (near-instant in Chromium/Firefox,
// where it still works) but its failure is no longer fatal: the grant
// already covers every browser, Safari included, via the CLI's poll loop.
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
    const rawPort = params.get('port');
    // Feature 105: port is now OPTIONAL — a CLI new enough to rely solely on
    // polling has no loopback listener and sends none. When present it is
    // still validated exactly as before (malformed ⇒ refuse) and used for
    // the best-effort local push.
    const port = rawPort === null ? undefined : Number(rawPort);
    const nonce = params.get('nonce') ?? '';
    const orgSlug = params.get('org') ?? undefined;

    const portInvalid =
      port !== undefined && (!Number.isInteger(port) || port < 1024 || port > 65535);
    if (portInvalid || !nonce) {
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
        // The grant this stores server-side (keyed by `nonce`) is what makes
        // the push attempt below best-effort rather than load-bearing.
        //
        // `port` is passed through AS-IS — never defaulted to 0. `cliHandoff`
        // omits the field entirely from the request body when it's
        // `undefined`; sending a literal 0 instead would make the server see
        // a PRESENT-but-invalid port (`safeCliPort(0)` fails its 1024..65535
        // range check) rather than "no port supplied", which throws the
        // SAME uniform 401 `isSessionExpired` below reacts to — a poll-only
        // CLI (no `?port=` in the URL at all) would then be misread as a
        // dead session and redirected to sign-in in a loop, never actually
        // reaching the poll grant this call already stored.
        const session = await cliHandoff(port, orgSlug, nonce);

        if (port !== undefined) {
          try {
            const res = await fetch(`http://localhost:${port}/callback`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ...session, nonce }),
            });
            if (!res.ok) throw new Error(`the CLI rejected the handoff (${res.status})`);
          } catch {
            // Ignored — Safari (and any other environment that can't reach
            // the loopback listener) falls through to the CLI's own poll
            // loop, which redeems the SAME grant this call already stored.
          }
        }

        setPhase('done');
        setMessage('You can close this tab and return to your terminal.');
      } catch (err) {
        // A dead browser session (the uniform 401) gets the SAME automatic
        // sign-in-and-return treatment as never having a token at all.
        if (isSessionExpired(err)) {
          clearAccessToken();
          redirectToSignIn();
          return;
        }
        setPhase('error');
        setMessage(err instanceof Error ? err.message : 'Something went wrong.');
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
