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
//
// ── The silent-approval bug (2026-09-28) ─────────────────────────────────
// This page used to run the handoff on mount: whichever account happened to
// be signed in to the browser that opened the link was handed to the CLI,
// with no confirmation and without ever naming the account. A link opened in
// the wrong browser window (a second profile, a shared machine, a teammate's
// laptop) silently signed the CLI in as somebody else. The page now reads
// `/me` first and asks: it names the email and organization being connected,
// warns when the link's `?org=` differs from the session's own organization,
// and runs `cliHandoff` only when the person presses Connect. Cancel never
// calls it; "Switch account" signs this browser out and comes back here.
//
// specs/20261018-ui-overhaul T078/T079 (FR-031): the confirm card is the whole
// first screen under the wordmark (#2391 already took the mascot and the
// punchline off this page). Connect is the one button; Switch account and
// Cancel are links. While it works the title is the one sentence.
//
// specs/20261018-ui-overhaul (live Edge run): Landfall Edge signs in through this
// same page, and it used to be told "Connect the command line?" and to "return to
// your terminal". Edge now adds `client=edge` to the link and the page names it.
// That is wording and an audit-log label (`cliHandoff`'s `client`); the handoff,
// the session it mints and every check around it are the same for both.
import React, { useEffect, useRef, useState } from 'react';
import {
  cliHandoff,
  getAccessToken,
  clearAccessToken,
  clearSession,
  getMe,
  getRefreshToken,
  revokeSession,
  type MeProfile,
} from '../../api';
import { AuthBrandHeader } from './AuthBrandHeader';
import { href } from '../../app/routes';
import { isSessionExpired } from '../org/apiErrors';

type Phase = 'loading' | 'confirm' | 'working' | 'done' | 'cancelled' | 'error';

/** The app the link came from. The CLI sends nothing and keeps the page's old words. */
type Client = 'cli' | 'edge';

/** What the page calls the app it is connecting. The CLI's lines are what it has always said. */
const COPY: Record<
  Client,
  { confirmTitle: string; app: string; working: string; done: string; doneMessage: string; malformed: string }
> = {
  cli: {
    confirmTitle: 'Connect the command line?',
    app: 'the landfall CLI',
    working: 'Connecting your command line…',
    done: 'Command line connected',
    doneMessage: 'You can close this tab and return to your terminal.',
    malformed: 'This link is malformed. Run `landfall login` again.',
  },
  edge: {
    confirmTitle: 'Connect Landfall Edge?',
    app: 'Landfall Edge',
    working: 'Connecting Landfall Edge…',
    done: 'Landfall Edge connected',
    doneMessage: 'You can close this tab and return to Landfall Edge.',
    malformed: 'This link is malformed. Start the sign-in again from Landfall Edge.',
  },
};

/** Only the exact word `edge` names a client; anything else is the CLI. */
function readClient(search: string): Client {
  return new URLSearchParams(search).get('client') === 'edge' ? 'edge' : 'cli';
}

interface HandoffParams {
  port: number | undefined;
  nonce: string;
  orgSlug: string | undefined;
}

/** Same redirect `App.tsx`'s `RequireSession` and `apiErrors.tsx`'s
 * `signInAgain` already use elsewhere: carry the current URL as `returnTo` so
 * a successful sign-in comes right back here. */
function redirectToSignIn(): void {
  const destination = window.location.pathname + window.location.search;
  window.location.href = href.signIn(destination);
}

/** Reads and validates the link. `null` means malformed. */
function readParams(search: string): HandoffParams | null {
  const params = new URLSearchParams(search);
  const rawPort = params.get('port');
  // Feature 105: port is OPTIONAL — a CLI new enough to rely solely on
  // polling has no loopback listener and sends none. When present it is
  // still validated exactly as before (malformed ⇒ refuse) and used for
  // the best-effort local push.
  const port = rawPort === null ? undefined : Number(rawPort);
  const nonce = params.get('nonce') ?? '';
  const orgSlug = params.get('org') || undefined;
  const portInvalid =
    port !== undefined && (!Number.isInteger(port) || port < 1024 || port > 65535);
  if (portInvalid || !nonce) return null;
  return { port, nonce, orgSlug };
}

export function CliAuthHandoff(): React.ReactElement {
  const [phase, setPhase] = useState<Phase>('loading');
  const [message, setMessage] = useState<string>('');
  const [me, setMe] = useState<MeProfile | null>(null);
  const [params, setParams] = useState<HandoffParams | null>(null);
  const [client] = useState<Client>(() => readClient(window.location.search));
  const copy = COPY[client];
  // One handoff per page load, however many times the button is pressed.
  const started = useRef(false);

  useEffect(() => {
    const parsed = readParams(window.location.search);
    if (!parsed) {
      setPhase('error');
      setMessage(copy.malformed);
      return;
    }
    setParams(parsed);

    if (!getAccessToken()) {
      redirectToSignIn();
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const profile = await getMe();
        if (cancelled) return;
        setMe(profile);
        setPhase('confirm');
      } catch (err) {
        if (cancelled) return;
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
    return () => {
      cancelled = true;
    };
  }, []);

  async function connect(): Promise<void> {
    if (!params || started.current) return;
    started.current = true;
    setPhase('working');
    setMessage('');
    const { port, orgSlug, nonce } = params;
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
      const session = await cliHandoff(port, orgSlug, nonce, client === 'edge' ? 'edge' : undefined);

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
      setMessage(copy.doneMessage);
    } catch (err) {
      if (isSessionExpired(err)) {
        clearAccessToken();
        redirectToSignIn();
        return;
      }
      setPhase('error');
      setMessage(err instanceof Error ? err.message : 'Something went wrong.');
    }
  }

  async function switchAccount(): Promise<void> {
    // The same best-effort sign-out `SwitchOrgMenu`/`OrgSwitcher` do, then
    // back through sign-in with this exact URL as `returnTo` (`safeReturnTo`
    // honours `/cli-auth` for any organization).
    const rt = getRefreshToken();
    if (rt) await revokeSession(rt);
    clearSession();
    redirectToSignIn();
  }

  function cancel(): void {
    started.current = true;
    setPhase('cancelled');
    setMessage('Cancelled. Nothing was connected. You can close this tab.');
  }

  const email = me?.email ?? '';
  const sessionOrg = me?.sessionOrganization ?? null;
  const requestedOrg = params?.orgSlug;
  const orgMismatch = Boolean(sessionOrg && requestedOrg && requestedOrg !== sessionOrg.slug);

  return (
    <main className="app">
      {/* The browser-handoff variant of the sign-in page (CLI and Edge) shares the header. */}
      <AuthBrandHeader />
      <div className="card">
        {phase === 'confirm' ? (
          <>
            <h1>{copy.confirmTitle}</h1>
            <p>
              This signs {copy.app} on this computer in as <strong>{email}</strong>
              {sessionOrg ? (
                <>
                  {' '}in <strong>{sessionOrg.name}</strong>
                </>
              ) : null}
              .
            </p>
            {orgMismatch && sessionOrg ? (
              <p className="error" role="alert" data-testid="cli-auth-org-mismatch">
                This link asks for the organization {requestedOrg}, but this browser is signed in
                to {sessionOrg.name} ({sessionOrg.slug}). Connect only if that is what you meant,
                or switch account.
              </p>
            ) : null}
            <button
              type="button"
              className="button"
              data-testid="cli-auth-connect"
              onClick={() => void connect()}
            >
              Connect as {email}
            </button>
            <div className="auth-actions">
              <button
                type="button"
                className="link"
                data-testid="cli-auth-switch"
                onClick={() => void switchAccount()}
              >
                Switch account
              </button>
              <button type="button" className="link" data-testid="cli-auth-cancel" onClick={cancel}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <h1>
              {phase === 'loading' && 'Checking your account…'}
              {phase === 'working' && copy.working}
              {phase === 'done' && copy.done}
              {phase === 'cancelled' && 'Not connected'}
              {phase === 'error' && 'Could not connect'}
            </h1>
            {/* specs/20261018-ui-overhaul T078: while it is working, the title is
                the one sentence; the two filler lines under it said the same.
                The outcome lines ("You can close this tab ...") stay. */}
            {message ? <p>{message}</p> : null}
          </>
        )}
      </div>
    </main>
  );
}
