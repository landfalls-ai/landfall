// Query-param routing, centralized. The app deliberately uses query params
// (not paths) so deep links from emails keep working byte-for-byte:
//   ?token=…                     magic-link verify (onboarding)
//   ?resetPassword=1&token=…     password reset confirm (037, US5)
//   ?invite=… | /invitations/accept?token=…   invitation accept
//   ?org=1&slug=…                org dashboard
//   ?warroom=1&slug=…&incident=…  the incident war room
//   ?integrations=1&slug=…        integrations settings
//   ?postmortem=1&slug=…&incident=…  postmortem document
//   ?comms=1&slug=…&incident=…       stakeholder comms
//   ?status=1&slug=…&incident=…      exec status page
// Precedence mirrors the historical App.tsx switch so no existing link
// changes meaning.

export type Route =
  | { kind: 'warroom' | 'postmortem' | 'comms' | 'status'; slug: string; incident: string }
  | { kind: 'integrations' | 'org'; slug: string }
  | { kind: 'accept-invite' }
  | { kind: 'reset-password'; token: string | null }
  | { kind: 'onboarding'; token: string | null };

export function parseRoute(): Route {
  const p = new URLSearchParams(window.location.search);
  const slug = p.get('slug') ?? '';
  const incident = p.get('incident') ?? '';
  if (p.get('warroom')) return { kind: 'warroom', slug, incident };
  if (p.get('integrations')) return { kind: 'integrations', slug };
  if (p.get('org')) return { kind: 'org', slug };
  if (p.get('postmortem')) return { kind: 'postmortem', slug, incident };
  if (p.get('comms')) return { kind: 'comms', slug, incident };
  if (p.get('status')) return { kind: 'status', slug, incident };
  if (p.get('resetPassword')) return { kind: 'reset-password', token: p.get('token') };
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/invitations/accept' || p.has('invite')) return { kind: 'accept-invite' };
  return { kind: 'onboarding', token: p.get('token') };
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
  postmortem: (slug: string, incident: string) => q({ postmortem: '1', slug, incident }),
  comms: (slug: string, incident: string) => q({ comms: '1', slug, incident }),
  status: (slug: string, incident: string) => q({ status: '1', slug, incident }),
};
