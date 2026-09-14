// NavRail.tsx — the shell's persistent side menu (specs/20260911-153730-
// org-signin-dashboard, revised 2026-09-13, operator directive: "settings,
// area, side menu, just like the web application").
//
// ⚠️ THE SAME SHAPE AS `apps/web/src/shell/AppRail.tsx`, SCALED TO A PANEL.
// That file's own header states its rule — "account chrome is persistent,
// org navigation is persistent, incident controls live on the incident" —
// and this rail follows it at Edge's narrower width: an org-identity button
// at the top (opens the same org switcher the web app's rail opens from its
// monogram), destination buttons in the middle, nothing about the current
// incident (that lives in the war-room content area itself, never in nav).
//
// ⚠️ NEVER RENDERED BEFORE AN ORG IS ACTIVE. `App.tsx` only mounts this
// inside the signed-in-with-an-org Shell — a signed-out investigator using
// only the join-by-link path (FR-008) never sees navigation chrome that
// implies an account exists.
import type { JSX } from 'react';

import { StatusDot } from '@landfall/warroom-ui';
import type { OrgSessionSummary } from './daemon';

export type NavPage = 'home' | 'attach' | 'settings';

export interface NavRailProps {
  page: NavPage;
  onNavigate(page: NavPage): void;
  session: OrgSessionSummary;
  onOpenOrgSwitcher(): void;
  /** True while an incident is open — the rail stays reachable (Settings is
   * still one click away mid-incident) but the war room itself is what's on
   * screen regardless of `page`, so no item claims to be "active". */
  inWarRoom?: boolean;
  /** Present only for the signed-out, joined-by-link case (FR-008): the rail
   * still shows, so "Attach" and "Settings" stay one click away without a
   * separate layout, but the top button offers signing in rather than
   * pretending an org identity exists. Omit once signed in. */
  onSignIn?(): Promise<void>;
}

const NAV_ITEMS: Array<{ id: NavPage; label: string; glyph: string }> = [
  { id: 'home', label: 'Home', glyph: '⌂' },
  { id: 'attach', label: 'Attach', glyph: '⚡' },
  { id: 'settings', label: 'Settings', glyph: '⚙' },
];

export function NavRail({
  page,
  onNavigate,
  session,
  onOpenOrgSwitcher,
  inWarRoom,
  onSignIn,
}: NavRailProps): JSX.Element {
  return (
    <nav className="edge-nav-rail" aria-label="Landfall Edge">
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
          <span className="edge-nav-rail__org-name">{session.orgName ?? 'Choose org'}</span>
        </button>
      ) : onSignIn ? (
        <button type="button" className="edge-nav-rail__org" onClick={() => void onSignIn()}>
          <span className="edge-nav-rail__org-monogram" aria-hidden="true">
            +
          </span>
          <span className="edge-nav-rail__org-name">Sign in</span>
        </button>
      ) : null}

      <div className="edge-nav-rail__items">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="edge-nav-rail__item"
            data-active={!inWarRoom && page === item.id}
            onClick={() => onNavigate(item.id)}
          >
            <span className="edge-nav-rail__glyph" aria-hidden="true">
              {item.glyph}
            </span>
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {session.signedIn ? (
        <div className="edge-nav-rail__footer">
          <StatusDot tone={session.expiresSoon ? 'warning' : 'success'} />
          <span className="edge-nav-rail__email">{session.email ?? 'Signed in'}</span>
        </div>
      ) : null}
    </nav>
  );
}

function orgMonogram(name: string | undefined): string {
  if (!name) return '?';
  const words = name.split(' ').filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}
