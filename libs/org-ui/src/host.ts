// host.ts — the injection seam for the organization-level surface
// (specs/20260914-090029-edge-desktop-parity, research R4; plan.md "libs/org-ui").
//
// The same idea as `libs/warroom-ui/src/host.ts`, one level up: `apps/web`
// and the Edge panel render the SAME Home, Incidents, Integrations, Grandbo,
// Architecture, Settings and Your-settings pages, and every place those
// pages used to reach into the web shell — `app/routes`, `app/navigate`,
// `window.location`, `history.replaceState`, `import.meta.env`, the
// analytics client, `WarRoomPage` — is an INPUT here instead. What the two
// hosts answer differently:
//
//   • ROUTES. The web builds `?org=1&slug=…` URLs and pushes history; the
//     panel builds `landfall-edge://` routes and changes a destination.
//   • THE ADDRESS. A page's section (`&section=audit`) and its filters live
//     in the URL on the web so a view can be shared; the panel keeps them in
//     its destination state. `readQuery`/`writeQuery` are the seam.
//   • THE SESSION. The web has a browser session (`localStorage` token);
//     the panel's session is the daemon's. `sessionAvailable()` answers
//     "may I ask `/me`?"; `onSessionExpired()` is where "Sign in again" goes.
//   • THE ROOM FRAME. The three document views (Postmortem, Comms, Status)
//     render INSIDE the incident page; `docFrame` is the host's page around
//     them (P3c) — `WarRoomPage` on the web, `IncidentPage` in the panel.
//   • ANALYTICS and the GUIDED DEMO are the web's; `track`/`onView` are
//     optional and the panel leaves them empty.
//
// FAIL LOUD: `orgHost()` throws when unconfigured, for `warRoomHost()`'s
// reason.
import type React from 'react';
import type { IncidentTab, WarRoomRoutes } from '@landfall/warroom-ui';

export type IntegrationsSection = 'catalog' | 'marketplace' | 'vendor-status';
export type OrgSettingsSection =
  | 'general'
  | 'members'
  | 'security'
  | 'billing'
  | 'maintenance-windows'
  | 'governance'
  | 'workflows'
  | 'beacon'
  /** Feature 20260921-101054 (FR-025): the instructions document. */
  | 'instructions'
  /** specs/20261018-ui-overhaul (T060): Agent instructions, which `beacon` and `instructions` now alias. */
  | 'agent'
  | 'audit';
export type YourSettingsTab = 'profile' | 'contact' | 'assistants' | 'api-keys';

export interface OrgRoutes extends WarRoomRoutes {
  incidents(slug: string): string;
  integrations(slug: string, section?: IntegrationsSection): string;
  grandbo(slug: string): string;
  architecture(slug: string): string;
  /** 20260921-112107: the organisation's page for one entity (`key` = `<kind>:<id>`). */
  resources(slug: string, key?: string): string;
  settings(slug: string, section?: OrgSettingsSection): string;
  me(slug: string, tab?: YourSettingsTab): string;
  /** Where a signed-out visitor is sent, carrying where they were. */
  signIn(returnTo: string): string;
}

export interface DocFrameProps {
  slug: string;
  incident: string;
  tab: Exclude<IncidentTab, 'canvas'>;
  doc: { note?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode };
}

export interface NavigateOptions {
  replace?: boolean;
}

export interface OrgHost {
  href: OrgRoutes;
  /** Intercept an internal link click, as `WarRoomHost.handleLinkClick` does. */
  handleLinkClick(event: React.MouseEvent<HTMLAnchorElement>, href: string | undefined): void;
  /** Go to an in-app route (one `href` above produced). `replace` is for a
   * redirect-style hop, so the address the person came from does not become a
   * Back stop; the panel keeps no history and ignores it. */
  navigate(href: string, options?: NavigateOptions): void;
  /** A real top-level navigation to somewhere that is not this app (GitHub's
   * install flow, an IdP's test page): the browser follows it; the panel
   * opens the system browser. */
  openExternal(url: string): void;
  /** The current page's own query state — a section, a filter. The web keeps
   * it in the URL; the panel in its destination. `writeQuery(undefined)`
   * deletes the key. */
  readQuery(key: string): string | undefined;
  /** The whole query string (no leading `?`) for pages that parse several keys. */
  readSearch(): string;
  writeQuery(patch: Record<string, string | undefined>): void;
  /** This app's own origin, for callback URLs shown to a person (the IdP
   * settings' SSO callback): `window.location.origin` on the web, the
   * daemon's `webBase` in the panel. */
  appOrigin(): string;
  /** May the surface ask `/me`? False for a guest joined by link. */
  sessionAvailable(): boolean;
  /** "Sign in again" from an expired-session notice. */
  onSessionExpired(): void;
  /** The page around a document view (P3c). */
  docFrame(props: DocFrameProps): React.ReactElement;
  /** Analytics, when the host has any. */
  track?(event: string, props?: Record<string, unknown>): void;
  onView?(page: string, props?: Record<string, unknown>): void;
  /** Where the web's guided-demo affordances mount; the panel leaves it out. */
  overviewExtra?: React.ReactNode;
  /**
   * What the host adds to the Incidents tab (specs/20261002-124029-practice-rooms,
   * review finding 13): the web's Demo button. The page asks twice, once for the
   * header actions beside "Declare incident" and once for the empty state, and
   * says which in `placement` so a host can answer each differently (the web
   * keeps its one dialog on the header answer). A function, because the answer
   * needs the organization. The panel leaves it out and shows nothing there,
   * which is why the demo's client lives in `apps/web` and needs no proxy row.
   */
  incidentsExtra?: (p: { slug: string; placement: IncidentsExtraPlacement }) => React.ReactNode;
}

export type IncidentsExtraPlacement = 'header' | 'empty';

let host: OrgHost | undefined;

export function configureOrgUi(next: OrgHost): void {
  host = next;
}

export function orgHost(): OrgHost {
  if (!host) {
    throw new Error(
      '@landfall/org-ui was used before configureOrgUi() was called. ' +
        'The hosting application must supply href, navigation and the session seam at startup — ' +
        'there is deliberately no default.',
    );
  }
  return host;
}

export function __resetOrgHostForTests(): void {
  host = undefined;
}

export function isOrgUiConfigured(): boolean {
  return host !== undefined;
}

/** Route builders that read the host per call — the same shape the pages
 * imported from `app/routes`, so their call sites did not change. */
export const href: OrgRoutes = {
  org: (slug) => orgHost().href.org(slug),
  warroom: (slug, incident, sub) => orgHost().href.warroom(slug, incident, sub),
  postmortem: (slug, incident) => orgHost().href.postmortem(slug, incident),
  comms: (slug, incident) => orgHost().href.comms(slug, incident),
  status: (slug, incident) => orgHost().href.status(slug, incident),
  context: (slug, incident) => orgHost().href.context(slug, incident),
  incidents: (slug) => orgHost().href.incidents(slug),
  integrations: (slug, section) => orgHost().href.integrations(slug, section),
  grandbo: (slug) => orgHost().href.grandbo(slug),
  architecture: (slug) => orgHost().href.architecture(slug),
  resources: (slug, key) => orgHost().href.resources(slug, key),
  settings: (slug, section) => orgHost().href.settings(slug, section),
  me: (slug, tab) => orgHost().href.me(slug, tab),
  signIn: (returnTo) => orgHost().href.signIn(returnTo),
};

export function handleLinkClick(event: React.MouseEvent<HTMLAnchorElement>, to: string | undefined): void {
  orgHost().handleLinkClick(event, to);
}

export function navigate(to: string, options?: NavigateOptions): void {
  orgHost().navigate(to, options);
}

/** Convenience over `readQuery`/`writeQuery` for the one key most pages use. */
export function readSection(): string | undefined {
  return orgHost().readQuery('section');
}

export function setSection(section: string | undefined): void {
  orgHost().writeQuery({ section });
}
