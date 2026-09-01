// SsoCompletePage — feature 043. Where a tenant-OIDC sign-in lands.
//
// The API's callback has already done everything that matters: verified the
// assertion against the organization's own keys, resolved the identity through
// the composite-keyed lookup, checked membership, and minted an org-pinned
// Landfall session. This page's whole job is to take that session out of the
// URL, put it where the rest of the app expects it, and get out of the way.
//
// The token is stripped from the address bar immediately: a session sitting in
// `window.location` ends up in browser history, in the `Referer` of the next
// outbound request, and in any analytics that records URLs.

import React, { useEffect, useState } from 'react';
import { setSession } from '../api';
import { Brand } from '@landfall/warroom-ui';

interface Props {
  token: string | null;
  /** feature 114: present only for the plain web sign-in path. */
  refreshToken: string | null;
  org: string | null;
  returnTo: string | null;
}

/**
 * Accept only a same-origin path. The value made a round trip through the
 * customer's identity provider, so it is treated as untrusted here even though
 * the server validated it on the way out — this is the second of the two
 * places an open redirect could be introduced, and it costs four lines.
 */
function safePath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return '/';
  }
  return value;
}

export function SsoCompletePage({ token, refreshToken, org, returnTo }: Props): React.ReactElement {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError('That sign-in link is no longer valid. Please sign in again.');
      return;
    }
    setSession({ accessToken: token, refreshToken: refreshToken ?? undefined });
    // Feature 045: nothing about the organization is written here. The minted
    // session is pinned to it, so `GET /me` names it authoritatively on the
    // next screen — and that is also where the recall list gets its display
    // name from (FR-012: from an authenticated session, never from a URL
    // parameter that made a round trip through an identity provider).
    void org;

    // Strip the token from the address bar BEFORE navigating anywhere.
    window.history.replaceState(null, '', safePath(returnTo));
    window.location.replace(safePath(returnTo));
  }, [token, refreshToken, org, returnTo]);

  return (
    <main className="app">
      <div className="brand">
        <Brand size={22} />
      </div>
      <div className="card">
        <h1>{error ? 'Sign-in failed' : 'Signing you in…'}</h1>
        {error && <p className="error">{error}</p>}
      </div>
    </main>
  );
}
