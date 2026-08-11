// CliAuthHandoff — feature 043, task T059. contracts/auth-flows.md §5.
//
// The browser half of the CLI sign-in. The `landfall` CLI opens this page with
// a loopback port and a one-time nonce it generated; this page mints a
// CLI-audience session from the ALREADY-AUTHENTICATED browser session and POSTs
// it back to `127.0.0.1:<port>`.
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

import React, { useEffect, useState } from 'react';
import { cliHandoff, getAccessToken } from '../../api';
import { AuthBrandHeader } from './AuthBrandHeader';

type Phase = 'working' | 'done' | 'needs-signin' | 'error';

export function CliAuthHandoff(): React.ReactElement {
  const [phase, setPhase] = useState<Phase>('working');
  const [message, setMessage] = useState<string>('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const port = Number(params.get('port'));
    const nonce = params.get('nonce') ?? '';
    const orgSlug = params.get('org') ?? undefined;

    // The port is validated here AND server-side. It is only ever used to
    // build a `http://127.0.0.1:<port>` URL — never a hostname the caller
    // supplied, which is the whole reason the CLI passes a port rather than a
    // callback URL.
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !nonce) {
      setPhase('error');
      setMessage('This link is malformed. Run `landfall login` again.');
      return;
    }

    if (!getAccessToken()) {
      setPhase('needs-signin');
      setMessage('Sign in to Landfall in this browser, then run `landfall login` again.');
      return;
    }

    void (async () => {
      try {
        const session = await cliHandoff(port, orgSlug);
        // The nonce goes back with the token so the CLI can prove this response
        // came from the flow it started, and not from an unrelated local
        // process posting to its listener.
        const res = await fetch(`http://127.0.0.1:${port}/callback`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...session, nonce }),
        });
        if (!res.ok) throw new Error(`the CLI rejected the handoff (${res.status})`);
        setPhase('done');
        setMessage('You can close this tab and return to your terminal.');
      } catch (err) {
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
      {/* Feature 102, User Story 5 (FR-017): the CLI browser-handoff variant
          of the sign-in page gets the same Beacon + storm-to-shore header. */}
      <AuthBrandHeader />
      <div className="card">
        <h1>
          {phase === 'working' && 'Connecting your command line…'}
          {phase === 'done' && 'Command line connected'}
          {phase === 'needs-signin' && 'Sign in first'}
          {phase === 'error' && 'Could not connect'}
        </h1>
        <p>{message || 'Handing your session to the Landfall CLI.'}</p>
      </div>
    </main>
  );
}
