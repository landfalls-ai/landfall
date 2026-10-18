// settingsSections: the organization Settings area's sections, their groups and
// the old addresses that still land somewhere (specs/20261018-ui-overhaul, FR-004,
// research R9, contracts/routes-and-aliases.md, task T060).
//
// Nine flat tabs overflowed at 1024px (the last, "Audit log", was cut off with no
// cue), so the sections are grouped in a left navigation (`SettingsLayout`):
//
//   People and access   Members, Sign-in and SSO
//   Incidents           Workflows, Maintenance windows, Governance
//   Agents              Agent instructions
//   Records             Audit log
//
// "General" held one switch (guest join) and is gone: that switch is a row of
// Sign-in and SSO now. "Beacon" and "Investigation" were two views of one
// instructions document and are one section, `agent`. Every address that used to
// work keeps working: `general` opens Sign-in and SSO, `beacon` and `instructions`
// open Agent instructions, and no section (or an unknown one, such as the retired
// `billing`) opens Members.
import type { SettingsNavGroup } from '../features/shared/SettingsLayout';
import type { OrgSettingsSection } from '../host';

export type SettingsSection = 'members' | 'security' | 'workflows' | 'maintenance-windows' | 'governance' | 'agent' | 'audit';

/** The section a bare Settings address opens. */
export const DEFAULT_SETTINGS_SECTION: SettingsSection = 'members';

/** Old section names and where they land. */
export const SETTINGS_ALIASES: Readonly<Record<string, SettingsSection>> = {
  general: 'security',
  beacon: 'agent',
  instructions: 'agent',
};

const SECTION_IDS: readonly SettingsSection[] = ['members', 'security', 'workflows', 'maintenance-windows', 'governance', 'agent', 'audit'];

/** The section an address names: a current id, an alias, or Members for anything else. */
export function resolveSettingsSection(requested: string | null | undefined): SettingsSection {
  if (requested && (SECTION_IDS as readonly string[]).includes(requested)) return requested as SettingsSection;
  if (requested && Object.prototype.hasOwnProperty.call(SETTINGS_ALIASES, requested)) return SETTINGS_ALIASES[requested];
  return DEFAULT_SETTINGS_SECTION;
}

interface SectionDef {
  id: SettingsSection;
  label: string;
}

const GROUPS: ReadonlyArray<{ label: string; items: readonly SectionDef[] }> = [
  {
    label: 'People and access',
    items: [
      { id: 'members', label: 'Members' },
      { id: 'security', label: 'Sign-in and SSO' },
    ],
  },
  {
    label: 'Incidents',
    items: [
      { id: 'workflows', label: 'Workflows' },
      { id: 'maintenance-windows', label: 'Maintenance windows' },
      { id: 'governance', label: 'Governance' },
    ],
  },
  { label: 'Agents', items: [{ id: 'agent', label: 'Agent instructions' }] },
  { label: 'Records', items: [{ id: 'audit', label: 'Audit log' }] },
];

/** The navigation groups, each item with the address that opens it. */
export function settingsGroups(hrefFor: (section: OrgSettingsSection) => string): SettingsNavGroup[] {
  return GROUPS.map((g) => ({
    label: g.label,
    items: g.items.map((i) => ({ id: i.id, label: i.label, href: hrefFor(i.id) })),
  }));
}

/** The label of a section, for the page's own use. */
export function settingsSectionLabel(section: SettingsSection): string {
  for (const g of GROUPS) {
    const found = g.items.find((i) => i.id === section);
    if (found) return found.label;
  }
  return 'Settings';
}
