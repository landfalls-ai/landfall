// host.ts — what the organization-level surface needs from whatever application
// hosts it (specs/20260914-090029-edge-desktop-parity, research R4 P3b, T004).
//
// ⚠️ A SUPERSET OF THE WAR-ROOM HOST, NOT A REPLACEMENT. Everything about
// reaching the API — `apiBase`, `getAccessToken`, `refreshSession`, and (in
// Edge) the `transport` — stays on `libs/warroom-ui`'s `WarRoomHost`; this file
// adds only the two things the organization pages need on top: the routes the
// war room deliberately refuses to know about (`host.ts:88-96` there narrows
// `href` on purpose) and the section state that `apps/web` today keeps in the
// URL (`window.location.search`, `history.replaceState`) and a panel cannot.
//
// Filled in by research R4's prerequisites in order: P3a rewrites the six API
// modules that reach past the shared seam; P3b (this interface) replaces
// `app/routes` and `window.history` in the moving pages; P3c inverts DocShell;
// P3d lifts the Incidents/Settings pages out of `OrgDashboardPage.tsx`; P3e
// moves `useMyRole`/`useOrgName` here on top of a single `getMe`.
import type React from 'react';
import type { WarRoomRoutes } from '@landfall/warroom-ui';

/** Sections of the organization pages that the web keeps in the query string. */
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
  | 'audit';
export type YourSettingsTab = 'profile' | 'assistants' | 'api-keys';

/**
 * The routes the organization surface links to — the war room's six plus the
 * rail's destinations. Still no sign-in, no billing checkout, no marketing:
 * those remain the web shell's own.
 */
export interface OrgRoutes extends WarRoomRoutes {
  incidents(slug: string): string;
  integrations(slug: string, section?: IntegrationsSection): string;
  grandbo(slug: string): string;
  architecture(slug: string): string;
  settings(slug: string, section?: OrgSettingsSection): string;
  me(slug: string, tab?: YourSettingsTab): string;
}

/** Everything the organization pages need from the host beyond `WarRoomHost`. */
export interface OrgHost {
  href: OrgRoutes;
  /**
   * Change the visible section of the current page without a navigation. The
   * web writes it into the URL; Edge keeps it in its destination state. Pages
   * call this instead of `history.replaceState` (P3b).
   */
  setSection(section: string | undefined): void;
  /** Intercept an internal link click, as `WarRoomHost.handleLinkClick` does. */
  handleLinkClick?(event: React.MouseEvent<HTMLAnchorElement>, href: string | undefined): void;
  /**
   * Optional hooks the web fills with analytics and the guided-demo wizard and
   * Edge leaves empty (P3c): `onView` fires once per page view; `extraCanvas`
   * is mounted into the incident canvas's `extra` slot.
   */
  onView?(page: string): void;
  extraCanvas?: React.ReactNode;
}

let host: OrgHost | undefined;

/** Install the host. Called once, at startup, before anything renders. */
export function configureOrgUi(next: OrgHost): void {
  host = next;
}

/** Read the host, or throw — the same fail-loud choice `warRoomHost()` makes. */
export function orgHost(): OrgHost {
  if (!host) {
    throw new Error(
      '@landfall/org-ui was used before configureOrgUi() was called. ' +
        'The hosting application must supply href and setSection at startup — ' +
        'there is deliberately no default.',
    );
  }
  return host;
}

/** Testing/teardown hook. Not exported from the package barrel. */
export function __resetOrgHostForTests(): void {
  host = undefined;
}

export function isOrgUiConfigured(): boolean {
  return host !== undefined;
}
