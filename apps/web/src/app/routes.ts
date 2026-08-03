// Query-param routing, centralized. The app deliberately uses query params
// (not paths) so deep links from emails keep working byte-for-byte:
//   ?resetPassword=1&token=…     password reset confirm (037, US5)
//   ?invite=… | /invitations/accept?token=…   invitation accept
//   ?org=1&slug=…                org dashboard
//   ?warroom=1&slug=…&incident=…  the incident war room
//   ?integrations=1&slug=…        integrations settings
//   ?security=1&slug=…            SSO + domain settings (043)
//   ?postmortem=1&slug=…&incident=…  postmortem document
//   ?comms=1&slug=…&incident=…       stakeholder comms
//   ?status=1&slug=…&incident=…      exec status page
//   ?connectAssistant=1&slug=…&req=… hosted-connector consent screen (042)
//   /cli-auth?port=…&nonce=…         the CLI browser handoff (043)
//   /auth/sso/complete?token=…       landing after a tenant-OIDC sign-in (043)
// Precedence mirrors the historical App.tsx switch so no existing link
// changes meaning.
//
// Feature 048 (Problem A): every authenticated `kind` above is now wrapped by
// `App.tsx`'s `RequireSession` guard. A signed-out visitor is sent to `/`
// (the onboarding entry) carrying `?returnTo=<the page they asked for>` via
// `href.signIn` below — read directly off `window.location`, the same way
// `OnboardingFlow` already reads its own one-off query flags
// (`signInNotice`/`startIntent`), so this file's `Route` type does not need a
// new kind just to shuttle one string through a page that already parses raw
// query params for exactly this reason.

export type Route =
  | { kind: 'warroom' | 'postmortem' | 'comms' | 'status'; slug: string; incident: string }
  | { kind: 'integrations' | 'org' | 'security'; slug: string }
  | { kind: 'accept-invite' }
  | { kind: 'reset-password'; token: string | null }
  // Feature 043. These two are PATH routes rather than query params because
  // they are targets of an external redirect (the CLI, and the customer's
  // identity provider), and a path is what those systems have registered.
  | { kind: 'cli-auth' }
  | { kind: 'sso-complete'; token: string | null; org: string | null; returnTo: string | null }
  // Feature 042 — the hosted connector's consent screen. `GET /mcp/authorize`
  // 302s here with a signed envelope; the app's normal sign-in runs first.
  | { kind: 'connect-assistant'; slug: string; req: string | null }
  | { kind: 'onboarding' };

export function parseRoute(): Route {
  const p = new URLSearchParams(window.location.search);
  const slug = p.get('slug') ?? '';
  const incident = p.get('incident') ?? '';
  if (p.get('warroom')) return { kind: 'warroom', slug, incident };
  if (p.get('integrations')) return { kind: 'integrations', slug };
  if (p.get('security')) return { kind: 'security', slug };
  if (p.get('org')) return { kind: 'org', slug };
  if (p.get('postmortem')) return { kind: 'postmortem', slug, incident };
  if (p.get('comms')) return { kind: 'comms', slug, incident };
  if (p.get('status')) return { kind: 'status', slug, incident };
  if (p.get('resetPassword')) return { kind: 'reset-password', token: p.get('token') };
  if (p.get('connectAssistant')) return { kind: 'connect-assistant', slug, req: p.get('req') };
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/cli-auth') return { kind: 'cli-auth' };
  if (path === '/auth/sso/complete') {
    return {
      kind: 'sso-complete',
      token: p.get('token'),
      org: p.get('org'),
      returnTo: p.get('returnTo'),
    };
  }
  if (path === '/invitations/accept' || p.has('invite')) return { kind: 'accept-invite' };
  return { kind: 'onboarding' };
}

function q(params: Record<string, string>): string {
  const usp = new URLSearchParams(params);
  return `?${usp.toString()}`;
}

/** Internal link builders — the only place app URLs are assembled. */
export const href = {
  org: (slug: string) => q({ org: '1', slug }),
  warroom: (slug: string, incident: string) => q({ warroom: '1', slug, incident }),
  integrations: (slug: string) => q({ integrations: '1', slug }),
  security: (slug: string) => q({ security: '1', slug }),
  postmortem: (slug: string, incident: string) => q({ postmortem: '1', slug, incident }),
  comms: (slug: string, incident: string) => q({ comms: '1', slug, incident }),
  status: (slug: string, incident: string) => q({ status: '1', slug, incident }),
  connectAssistant: (slug: string, req: string) => q({ connectAssistant: '1', slug, req }),
  /**
   * Where a signed-out visitor is sent, carrying the destination they asked
   * for. `returnTo` is a same-origin `pathname + search` string — never a
   * full URL — so there is nothing here for an open redirect to exploit.
   */
  signIn: (returnTo: string) => q({ returnTo }),
};
