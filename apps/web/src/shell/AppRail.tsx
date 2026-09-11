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
// Icon-first, collapses to nothing on narrow viewports (where it becomes a
// bottom bar — see shell.css). Not resizable — but IS collapsible between a
// 56px icon-only rail and a ~196px icon+label one, toggled by the user and
// persisted (`shell/railWidth.ts`). That is a deliberately narrower power than
// 031's original side menu had: every destination stays reachable and visible
// in BOTH states (only the label's visibility changes), and the default is
// always expanded — a chrome element that can be hidden is fine; one that can
// default to hidden is the regression feature 048 fixed.
import React from 'react';
import { UserIcon } from '@landfall/warroom-ui';
import { href } from '../app/routes';
import { handleLinkClick } from '../app/navigate';
import { useCurrentUser } from '../app/useCurrentUser';
import { useMyRole } from '../app/useMyRole';
import { navigate } from '../app/navigate';
import { useOrgName } from '../features/org/useOrgName';
import { OrgSwitcher } from './OrgSwitcher';
import { isRailExpanded, setRailExpanded } from './railWidth';
import { ArchitectureIcon, HomeIcon, IntegrationsIcon, SettingsIcon } from './RailIcons';
import grandboMark from '../assets/figures-catalogue/grandbo-mark.svg';
import beaconMark from '../assets/sprites/beacon-mark.svg';
import './shell.css';

/** Feature 20260904-091743: the "Your settings" glyph, stroked like its siblings. */
function PersonIcon(): React.ReactElement {
  return (
    <svg className="rail-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="8" cy="5.5" r="2.75" />
      <path d="M2.75 13.5c.6-2.7 2.5-4 5.25-4s4.65 1.3 5.25 4" strokeLinecap="round" />
    </svg>
  );
}

/** Which rail destination is currently open. `App.tsx` derives it from the
 * route (`shell/railSection.ts`). Grandbo epic: `'grandbo'` added — a
 * dedicated, top-level destination (FR-001), not a Settings sub-tab. */
export type RailSection = 'home' | 'incidents' | 'integrations' | 'settings' | 'grandbo' | 'architecture' | 'me' | null;

interface AppRailProps {
  /** The organization this screen belongs to. */
  slug: string;
  /**
   * Display name override, for callers that already resolved it. Usually
   * absent: the rail resolves its own via `useOrgName` (the shared `['me']`
   * cache, so no extra request) — it is mounted once at the app level now
   * (`App.tsx`), so no page is around to thread the name through.
   */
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
  /** The destination's mark. A drawn icon (`RailIcons`) for the destinations
   * that are purely functional (Home, Integrations, Settings); Incidents and
   * Grandbo pass a cropped fragment of their character's sprite instead. */
  icon: React.ReactNode;
  active: boolean;
}

function RailLink({ href: to, label, icon, active }: RailLinkProps): React.ReactElement {
  return (
    <a
      className={`rail-link${active ? ' rail-link--active' : ''}`}
      href={to}
      onClick={(e) => handleLinkClick(e, to)}
      aria-current={active ? 'page' : undefined}
      title={label}
    >
      <span className="rail-mark">{icon}</span>
      <span className="rail-label">{label}</span>
    </a>
  );
}

export function AppRail({ slug, orgName, section = null }: AppRailProps): React.ReactElement {
  const me = useCurrentUser();
  // Feature 20260904-091743: the organization Settings entry is for owners and
  // admins; every member gets "Your settings". Guests and companions (no
  // resolvable user) get neither, and the role read is never fired for them.
  const role = useMyRole(slug);
  const resolvedOrgName = useOrgName(slug);
  const [switcherOpen, setSwitcherOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState(isRailExpanded);
  const name = orgName?.trim() || resolvedOrgName?.trim() || slug;

  const toggleExpanded = (): void => {
    setExpanded((prev) => {
      const next = !prev;
      setRailExpanded(next);
      return next;
    });
  };

  return (
    <nav className={`rail${expanded ? ' rail--expanded' : ' rail--collapsed'}`} aria-label="Landfall">
      <button
        type="button"
        className="rail-toggle"
        onClick={toggleExpanded}
        aria-pressed={expanded}
        title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
      >
        <span aria-hidden="true">{expanded ? '‹' : '›'}</span>
        <span className="ds-sr-only">{expanded ? 'Collapse sidebar' : 'Expand sidebar'}</span>
      </button>

      {/* The org identity, not just its initials. Structurally the same
       * mark + `.rail-label` pair every `RailLink` uses, so it inherits the
       * rail's existing collapsed/expanded behaviour rather than inventing a
       * second mechanism: the monogram stays the compact mark (it is what
       * reads at 56px), and the full name rides beside/below it as a label.
       * Long names truncate — `.rail-org-name` — instead of widening the
       * rail, which is a fixed `--rail-width`. */}
      <button
        type="button"
        className="rail-org"
        onClick={() => setSwitcherOpen(true)}
        aria-haspopup="dialog"
        title={`${name} — switch organization`}
      >
        <span className="rail-org-mark" aria-hidden="true">
          {monogram(name)}
        </span>
        <span className="rail-label rail-org-name" aria-hidden="true">
          {name}
        </span>
        <span className="ds-sr-only">{name} — switch organization</span>
      </button>

      {/* Settings sits LAST: it is the org's configuration drawer, not a
       * day-to-day destination, so it belongs after the things people
       * actually navigate between during an incident. */}
      <div className="rail-nav">
        <RailLink href={href.org(slug)} label="Home" icon={<HomeIcon />} active={section === 'home'} />
        {/* Incidents is Beacon's lamp, not a warning triangle.
         *
         * The triangle was a generic hazard sign — every product's "something
         * is wrong" glyph, saying nothing about who works the incident here.
         * Beacon is the Diagnosis Agent (`libs/diagnosis-agent`), the character
         * that actually investigates one, and a lighthouse lamp is literally
         * what a beacon signals with — so the destination now shows the thing
         * that lights up when there is something to look at.
         *
         * Same derivation as Grandbo's motif below: `beacon-mark.svg` is a
         * 10x14 CROP of `beacon-mascot.svg`'s own pixel grid (top-left origin
         * x=2,y=0 of the 14x18 figure) — lamp, lantern roof, face, and two
         * tower bands — not the whole figure scaled down. The full figure would
         * put its 2-row lamp under a single device pixel here; the crop keeps
         * ~1.4 CSS px per art pixel in the 20px mark box.
         *
         * The crop height was picked by looking, not by arithmetic. Ending at
         * the lantern (10x10) or after one band (10x12) reads as a face with a
         * stray red underline — the band looks detached. Two bands is the point
         * where it resolves into a striped tower and the whole mark reads as a
         * lighthouse; a third (10x16) starts squeezing the lamp and face. */}
        <RailLink
          href={`${href.org(slug)}&tab=incidents`}
          label="Incidents"
          icon={
            <img
              src={beaconMark}
              alt=""
              className="rail-icon rail-icon--figure"
              width={10}
              height={14}
              aria-hidden="true"
            />
          }
          active={section === 'incidents'}
        />
        <RailLink
          href={`${href.org(slug)}&tab=integrations`}
          label="Integrations"
          icon={<IntegrationsIcon />}
          active={section === 'integrations'}
        />
        {/* Grandbo epic (FR-001): a dedicated top-level destination, not a
         * Settings sub-tab — org memory's new branded home.
         *
         * One of the two destinations carrying a portrait rather than a drawn
         * icon (Incidents/Beacon is the other): it is named after a character,
         * and the rail is where that character should be visible.
         * `grandbo-mark.svg` is a head crop of the full figure, not the figure
         * scaled down — the catalogue README records that the full figures
         * "read muddled" at icon sizes, and a 33x28 crop keeps roughly one art
         * pixel per device pixel here instead of dissolving. */}
        <RailLink
          href={`${href.org(slug)}&tab=grandbo`}
          label="Grandbo"
          icon={
            <img
              src={grandboMark}
              alt=""
              className="rail-icon rail-icon--figure"
              width={33}
              height={28}
              aria-hidden="true"
            />
          }
          active={section === 'grandbo'}
        />
        {/* specs/20260825-architecture-map (epic #2027): member-readable
         * (FR-010), so it sits with Home/Incidents/Integrations/Grandbo
         * above — not gated on `role.isAdmin` the way Settings below is. */}
        <RailLink
          href={`${href.org(slug)}&tab=architecture`}
          label="Architecture"
          icon={<ArchitectureIcon />}
          active={section === 'architecture'}
        />
        {role.isAdmin && (
          <RailLink
            href={`${href.org(slug)}&tab=settings`}
            label="Settings"
            icon={<SettingsIcon />}
            active={section === 'settings'}
          />
        )}
        {me.available && (
          <RailLink href={href.me(slug)} label="Your settings" icon={<PersonIcon />} active={section === 'me'} />
        )}
      </div>

      <div className="rail-foot">
        {me.available && me.initials ? (
          <UserIcon initials={me.initials} name={me.name} onClick={() => navigate(href.me(slug))} />
        ) : null}
      </div>

      {switcherOpen && <OrgSwitcher currentSlug={slug} onClose={() => setSwitcherOpen(false)} />}
    </nav>
  );
}
