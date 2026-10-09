// app-menu.ts — the application menu, as data
// (specs/20260914-090029-edge-desktop-parity, T053; panel-navigation §3).
//
// A PURE FUNCTION of the renderer's last page report, returning the template
// `Menu.buildFromTemplate` consumes — kept out of `main.ts` so a spec can
// assert the shortcuts, the order and the admin gating without an Electron
// process, the same reason `panelWindowOptions` is a function. The actions
// are injected: `navigate` sends a destination to the renderer, `back` the
// Back sentinel, `openExternal` hands a URL to the browser.
//
// The seven `⌘1–⌘7` destinations are the web rail's, in the web's order
// (`apps/web/src/shell/AppRail.tsx`): Home, Incidents, Integrations, Grandbo,
// Architecture, Settings (admins only), Your settings. `⌘8` is Attach, the
// one destination the web does not have. `⌘[` is Back, the same key the
// browser gives it.
import type { Destination } from './ui/navigation';

export interface MenuState {
  /** From the renderer's last `landfallEdgeNav.report`. */
  page: string;
  admin: boolean;
  signedIn: boolean;
  canGoBack: boolean;
  /** `app.isPackaged === false`: Reload is offered. */
  dev: boolean;
}

export interface MenuActions {
  navigate(dest: Destination): void;
  back(): void;
  openExternal(url: string): void;
}

export const DOCS_EDGE_URL = 'https://docs.landfalls.ai/edge';

/** The View menu's destinations, in `⌘1–⌘8` order. */
export const VIEW_DESTINATIONS: ReadonlyArray<{ label: string; dest: Destination; adminOnly?: true }> = [
  { label: 'Home', dest: { page: 'home' } },
  { label: 'Incidents', dest: { page: 'incidents' } },
  { label: 'Integrations', dest: { page: 'integrations' } },
  { label: 'Company second brain', dest: { page: 'grandbo' } },
  { label: 'Architecture', dest: { page: 'architecture' } },
  { label: 'Settings', dest: { page: 'settings' }, adminOnly: true },
  { label: 'Your settings', dest: { page: 'me' } },
  { label: 'Attach', dest: { page: 'attach' } },
];

/** A menu item, typed loosely on purpose: this is the subset of Electron's
 * `MenuItemConstructorOptions` the template uses, and the spec compares
 * against it without importing `electron`. */
export interface MenuItemSpec {
  label?: string;
  role?: string;
  type?: 'separator';
  accelerator?: string;
  enabled?: boolean;
  click?: () => void;
  submenu?: MenuItemSpec[];
}

export function applicationMenuTemplate(state: MenuState, actions: MenuActions): MenuItemSpec[] {
  const view: MenuItemSpec[] = VIEW_DESTINATIONS.map((d, i) => ({
    label: d.label,
    accelerator: `CmdOrCtrl+${i + 1}`,
    // Org destinations need a signed-in session; Attach is machine-level and
    // always reachable (FR-008: a guest can attach a harness).
    enabled: d.dest.page === 'attach' ? true : state.signedIn && (!d.adminOnly || state.admin),
    click: () => actions.navigate(d.dest),
  }));

  return [
    {
      label: 'Landfall Edge',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'CmdOrCtrl+,',
          // The app's own Settings page (this machine + account) — always
          // reachable; the ORG settings drawer is the View item below.
          click: () => actions.navigate({ page: 'app-settings' }),
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        // Quits the PANEL only. The daemon is launchd's (FR-040/SC-012).
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...view,
        { type: 'separator' },
        { label: 'Back', accelerator: 'CmdOrCtrl+[', enabled: state.canGoBack, click: () => actions.back() },
        { type: 'separator' },
        ...(state.dev ? [{ role: 'reload' } as MenuItemSpec] : []),
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Landfall Docs', click: () => actions.openExternal(DOCS_EDGE_URL) },
        // The docs page carries the support path; there is no separate
        // support mailbox to name yet, and a mailto: to an address that does
        // not exist is worse than a page that says where to write.
        { label: 'Report a problem', click: () => actions.openExternal(`${DOCS_EDGE_URL}#support`) },
      ],
    },
  ];
}
