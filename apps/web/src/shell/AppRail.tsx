// The persistent application rail — the ONE piece of chrome that is present on
// every authenticated screen, war room included.
//
// ── WHY THIS EXISTS ───────────────────────────────────────────────────────
//
// Before this, the product ran two unrelated navigation systems: the org
// dashboard had a top bar + tabs, and the war room had a left drawer. They
// shared no element, so entering an incident DELETED the account chrome —
// switch-organization, sign-out, theme and profile all disappeared, and there
// was no link back to the incident list. The only exit from a war room was the
// browser's back button.
//
// The rail fixes that structurally rather than by adding a back link to one
// page: account chrome and org navigation are now mounted once, outside the
// page, so no page CAN remove them.
//
// ── THE PLACEMENT RULE IT ENFORCES ────────────────────────────────────────
//
//   Account chrome is persistent. Org navigation is persistent.
//   Incident controls live on the incident.
//
// So: anything org-scoped (Home, Incidents, Integrations, Settings) belongs
// HERE — and ONLY here: the rail is the one org navigation, the dashboard's
// former duplicate tab row is gone. Anything
// incident-scoped (severity, elapsed, Share, Start investigation) belongs in
// the war room's own header and must never be added to this component.
//
// 56px, icon-first, collapses to nothing on narrow viewports (where it becomes
// a bottom bar — see shell.css). Deliberately not resizable and not
// collapsible: a chrome element that can be hidden is a chrome element that
// stops being a reliable exit.
import React from 'react';
import { UserIcon } from '../ds';
import { href } from '../app/routes';
import { useCurrentUser } from '../app/useCurrentUser';
import { ProfileSettings } from '../features/settings/ProfileSettings';
import { OrgSwitcher } from './OrgSwitcher';
import './shell.css';

/** Which rail destination is currently open. Pages pass their own. */
export type RailSection = 'home' | 'incidents' | 'integrations' | 'settings' | null;

interface AppRailProps {
  /** The organization this screen belongs to. */
  slug: string;
  /** Display name, when the page already has it — falls back to the slug. */
  orgName?: string | null;
  /** Highlighted destination. `null` for screens that are none of them. */
  section?: RailSection;
}

/** First two initials of an org name, for the monogram. Never an id. */
function monogram(name: string): string {
  const words = name.trim().split(/[\s-_]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

interface RailLinkProps {
  href: string;
  label: string;
  glyph: string;
  active: boolean;
}

function RailLink({ href: to, label, glyph, active }: RailLinkProps): React.ReactElement {
  return (
    <a
      className={`rail-link${active ? ' rail-link--active' : ''}`}
      href={to}
      aria-current={active ? 'page' : undefined}
      title={label}
    >
      <span className="rail-glyph" aria-hidden="true">
        {glyph}
      </span>
      <span className="rail-label">{label}</span>
    </a>
  );
}

export function AppRail({ slug, orgName, section = null }: AppRailProps): React.ReactElement {
  const me = useCurrentUser();
  const [profileOpen, setProfileOpen] = React.useState(false);
  const [switcherOpen, setSwitcherOpen] = React.useState(false);
  const name = orgName?.trim() || slug;

  return (
    <nav className="rail" aria-label="Landfall">
      <button
        type="button"
        className="rail-org"
        onClick={() => setSwitcherOpen(true)}
        aria-haspopup="dialog"
        title={`${name} — switch organization`}
      >
        <span aria-hidden="true">{monogram(name)}</span>
        <span className="ds-sr-only">{name} — switch organization</span>
      </button>

      <div className="rail-nav">
        <RailLink href={href.org(slug)} label="Home" glyph="◈" active={section === 'home'} />
        <RailLink
          href={`${href.org(slug)}&tab=incidents`}
          label="Incidents"
          glyph="◉"
          active={section === 'incidents'}
        />
        <RailLink
          href={`${href.org(slug)}&tab=integrations`}
          label="Integrations"
          glyph="⇄"
          active={section === 'integrations'}
        />
        <RailLink
          href={`${href.org(slug)}&tab=settings`}
          label="Settings"
          glyph="⚙"
          active={section === 'settings'}
        />
      </div>

      <div className="rail-foot">
        {me.available && me.initials ? (
          <UserIcon initials={me.initials} name={me.name} onClick={() => setProfileOpen(true)} />
        ) : null}
      </div>

      {profileOpen && <ProfileSettings onClose={() => setProfileOpen(false)} />}
      {switcherOpen && <OrgSwitcher currentSlug={slug} onClose={() => setSwitcherOpen(false)} />}
    </nav>
  );
}
