// Query-param routing, centralized. The app deliberately uses query params
// (not paths) so deep links from emails keep working byte-for-byte:
//   ?resetPassword=1&token=…     password reset confirm (037, US5)
//   ?verifyEmail=1&token=…       email address confirmation (specs/20261010-cost-guardrails)
//   ?invite=… | /invitations/accept?token=…   invitation accept
//   ?org=1&slug=…                org dashboard
//   ?warroom=1&slug=…&incident=…  the incident war room
//   ?integrations=1&slug=…        integrations settings
//   ?security=1&slug=…            SSO + domain settings (043)
//   ?postmortem=1&slug=…&incident=…  postmortem document
//   ?comms=1&slug=…&incident=…       stakeholder comms (&view=sent opens its Sent view)
//   ?status=1&slug=…&incident=…      the retired status page: Comms, on its Sent view
//                                     (specs/20261018-ui-overhaul, T043/T044)
//   ?connectAssistant=1&slug=…&req=… hosted-connector consent screen (042)
//   /cli-auth?port=…&nonce=…         the CLI browser handoff (043)
//   /auth/sso/complete?token=…       landing after a tenant-OIDC sign-in (043)
//   /o/:slug                          org dashboard (path form — see below)
//   /o/:slug/incidents/:id/share/redeem?ticket=…  incident share/invite landing
// Precedence mirrors the historical App.tsx switch so no existing link
// changes meaning. The two `/o/…` PATH routes exist because the backend has
// been minting them all along — `Organization.workspaceUrl` and every
// incident-share/invite email link use `${base}/o/…` — while the SPA only
// parsed query params, so those links landed on the sign-in screen and the
// ticket was silently dropped. CloudFront's SPA fallback serves index.html
// for any path, so parsing them is all that was missing. Query params keep
// precedence: internal `href.*` links are query-shaped and must not change
// meaning when the address bar happens to carry an `/o/…` path.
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
  // Feature 20260817-095429: `sub` (a humanActorId) selects a teammate's
  // sub-investigation so the view is linkable and survives a reload.
  | { kind: 'warroom'; slug: string; incident: string; sub: string | null }
  | { kind: 'postmortem' | 'context'; slug: string; incident: string }
  // specs/20261018-ui-overhaul (T044): the Status tab merged into Comms, so `?status=1` is this
  // route on its Sent view and there is no `status` route kind any more.
  | { kind: 'comms'; slug: string; incident: string; view: 'draft' | 'sent' }
  | { kind: 'integrations' | 'org' | 'security'; slug: string }
  /** Feature 20260904-091743: the member's own settings (profile, assistants, API keys). */
  | { kind: 'me'; slug: string; tab: string | null }
  | { kind: 'accept-invite' }
  | { kind: 'reset-password'; token: string | null }
  | { kind: 'verify-email'; token: string | null }
  // Feature 043. These two are PATH routes rather than query params because
  // they are targets of an external redirect (the CLI, and the customer's
  // identity provider), and a path is what those systems have registered.
  | { kind: 'cli-auth' }
  | {
      kind: 'sso-complete';
      token: string | null;
      /** feature 114: present only for the plain web sign-in path (never for
       * the CLI-audience branch — see tenant-auth.service.ts's own doc). */
      refreshToken: string | null;
      org: string | null;
      returnTo: string | null;
    }
  // Feature 042 — the hosted connector's consent screen. `GET /mcp/authorize`
  // 302s here with a signed envelope; the app's normal sign-in runs first.
  | { kind: 'connect-assistant'; slug: string; req: string | null }
  // The landing page for an emailed incident invite / pasted share link. The
  // single-use ticket rides in `?ticket=`; the page (`RedeemSharePage`) is the
  // ONLY unauthenticated incident surface, because the ticket IS the credential.
  | { kind: 'redeem-share'; slug: string; incident: string }
  | { kind: 'onboarding' };

export function parseRoute(): Route {
  const p = new URLSearchParams(window.location.search);
  const slug = p.get('slug') ?? '';
  const incident = p.get('incident') ?? '';
  // External callbacks are matched by PATH first (2026-09-28). They carry
  // their own query parameters, and `landfall login --org acme` sends
  // `/cli-auth?nonce=…&org=acme` (and a tenant sign-in lands on
  // `/auth/sso/complete?…&org=acme`): checked after the query routes, that `org`
  // matched the org dashboard, the handoff page never rendered, and the CLI
  // waited until it timed out.
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/cli-auth') return { kind: 'cli-auth' };
  if (path === '/auth/sso/complete') {
    return {
      kind: 'sso-complete',
      token: p.get('token'),
      refreshToken: p.get('refreshToken'),
      org: p.get('org'),
      returnTo: p.get('returnTo'),
    };
  }
  if (p.get('warroom')) return { kind: 'warroom', slug, incident, sub: p.get('sub') };
  if (p.get('me')) return { kind: 'me', slug, tab: p.get('tab') };
  if (p.get('integrations')) return { kind: 'integrations', slug };
  if (p.get('security')) return { kind: 'security', slug };
  if (p.get('org')) return { kind: 'org', slug };
  if (p.get('postmortem')) return { kind: 'postmortem', slug, incident };
  if (p.get('comms')) return { kind: 'comms', slug, incident, view: p.get('view') === 'sent' ? 'sent' : 'draft' };
  // An old Status link lands on Comms' Sent view, unless the address names a view itself.
  if (p.get('status')) return { kind: 'comms', slug, incident, view: p.get('view') === 'draft' ? 'draft' : 'sent' };
  if (p.get('context')) return { kind: 'context', slug, incident };
  if (p.get('resetPassword')) return { kind: 'reset-password', token: p.get('token') };
  if (p.get('verifyEmail')) return { kind: 'verify-email', token: p.get('token') };
  if (p.get('connectAssistant')) return { kind: 'connect-assistant', slug, req: p.get('req') };
  if (path === '/invitations/accept' || p.has('invite')) return { kind: 'accept-invite' };
  // `/o/:slug/incidents/:id/share/redeem` — the exact shape
  // `IncidentShareService.mint` has always emitted into emails and the Share
  // dialog's copied link.
  const redeem = path.match(/^\/o\/([a-z0-9][a-z0-9-]*)\/incidents\/([^/]+)\/share\/redeem$/);
  if (redeem) return { kind: 'redeem-share', slug: redeem[1], incident: redeem[2] };
  // `/o/:slug` — the org dashboard's path form (`Organization.workspaceUrl`,
  // email dashboard links). `?tab=` still selects the dashboard tab.
  const orgPath = path.match(/^\/o\/([a-z0-9][a-z0-9-]*)$/);
  if (orgPath) return { kind: 'org', slug: orgPath[1] };
  return { kind: 'onboarding' };
}

function q(params: Record<string, string>): string {
  const usp = new URLSearchParams(params);
  // Root-anchored (`/?…`, not `?…`): a bare `?…` href resolves against the
  // CURRENT pathname, so a link followed from one of the `/o/…` path routes
  // above would drag that stale path along forever. Anchoring at `/` makes
  // every internal link mean the same thing from every page.
  return `/?${usp.toString()}`;
}

/** Internal link builders — the only place app URLs are assembled. */
export const href = {
  org: (slug: string) => q({ org: '1', slug }),
  // The org dashboard's tabs, as the rail links them (`&tab=…`), and the
  // settings drawer's section — named builders so `@landfall/org-ui`'s
  // `OrgRoutes` can be satisfied without string concatenation at call sites
  // (specs/20260914-090029-edge-desktop-parity, P3b).
  incidents: (slug: string) => q({ org: '1', slug, tab: 'incidents' }),
  grandbo: (slug: string) => q({ org: '1', slug, tab: 'grandbo' }),
  architecture: (slug: string) => q({ org: '1', slug, tab: 'architecture' }),
  oncall: (slug: string) => q({ org: '1', slug, tab: 'oncall' }),
  // 20260921-112107: one entity's page (`resource` = `<kind>:<id>`).
  resources: (slug: string, key?: string | null) => q(key ? { org: '1', slug, tab: 'resources', resource: key } : { org: '1', slug, tab: 'resources' }),
  settings: (slug: string, section?: string | null) =>
    q(section ? { org: '1', slug, tab: 'settings', section } : { org: '1', slug, tab: 'settings' }),
  me: (slug: string, tab?: string | null) => q(tab ? { me: '1', slug, tab } : { me: '1', slug }),
  warroom: (slug: string, incident: string, sub?: string | null) =>
    q(sub ? { warroom: '1', slug, incident, sub } : { warroom: '1', slug, incident }),
  integrations: (slug: string, section?: string | null) =>
    q(section ? { org: '1', slug, tab: 'integrations', section } : { org: '1', slug, tab: 'integrations' }),
  security: (slug: string) => q({ security: '1', slug }),
  postmortem: (slug: string, incident: string) => q({ postmortem: '1', slug, incident }),
  comms: (slug: string, incident: string) => q({ comms: '1', slug, incident }),
  // The retired Status tab: its address is Comms on the Sent view (the host contract keeps `status` for one release).
  status: (slug: string, incident: string) => q({ comms: '1', slug, incident, view: 'sent' }),
  context: (slug: string, incident: string) => q({ context: '1', slug, incident }),
  connectAssistant: (slug: string, req: string) => q({ connectAssistant: '1', slug, req }),
  /**
   * Where a signed-out visitor is sent, carrying the destination they asked
   * for. `returnTo` is a same-origin `pathname + search` string — never a
   * full URL — so there is nothing here for an open redirect to exploit.
   */
  signIn: (returnTo: string) => q({ returnTo }),
};
