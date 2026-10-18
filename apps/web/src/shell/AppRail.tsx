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
// ── THREE SHAPES (specs/20261018-ui-overhaul, T031, research R2) ──────────
//
// The rail follows the viewport instead of taking 196 px of every screen:
//
//   from 720 px   a column of destinations, in three groups (Operate, Know,
//                 Admin), either icon-only (56 px, each name in a Tooltip) or icon
//                 and label (196 px). Which one is `resolveRailExpanded`: an
//                 explicit choice wins; automatic means expanded from 1280 px and,
//                 inside a war room, from 1600 px (`inRoom`), because the room's
//                 canvas needs the width. The toggle sets an explicit choice; the
//                 account menu's "Sidebar: automatic" gives the decision back.
//   under 720 px  a bottom bar of exactly four items: Home, Incidents, On-call
//                 and More. More opens a sheet with the other destinations and
//                 the account items. Eight destinations plus the account measured
//                 440 px in a 390 px screen, with overlapping labels.
//
// Account items (Your settings, theme, switch organization, sign out) are in the
// avatar's menu at the foot of the column, not rows of the list: they belong to the
// person, not to the organization.
import React from 'react';
import { BREAKPOINTS, Menu, Tooltip } from '@landfall/warroom-ui';
import { href } from '../app/routes';
import { handleLinkClick, navigate } from '../app/navigate';
import { useCurrentUser } from '../app/useCurrentUser';
import { useMyRole } from '../app/useMyRole';
import { useOrgName } from '../features/org/useOrgName';
import { effectiveTheme, toggleTheme } from '../theme/theme';
import { OrgSwitcher, signOut } from './OrgSwitcher';
import { MoreSheet } from './MoreSheet';
import { accountMenuItems } from './accountMenu';
import { moreItems, phoneBarItems, railGroups, type RailDestination } from './railNav';
import { applyRailWidth, getRailMode, resolveRailExpanded, setRailMode, viewportBand, type RailMode } from './railWidth';
import { MoreIcon } from './RailIcons';
import './shell.css';

/** Which rail destination is currently open. `App.tsx` derives it from the
 * route (`shell/railSection.ts`). Grandbo epic: `'grandbo'` added — a
 * dedicated, top-level destination (FR-001), not a Settings sub-tab. */
export type RailSection = 'home' | 'incidents' | 'oncall' | 'integrations' | 'settings' | 'grandbo' | 'architecture' | 'me' | null;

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
  /**
   * The screen is one of an incident's views. An automatic rail stays collapsed to
   * icons there until 1600 px, so the canvas keeps its width. Not persisted: leaving
   * the room gives the rail back.
   */
  inRoom?: boolean;
}

/** First two initials of an org name, for the monogram. Never an id. */
function monogram(name: string): string {
  const words = name.trim().split(/[\s-_]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

// ---- the viewport, as the width class the rail cares about ----

/** The width band right now. Safe without a window (a string render): 1440 px. */
function currentBand(): number {
  return viewportBand(typeof window === 'undefined' ? 1440 : window.innerWidth);
}

/**
 * Re-render on the 720, 1280 and 1600 px boundaries only. `matchMedia` reports the
 * crossings; `resize` is the fallback for a browser that lacks it. Every listener added
 * here is removed by the function this returns.
 */
function subscribeViewport(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const lists: MediaQueryList[] =
    typeof window.matchMedia === 'function'
      ? [BREAKPOINTS.phone, BREAKPOINTS.compact, BREAKPOINTS.regular].map((px) => window.matchMedia(`(min-width: ${px}px)`))
      : [];
  for (const list of lists) {
    if (typeof list.addEventListener === 'function') list.addEventListener('change', onChange);
    else list.addListener(onChange);
  }
  window.addEventListener('resize', onChange);
  return () => {
    for (const list of lists) {
      if (typeof list.removeEventListener === 'function') list.removeEventListener('change', onChange);
      else list.removeListener(onChange);
    }
    window.removeEventListener('resize', onChange);
  };
}

function useViewportBand(): number {
  return React.useSyncExternalStore(subscribeViewport, currentBand, currentBand);
}

// A layout effect, so `--rail-width` changes in the same frame as the rail's own classes. It does
// nothing on the server, so a string render falls back to a plain effect (which also does not run).
const useIsomorphicLayoutEffect = typeof document === 'undefined' ? React.useEffect : React.useLayoutEffect;

interface RailLinkProps {
  href: string;
  /** The destination's name: beside the icon when `showLabel`, otherwise the Tooltip and the accessible name. */
  label: string;
  /** The destination's mark: a drawn icon from `RailIcons`, for every destination. */
  icon: React.ReactNode;
  active: boolean;
  /** Icon and label together (the expanded rail and the phone bar); otherwise the icon alone, named by a Tooltip. */
  showLabel: boolean;
}

function RailLink({ href: to, label, icon, active, showLabel }: RailLinkProps): React.ReactElement {
  const link = (
    <a
      className={`rail-link${active ? ' rail-link--active' : ''}`}
      href={to}
      onClick={(e) => handleLinkClick(e, to)}
      aria-current={active ? 'page' : undefined}
      aria-label={label}
    >
      <span className="rail-mark">{icon}</span>
      {showLabel && <span className="rail-label">{label}</span>}
    </a>
  );
  return showLabel ? link : <Tooltip content={label} side="right">{link}</Tooltip>;
}

export function AppRail({ slug, orgName, section = null, inRoom = false }: AppRailProps): React.ReactElement {
  const me = useCurrentUser();
  // Feature 20260904-091743: the organization Settings entry is for owners and
  // admins; every member gets "Your settings". Guests and companions (no
  // resolvable user) get neither, and the role read is never fired for them.
  const role = useMyRole(slug);
  const resolvedOrgName = useOrgName(slug);
  const [switcherOpen, setSwitcherOpen] = React.useState(false);
  const [moreOpen, setMoreOpen] = React.useState(false);
  // While the account menu is open the rail rises above the contact banner, which shares its layer and sits later in the page.
  const [accountOpen, setAccountOpen] = React.useState(false);
  const [mode, setMode] = React.useState<RailMode>(getRailMode);
  // Only to re-render after the theme flips, so the menu's "Dark theme / Light theme" names the next switch.
  const [, themeFlipped] = React.useReducer((n: number) => n + 1, 0);
  const band = useViewportBand();
  const phone = band < BREAKPOINTS.phone;
  const expanded = resolveRailExpanded(mode, band, inRoom);
  const name = orgName?.trim() || resolvedOrgName?.trim() || slug;

  useIsomorphicLayoutEffect(() => {
    applyRailWidth({ mode, width: band, inRoom });
  }, [mode, band, inRoom]);

  const chooseMode = (next: RailMode): void => {
    setRailMode(next);
    setMode(next);
  };

  const groups = railGroups(slug, role.isAdmin);
  const hasAccount = me.available && Boolean(me.initials);
  const themeLabel = effectiveTheme() === 'dark' ? 'Light theme' : 'Dark theme';
  const accountActions = {
    openSettings: () => navigate(href.me(slug)),
    themeLabel,
    toggleTheme: () => {
      toggleTheme();
      themeFlipped();
    },
    switchOrganization: () => setSwitcherOpen(true),
    signOut: () => void signOut(),
    noSettings: !me.available,
  } as const;

  const switcher = switcherOpen ? <OrgSwitcher currentSlug={slug} onClose={() => setSwitcherOpen(false)} /> : null;

  if (phone) {
    const bar = phoneBarItems(groups);
    const more = moreItems(groups);
    const moreActive = section === 'me' || more.some((d) => d.id === section);
    return (
      <>
        <nav className="rail rail--phone" aria-label="Landfall">
          {bar.map((d: RailDestination) => (
            <RailLink key={d.id} href={d.href} label={d.label} icon={d.icon} active={section === d.id} showLabel />
          ))}
          <button
            type="button"
            className={`rail-link rail-more${moreActive ? ' rail-link--active' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen(true)}
          >
            <span className="rail-mark">
              <MoreIcon />
            </span>
            <span className="rail-label">More</span>
          </button>
        </nav>
        <MoreSheet
          open={moreOpen}
          onOpenChange={setMoreOpen}
          destinations={more}
          active={section}
          account={accountMenuItems({
            ...accountActions,
            // The sheet closes before this runs; the switcher is a dialog of its own, so let the sheet's
            // focus hand-back finish first or the two fight over focus.
            switchOrganization: () => {
              window.setTimeout(() => setSwitcherOpen(true), 80);
            },
          })}
        />
        {switcher}
      </>
    );
  }

  const orgButton = (
    <button
      type="button"
      className="rail-org"
      onClick={() => setSwitcherOpen(true)}
      aria-haspopup="dialog"
      title={expanded ? `${name}, switch organization` : undefined}
    >
      <span className="rail-org-mark" aria-hidden="true">
        {monogram(name)}
      </span>
      {expanded && (
        <span className="rail-label rail-org-name" aria-hidden="true">
          {name}
        </span>
      )}
      <span className="ds-sr-only">{name}, switch organization</span>
    </button>
  );

  const toggleLabel = expanded ? 'Collapse sidebar' : 'Expand sidebar';

  return (
    <>
      <nav className={`rail${expanded ? ' rail--expanded' : ' rail--collapsed'}${accountOpen ? ' rail--raised' : ''}`} aria-label="Landfall">
        <Tooltip content={toggleLabel} side="right">
          <button
            type="button"
            className="rail-toggle"
            onClick={() => chooseMode(expanded ? 'collapsed' : 'expanded')}
            aria-pressed={expanded}
          >
            <span aria-hidden="true">{expanded ? '‹' : '›'}</span>
            <span className="ds-sr-only">{toggleLabel}</span>
          </button>
        </Tooltip>

        {/* The org identity, not just its initials. Expanded, the full name rides beside the
         * monogram (truncated, never widening the fixed-width rail); collapsed, the monogram is the
         * whole mark and a Tooltip carries the name. */}
        {expanded ? (
          orgButton
        ) : (
          <Tooltip content={`${name}, switch organization`} side="right">
            {orgButton}
          </Tooltip>
        )}

        <div className="rail-nav">
          {groups.map((g) => (
            <div key={g.id} className="rail-group" role="group" aria-label={g.label}>
              {expanded && (
                <span className="rail-group-label" aria-hidden="true">
                  {g.label}
                </span>
              )}
              {g.items.map((d) => (
                <RailLink key={d.id} href={d.href} label={d.label} icon={d.icon} active={section === d.id} showLabel={expanded} />
              ))}
            </div>
          ))}
        </div>

        <div className="rail-foot">
          {hasAccount ? (
            <div className="rail-account">
              <Menu
                label="Account"
                triggerLabel={`Account menu, ${me.name}`}
                triggerClassName={`rail-avatar${section === 'me' ? ' rail-avatar--active' : ''}`}
                triggerAttrs={section === 'me' ? { 'aria-current': 'page' } : undefined}
                onOpenChange={setAccountOpen}
                items={accountMenuItems({
                  ...accountActions,
                  sidebarAutomatic: mode === 'auto' ? undefined : () => chooseMode('auto'),
                })}
              >
                <span className="rail-avatar-mark" aria-hidden="true">
                  {me.initials}
                </span>
                {expanded && (
                  <span className="rail-label rail-avatar-name" aria-hidden="true">
                    {me.name}
                  </span>
                )}
              </Menu>
            </div>
          ) : null}
        </div>
      </nav>
      {switcher}
    </>
  );
}
