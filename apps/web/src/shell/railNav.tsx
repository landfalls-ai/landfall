// The rail's destinations, in one place. specs/20261018-ui-overhaul (T031, review
// section 2). The desktop rail, the phone bar and the phone "More" sheet all list the
// same destinations; they differ in which of them they show, so the list is built once
// and each surface takes its slice.
//
//   Operate  Home, Incidents, On-call          what people move between during an incident
//   Know     Integrations, Incident memory, Architecture
//   Admin    Settings                          owners and admins only
//
// "Your settings" is not a destination in the list: it belongs to the person, so it lives
// in the account menu under the avatar (desktop) and in the More sheet (phone).
import React from 'react';
import { href } from '../app/routes';
import type { RailSection } from './AppRail';
import { ArchitectureIcon, HomeIcon, IncidentsIcon, IntegrationsIcon, OnCallIcon, SecondBrainIcon, SettingsIcon } from './RailIcons';

export type RailDestinationId = Exclude<RailSection, null | 'me'>;

export interface RailDestination {
  id: RailDestinationId;
  label: string;
  href: string;
  icon: React.ReactNode;
}

export interface RailGroup {
  id: 'operate' | 'know' | 'admin';
  label: string;
  items: RailDestination[];
}

/** The destinations the phone bar shows directly. Everything else is behind More. */
export const PHONE_BAR_IDS: readonly RailDestinationId[] = ['home', 'incidents', 'oncall'];

/** The groups for an organization. A group with nothing in it (Admin, for a member) is left out. */
export function railGroups(slug: string, isAdmin: boolean): RailGroup[] {
  const groups: RailGroup[] = [
    {
      id: 'operate',
      label: 'Operate',
      items: [
        { id: 'home', label: 'Home', href: href.org(slug), icon: <HomeIcon /> },
        { id: 'incidents', label: 'Incidents', href: href.incidents(slug), icon: <IncidentsIcon /> },
        // specs/20261017-130858-native-oncall: member-readable (schedules, self overrides).
        { id: 'oncall', label: 'On-call', href: href.oncall(slug), icon: <OnCallIcon /> },
      ],
    },
    {
      id: 'know',
      label: 'Know',
      items: [
        { id: 'integrations', label: 'Integrations', href: href.integrations(slug), icon: <IntegrationsIcon /> },
        // The organization's memory: a dedicated top-level destination, not a Settings sub-tab.
        // Named for what it is (operator, 2026-10-02): "Company second brain" until
        // 2026-10-20, "Incident memory" since. The route and tab id stay `grandbo`.
        { id: 'grandbo', label: 'Incident memory', href: href.grandbo(slug), icon: <SecondBrainIcon /> },
        // specs/20260825-architecture-map (epic #2027): member-readable (FR-010).
        { id: 'architecture', label: 'Architecture', href: href.architecture(slug), icon: <ArchitectureIcon /> },
      ],
    },
    {
      id: 'admin',
      label: 'Admin',
      items: isAdmin ? [{ id: 'settings', label: 'Settings', href: href.settings(slug), icon: <SettingsIcon /> }] : [],
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}

function flat(groups: RailGroup[]): RailDestination[] {
  return groups.flatMap((g) => g.items);
}

/** Home, Incidents, On-call. */
export function phoneBarItems(groups: RailGroup[]): RailDestination[] {
  return flat(groups).filter((d) => PHONE_BAR_IDS.includes(d.id));
}

/** Every destination the phone bar does not show: the More sheet lists these. */
export function moreItems(groups: RailGroup[]): RailDestination[] {
  return flat(groups).filter((d) => !PHONE_BAR_IDS.includes(d.id));
}
