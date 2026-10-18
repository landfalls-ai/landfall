// ConnectAssistantPage — the consent screen (feature 042, FR-005; feature 086
// adds the global, organization-agnostic entry point).
//
// ⚠️ THIS IS A PHISHING SURFACE, and it is designed as one.
//
// Any application on the internet can register itself with Landfall and pick
// its own `client_name`. A manager who taps a link in a message can arrive here
// looking at an application calling itself "Claude" that is nothing of the
// sort. So the screen never renders that name as an identity:
//
//   • the name is labelled explicitly as SELF-DECLARED and UNVERIFIED;
//   • the REDIRECT HOST is shown, because that is the one thing the attacker
//     cannot fake — it is where the credential will actually be delivered;
//   • the capabilities are itemised in plain language, not as scope strings;
//   • `mcp:ack` — the only capability that writes anything — is a SEPARATE,
//     DEFAULT-UNCHECKED checkbox, so it is never granted by momentum;
//   • Decline is a real, equally-weighted choice, reachable even before an
//     organization has been resolved (feature 086) — a person must never be
//     forced through org selection just to say no.
//
// The page requires a signed-in Landfall session. It does not authenticate
// anyone itself: the app's normal sign-in runs first, with whatever method the
// organization uses, and the person lands back here.
//
// ── Feature 086: the global address carries NO organization in its URL ──────
//
// `slug` (the route's `?slug=` param) is EMPTY for a connection made through
// the global, directory-installable address — `authorize()` deliberately omits
// it (research D1/D2, oauth-provider.ts). This page then resolves one itself,
// entirely from data the signed-in session already legitimately has access to:
//
//   1. `GET /me` → `sessionOrganization` — a tenant-OIDC session's own pin.
//      No picker: a pinned session cannot act on any other organization
//      anyway, so offering a choice would be a false one.
//   2. `GET /me/organizations` — the caller's own active memberships. Exactly
//      one auto-selects; more than one requires an explicit pick; zero shows
//      an honest "you don't belong to an organization yet" state that cannot
//      proceed to approval.
//
// Whatever is resolved here is a HINT the server re-verifies independently
// (`consentDecision`) before minting anything — this page's job is to present
// a choice, never to decide one.

import React, { useEffect, useMemo, useState } from 'react';
import { getAccessToken } from '../api';
import { postConsentDecision } from '../api/assistants';
import { getMe, getMyOrganizations } from '../api/me';
import { resolveOrgChoice, type OrgResolution as ResolvedOrgChoice } from './connect-assistant-resolution';
import { Brand, Button } from '@landfall/warroom-ui';
import { href } from '../app/routes';

interface Props {
  /** The signed envelope from `GET /mcp/authorize`. Opaque to this page. */
  req: string | null;
  /** Empty for the global address (feature 086) — resolved on this page. */
  slug: string;
}

/** Claims the envelope carries that are safe to show without verifying here. */
interface EnvelopePreview {
  redirectHost: string;
  scopes: string[];
  incidentNumber?: number;
}

/**
 * Read the display fields out of the signed envelope for RENDERING ONLY.
 *
 * The signature is verified by the API when the decision is posted; nothing on
 * this page is trusted for an authorization decision, and the server re-derives
 * every one of these values from its own verified copy. Decoding here exists so
 * the manager can see what they are approving without a second round trip.
 */
function preview(req: string | null): EnvelopePreview | null {
  if (!req) return null;
  try {
    const payload = JSON.parse(atob(req.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as {
      env?: {
        clientId?: string;
        redirectUri?: string;
        scopes?: string[];
        incidentNumber?: number;
      };
    };
    const env = payload.env;
    if (!env) return null;
    let redirectHost = 'an unknown destination';
    try {
      const u = new URL(env.redirectUri ?? '');
      redirectHost = u.protocol === 'http:' || u.protocol === 'https:' ? u.host : u.protocol;
    } catch {
      /* keep the fallback */
    }
    return {
      redirectHost,
      scopes: env.scopes ?? ['mcp:read'],
      ...(env.incidentNumber !== undefined ? { incidentNumber: env.incidentNumber } : {}),
    };
  } catch {
    return null;
  }
}

/** Plain-language descriptions. A manager should not have to read a scope string. */
const SCOPE_TEXT: Record<string, { title: string; detail: string }> = {
  'mcp:read': {
    title: 'Read your incidents',
    detail:
      'List ongoing incidents, read their status and investigation, get a manager brief, and see what is waiting on a decision.',
  },
  'mcp:ack': {
    title: 'Record that you have seen an incident',
    detail:
      'Post an acknowledgement to the war room under your name. It changes nothing else — not severity, not lifecycle, not any approval.',
  },
};

/**
 * Feature 086's org-resolution outcome, in the order it is attempted.
 * `ResolvedOrgChoice` is the pure, DOM-free decision from
 * `connect-assistant-resolution.ts` (session-pinned/auto/picker/none) —
 * reused by type, not re-declared, so the two can never drift apart. The
 * remaining three states are page-only (route already named an org; still
 * fetching; the fetch itself failed).
 */
type OrgResolution =
  | { kind: 'from-route'; slug: string }
  | ResolvedOrgChoice
  | { kind: 'loading' }
  | { kind: 'error' };

export function ConnectAssistantPage({ req, slug }: Props): React.ReactElement {
  const env = useMemo(() => preview(req), [req]);
  const [grantAck, setGrantAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolution, setResolution] = useState<OrgResolution>(
    slug ? { kind: 'from-route', slug } : { kind: 'loading' },
  );
  const [picked, setPicked] = useState<string>('');

  const signedIn = getAccessToken() !== null;
  const offersAck = env?.scopes.includes('mcp:ack') ?? false;

  // Feature 086: resolve an organization only for the global address (empty
  // `slug`), only once signed in, and only once — re-running this on every
  // render would race the picker's own selection state.
  useEffect(() => {
    if (slug || !signedIn) return;
    let cancelled = false;
    (async () => {
      try {
        const me = await getMe();
        if (cancelled) return;
        // A pinned session's own org short-circuits BEFORE the memberships
        // call — no picker is possible or needed for it (resolveOrgChoice
        // encodes the same order the server trusts, research D1).
        if (me.sessionOrganization) {
          setResolution(resolveOrgChoice(me.sessionOrganization, []));
          return;
        }
        const orgs = await getMyOrganizations();
        if (!cancelled) setResolution(resolveOrgChoice(null, orgs));
      } catch {
        if (!cancelled) setResolution({ kind: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, signedIn]);

  /** The slug this decision will actually be posted with, if any. */
  const resolvedSlug: string | null =
    resolution.kind === 'from-route' || resolution.kind === 'session-pinned' || resolution.kind === 'auto'
      ? resolution.slug
      : resolution.kind === 'picker'
        ? picked || null
        : null;

  const orgLabel: string | null =
    resolution.kind === 'from-route'
      ? resolution.slug
      : resolution.kind === 'session-pinned' || resolution.kind === 'auto'
        ? resolution.name
        : resolution.kind === 'picker' && picked
          ? (resolution.options.find((o) => o.slug === picked)?.name ?? picked)
          : null;

  async function decide(approve: boolean): Promise<void> {
    if (!req) return;
    setBusy(true);
    setError(null);
    try {
      const scopes = ['mcp:read', ...(approve && grantAck && offersAck ? ['mcp:ack'] : [])];
      const { redirectTo } = await postConsentDecision({
        req,
        approve,
        scopes,
        ...(resolvedSlug ? { slug: resolvedSlug } : {}),
      });
      window.location.replace(redirectTo);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  if (!req || !env) {
    return (
      <Shell>
        <h1>That connection request is not valid</h1>
        <p className="muted">
          It may have expired. Start again from your assistant app and you will be brought back here.
        </p>
      </Shell>
    );
  }

  if (!signedIn) {
    return (
      <Shell>
        <h1>Sign in to connect your assistant</h1>
        <p className="muted">
          Sign in to Landfall the way you normally do, and you will be returned to this screen to
          approve the connection.
        </p>
        {/* specs/20261018-ui-overhaul: carry this consent URL as `returnTo`, the
            redirect CliAuthHandoff and RequireSession already use, so signing in
            really does come back here (it went to `/` and dropped the request). */}
        <Button onClick={() => window.location.assign(href.signIn(window.location.pathname + window.location.search))}>
          Sign in
        </Button>
      </Shell>
    );
  }

  // Feature 086: the global address's org-resolution states, rendered BEFORE
  // the ordinary consent body — decline is still reachable from here (the
  // buttons below render regardless), so a person is never trapped into
  // picking an organization just to say no.
  if (resolution.kind === 'loading') {
    return (
      <Shell>
        <h1>Connect an assistant</h1>
        <p className="muted">Finding your organization…</p>
      </Shell>
    );
  }
  if (resolution.kind === 'error') {
    return (
      <Shell>
        <h1>Something went wrong</h1>
        <p className="muted">Could not look up your organizations. Try again from your assistant app.</p>
      </Shell>
    );
  }
  if (resolution.kind === 'none') {
    return (
      <Shell>
        <h1>You don&apos;t belong to an organization yet</h1>
        <p className="muted">
          This Landfall account isn&apos;t a member of any organization, so there is nothing to
          connect this assistant to. Join or create one first, then try again.
        </p>
        <div style={{ display: 'flex', gap: 12 }}>
          <Button variant="ghost" onClick={() => void decide(false)} disabled={busy}>
            Decline
          </Button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1>Connect an assistant{orgLabel ? ` to ${orgLabel}` : ''}</h1>

      {/* The attacker-controlled part, framed as attacker-controlled. */}
      <div className="card" style={{ borderLeft: '3px solid var(--warn, #d08700)' }}>
        <p style={{ margin: 0 }}>
          <strong>An app that calls itself an assistant</strong> is asking for access.
        </p>
        <p className="muted" style={{ marginBottom: 0 }}>
          Landfall cannot verify who wrote this app or what it is called. What it{' '}
          <em>can</em> tell you is where your access would be delivered:{' '}
          <strong>{env.redirectHost}</strong>. If you do not recognise that, decline.
        </p>
      </div>

      {resolution.kind === 'picker' && (
        <div className="card">
          <p style={{ marginTop: 0 }}>
            <strong>Which organization?</strong> You belong to more than one.
          </p>
          {resolution.options.map((o) => (
            <label key={o.slug} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0' }}>
              <input
                type="radio"
                name="org"
                value={o.slug}
                checked={picked === o.slug}
                onChange={() => setPicked(o.slug)}
              />
              <span>{o.name}</span>
            </label>
          ))}
        </div>
      )}

      <p>
        This connection would cover{' '}
        <strong>
          {env.incidentNumber === undefined
            ? `every incident in ${orgLabel ?? 'the organization you pick'}`
            : `one incident only (${orgLabel} ${env.incidentNumber})`}
        </strong>
        .
      </p>

      <ul style={{ listStyle: 'none', padding: 0 }}>
        <li>
          <strong>{SCOPE_TEXT['mcp:read'].title}</strong>
          <div className="muted">{SCOPE_TEXT['mcp:read'].detail}</div>
        </li>
      </ul>

      {offersAck && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          {/* DEFAULT UNCHECKED. The one capability that writes is never granted
              by momentum — the manager has to reach for it. */}
          <input
            type="checkbox"
            checked={grantAck}
            onChange={(e) => setGrantAck(e.target.checked)}
          />
          <span>
            <strong>{SCOPE_TEXT['mcp:ack'].title}</strong>
            <div className="muted">{SCOPE_TEXT['mcp:ack'].detail}</div>
          </span>
        </label>
      )}

      <p className="muted">
        This connection can never approve a fix, run anything, change a severity, page anyone, or
        message a stakeholder. You can revoke it from Landfall at any time.
      </p>

      {error && <p className="error">{error}</p>}

      <div style={{ display: 'flex', gap: 12 }}>
        <Button onClick={() => void decide(true)} disabled={!resolvedSlug} busy={busy}>
          Approve
        </Button>
        <Button variant="ghost" onClick={() => void decide(false)} disabled={busy}>
          Decline
        </Button>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <main className="app">
      <div className="brand">
        <Brand size={22} />
      </div>
      <div className="card">{children}</div>
    </main>
  );
}
