// The account items, as data. specs/20261018-ui-overhaul (T031). The avatar at the
// foot of the desktop rail opens them as a Menu; the phone "More" sheet lists the same
// ones as buttons. One builder, so the two surfaces cannot drift apart.
//
//   Your settings          the person's own page (profile, assistants, API keys)
//   Dark theme / Light theme   the theme the click switches TO, not the one in effect
//   Sidebar: automatic     only while the person has pinned the rail open or closed
//   Switch organization    opens the switcher dialog
//   Sign out
import type { MenuItemSpec } from '@landfall/warroom-ui';

export interface AccountActions {
  openSettings: () => void;
  /** The theme the toggle switches to. */
  themeLabel: 'Dark theme' | 'Light theme';
  toggleTheme: () => void;
  /** Give the rail back to the viewport. Present only while the sidebar is pinned (the phone sheet never passes it). */
  sidebarAutomatic?: () => void;
  switchOrganization: () => void;
  signOut: () => void;
  /** No resolvable user (a guest or companion): the person has no settings page to open. */
  noSettings?: boolean;
}

export function accountMenuItems(a: AccountActions): MenuItemSpec[] {
  const items: MenuItemSpec[] = [];
  if (!a.noSettings) items.push({ id: 'settings', label: 'Your settings', onSelect: a.openSettings });
  items.push({ id: 'theme', label: a.themeLabel, onSelect: a.toggleTheme });
  if (a.sidebarAutomatic) items.push({ id: 'sidebar-auto', label: 'Sidebar: automatic', onSelect: a.sidebarAutomatic });
  items.push({ id: 'switch-org', label: 'Switch organization', onSelect: a.switchOrganization });
  items.push({ id: 'sign-out', label: 'Sign out', onSelect: a.signOut, separatorBefore: true });
  return items;
}
