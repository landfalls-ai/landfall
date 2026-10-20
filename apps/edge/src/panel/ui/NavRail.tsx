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
// marks or 196 px of marks with labels. The toggle is a choice, persisted per
// machine the way the web persists `landfall.railExpanded`; until the person
// makes one the window decides (`rail-width.ts`: labels from 1280 px, and inside
// a war room from 1600 px), as it does on the web, so the page keeps the width
// the shared Settings layout needs.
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
import { useLayoutEffect, useState, useSyncExternalStore, type JSX } from 'react';

import { StatusDot } from '@landfall/warroom-ui';
import type { OrgSessionSummary } from './daemon';
import type { Destination } from './navigation';
import { contentLeft, resolveRailExpanded, type RailChoice } from './rail-width';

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
  { page: 'grandbo', label: 'Incident memory', glyph: '✧' },
  { page: 'architecture', label: 'Architecture', glyph: '⌬' },
  { page: 'settings', label: 'Settings', glyph: '⚙', adminOnly: true },
  { page: 'me', label: 'Your settings', glyph: '☺' },
  { page: 'attach', label: 'Attach', glyph: '⚡' },
];

export const RAIL_STORAGE_KEY = 'landfall-edge:rail-expanded';

/** The person's saved choice, or `null` when they have not made one (the window decides). */
export function readRailChoice(): RailChoice {
  try {
    const raw = localStorage.getItem(RAIL_STORAGE_KEY);
    return raw === null ? null : raw === '1';
  } catch {
    return null;
  }
}

/** The saved choice, expanded when there is none. */
export function readRailExpanded(): boolean {
  return readRailChoice() ?? true;
}

/** The window's width, re-read on resize. 1440 without a window (a string render). */
function subscribeWidth(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}
const readWidth = (): number => window.innerWidth;
const serverWidth = (): number => 1440;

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
  /** The page is an incident's room: an automatic rail stays icons there until 1600 px. */
  inRoom?: boolean;
  /** Test seam: the initial choice (as if the toggle had been used); defaults to what is persisted. */
  initialExpanded?: boolean;
}

export function NavRail({ destination, onNavigate, onOpenExternal, session, onOpenOrgSwitcher, onSignIn, inRoom = false, initialExpanded }: NavRailProps): JSX.Element {
  const [choice, setChoice] = useState<RailChoice>(() => initialExpanded ?? readRailChoice());
  const width = useSyncExternalStore(subscribeWidth, readWidth, serverWidth);
  const expanded = resolveRailExpanded(choice, width, inRoom);
  // The war room is a fixed layer that offsets itself by `--rail-width`; only the web's rail set it,
  // so in Edge the room sat at 56 px whatever the rail's width and covered the rail's edge.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--rail-width', `${contentLeft(expanded)}px`);
  }, [expanded]);
  useLayoutEffect(
    () => () => {
      document.documentElement.style.removeProperty('--rail-width');
    },
    [],
  );
  const toggle = (): void => {
    // The toggle flips what is showing now, whoever decided it, and from then on it is the person's.
    writeRailExpanded(!expanded);
    setChoice(!expanded);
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
            title={item.external ? `${item.label} (opens on the web)` : item.label}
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
