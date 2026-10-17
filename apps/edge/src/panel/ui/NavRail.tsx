// NavRail.tsx — the shell's persistent side menu (specs/20260911-153730-
// org-signin-dashboard, revised 2026-09-13; extended to the web's seven
// destinations by specs/20260914-090029-edge-desktop-parity, T055).
//
// ⚠️ THE SAME SHAPE AS `apps/web/src/shell/AppRail.tsx`, SCALED TO A PANEL.
// That file's own header states its rule — "account chrome is persistent,
// org navigation is persistent, incident controls live on the incident" —
// and this rail follows it: an org-identity button at the top (opens the
// same org switcher the web app's rail opens from its monogram), the seven
// destinations in the web's order, Attach (the one destination the web does
// not have), nothing about the current incident (that lives in the war-room
// content area itself, never in nav), the user in the footer.
//
// Two states, like the web's `rail--expanded`/`rail--collapsed`: 56 px of
// marks or 196 px of marks with labels, persisted per machine the way the
// web persists `landfall.railExpanded`.
//
// Every destination is inside Edge since US5 (`@landfall/org-ui`); the
// `external` flag stays for a future item that is not, and opens the same
// page on the web through the host's window-open handler with a tooltip
// saying so rather than prose.
//
// Settings (the org's configuration drawer) is for owners and admins;
// everyone gets "Your settings" — the web rail's own gating. A guest joined
// by link (signed out) gets Attach and a Sign in button only: navigation
// chrome that implies an account exists must not show without one.
import { useState, type JSX } from 'react';

import { StatusDot } from '@landfall/warroom-ui';
import type { OrgSessionSummary } from './daemon';
import type { Destination } from './navigation';

export type NavPage = Destination['page'];

export interface RailItem {
  page: Exclude<NavPage, 'incident'>;
  label: string;
  glyph: string;
  adminOnly?: true;
  /** Not yet a page inside Edge: opens the web at this route. */
  external?: true;
}

export const ADMIN_ROLES: ReadonlySet<string> = new Set(['owner', 'admin']);

/** The web's rail order, then Attach. */
export const RAIL_ITEMS: readonly RailItem[] = [
  { page: 'home', label: 'Home', glyph: '⌂' },
  { page: 'incidents', label: 'Incidents', glyph: '◉' },
  { page: 'oncall', label: 'On-call', glyph: '◷' },
  { page: 'integrations', label: 'Integrations', glyph: '⇄' },
  { page: 'grandbo', label: 'Second brain', glyph: '✧' },
  { page: 'architecture', label: 'Architecture', glyph: '⌬' },
  { page: 'settings', label: 'Settings', glyph: '⚙', adminOnly: true },
  { page: 'me', label: 'Your settings', glyph: '☺' },
  { page: 'attach', label: 'Attach', glyph: '⚡' },
];

export const RAIL_STORAGE_KEY = 'landfall-edge:rail-expanded';

export function readRailExpanded(): boolean {
  try {
    const raw = localStorage.getItem(RAIL_STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

function writeRailExpanded(expanded: boolean): void {
  try {
    localStorage.setItem(RAIL_STORAGE_KEY, expanded ? '1' : '0');
  } catch {
    // Forgetting the width is a minor annoyance, never an error.
  }
}

export function isAdmin(session: OrgSessionSummary): boolean {
  return Boolean(session.signedIn && session.role && ADMIN_ROLES.has(session.role));
}

/** Which items this session sees, in order — the gating, as data, so a spec
 * can assert it without rendering. */
export function visibleRailItems(session: OrgSessionSummary): RailItem[] {
  if (!session.signedIn) return RAIL_ITEMS.filter((i) => i.page === 'attach');
  return RAIL_ITEMS.filter((i) => !i.adminOnly || isAdmin(session));
}

export interface NavRailProps {
  destination: Destination;
  onNavigate(page: Exclude<NavPage, 'incident'>): void;
  /** An `external` item: open the web at that destination. */
  onOpenExternal(page: Exclude<NavPage, 'incident'>): void;
  session: OrgSessionSummary;
  onOpenOrgSwitcher(): void;
  /** Present only for the signed-out, joined-by-link case (FR-008): the rail
   * still shows, so "Attach" stays one click away without a separate layout,
   * but the top button offers signing in rather than pretending an org
   * identity exists. Omit once signed in. */
  onSignIn?(): Promise<void>;
  /** Test seam: the initial collapsed state; defaults to what is persisted. */
  initialExpanded?: boolean;
}

export function NavRail({ destination, onNavigate, onOpenExternal, session, onOpenOrgSwitcher, onSignIn, initialExpanded }: NavRailProps): JSX.Element {
  const [expanded, setExpanded] = useState<boolean>(initialExpanded ?? readRailExpanded);
  const toggle = (): void => {
    setExpanded((prev) => {
      writeRailExpanded(!prev);
      return !prev;
    });
  };
  const items = visibleRailItems(session);
  // The active item is DERIVED from the destination, never stored twice
  // (data-model §4). An open incident belongs to no rail item.
  const active = destination.page === 'incident' ? undefined : destination.page;

  return (
    <nav className="edge-nav-rail" data-expanded={expanded} aria-label="Landfall Edge">
      <button
        type="button"
        className="edge-nav-rail__toggle"
        onClick={toggle}
        aria-pressed={expanded}
        title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
      >
        <span aria-hidden="true">{expanded ? '‹' : '›'}</span>
      </button>

      {session.signedIn ? (
        <button
          type="button"
          className="edge-nav-rail__org"
          onClick={onOpenOrgSwitcher}
          title={session.orgName ?? 'Choose your organization'}
        >
          <span className="edge-nav-rail__org-monogram" aria-hidden="true">
            {orgMonogram(session.orgName)}
          </span>
          <span className="edge-nav-rail__label edge-nav-rail__org-name">{session.orgName ?? 'Choose org'}</span>
        </button>
      ) : onSignIn ? (
        <button type="button" className="edge-nav-rail__org" onClick={() => void onSignIn()} title="Sign in">
          <span className="edge-nav-rail__org-monogram" aria-hidden="true">
            +
          </span>
          <span className="edge-nav-rail__label edge-nav-rail__org-name">Sign in</span>
        </button>
      ) : null}

      <div className="edge-nav-rail__items">
        {items.map((item) => (
          <button
            key={item.page}
            type="button"
            className="edge-nav-rail__item"
            data-page={item.page}
            data-active={active === item.page}
            data-external={item.external ? 'true' : undefined}
            aria-current={active === item.page ? 'page' : undefined}
            title={item.external ? `${item.label} — opens on the web` : item.label}
            onClick={() => (item.external ? onOpenExternal(item.page) : onNavigate(item.page))}
          >
            <span className="edge-nav-rail__glyph" aria-hidden="true">
              {item.glyph}
            </span>
            <span className="edge-nav-rail__label">{item.label}</span>
            {item.external ? (
              <span className="edge-nav-rail__external" aria-hidden="true">
                ↗
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {session.signedIn ? (
        <div className="edge-nav-rail__footer" title={session.email ?? 'Signed in'}>
          <StatusDot tone={session.expiresSoon ? 'warning' : 'success'} />
          <span className="edge-nav-rail__label edge-nav-rail__email">{session.email ?? 'Signed in'}</span>
          {/* Landfall Edge's own settings (this machine, the account) — the
              same page as the menu's Settings… ⌘,. */}
          <button
            type="button"
            className="edge-nav-rail__app-settings"
            data-page="app-settings"
            data-active={active === 'app-settings'}
            title="Landfall Edge settings"
            aria-label="Landfall Edge settings"
            onClick={() => onNavigate('app-settings')}
          >
            ⚙
          </button>
        </div>
      ) : null}
    </nav>
  );
}

export function orgMonogram(name: string | undefined): string {
  if (!name) return '?';
  const words = name.split(' ').filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}
