// navigation.ts — the two routing helpers, resolved through the host
// (Landfall Edge T015b).
//
// `apps/web/src/app/routes.ts` and `app/navigate.ts` stay in `apps/web`, and
// that is the right boundary rather than an omission. Both are statements about
// the WEB SHELL specifically: the app has no client-side router, `App.tsx`
// re-parses `window.location` on every render, links are query-param shaped
// (`?warroom=1&slug=…&incident=…`) so deep links from emails keep working
// byte-for-byte, and `navigate()` pushes history state to avoid a full document
// reload. A panel with no address bar, no Back button and no email deep links
// answers all of that differently.
//
// So the war-room components call THESE, and the host supplies the behaviour.
// Same call sites, same shapes, one indirection.
import type React from 'react';

import { warRoomHost, type WarRoomRoutes } from './host';

/**
 * The route builders, as a lazily-resolving façade.
 *
 * A getter per route rather than `warRoomHost().href` at each call site: the
 * existing call sites read `href.warroom(...)` as a value, and keeping that
 * exact shape is what makes this a one-line import change in each file instead
 * of a rewrite of every link.
 */
export const href: WarRoomRoutes = {
  org: (slug) => warRoomHost().href.org(slug),
  warroom: (slug, incident, sub) => warRoomHost().href.warroom(slug, incident, sub),
  postmortem: (slug, incident) => warRoomHost().href.postmortem(slug, incident),
  comms: (slug, incident) => warRoomHost().href.comms(slug, incident),
  // specs/20261018-ui-overhaul (T044, contracts/routes-and-aliases.md): the Status tab
  // merged into Comms. `status` stays in the host contract for one release so Edge and
  // the Jest setups keep compiling, and its href is the Comms href.
  status: (slug, incident) => warRoomHost().href.comms(slug, incident),
  context: (slug, incident) => warRoomHost().href.context(slug, incident),
};

/**
 * Internal-link click handling.
 *
 * A host that supplies none gets NATIVE anchor behaviour, which is deliberate:
 * doing nothing is the correct answer for a host without a router, and it is
 * also what `apps/web`'s own handler does for a ctrl-click, a middle-click or an
 * external URL. The fallback is therefore the same shape as the real one's
 * "leave it to the browser" branch, not a silent swallow.
 */
export function handleLinkClick(
  event: React.MouseEvent<HTMLAnchorElement>,
  target: string | undefined,
): void {
  warRoomHost().handleLinkClick?.(event, target);
}

/**
 * Go to an internal address with no click to hand over: a menu item, a timer, a
 * keyboard shortcut. It asks the host's `handleLinkClick` with a plain left click
 * on a plain link, so the host decides exactly as it does for an anchor (the web
 * app pushes history state for an internal path and leaves an external URL alone).
 * When the host does not take it (no `handleLinkClick`, or an address it leaves to
 * the browser) the page loads natively, which is also what a click on the anchor
 * would have done.
 */
export function navigateTo(target: string): void {
  let handled = false;
  const hostClick = warRoomHost().handleLinkClick;
  if (hostClick) {
    const click = {
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      currentTarget: { target: '' },
      preventDefault: (): void => {
        handled = true;
        click.defaultPrevented = true;
      },
    };
    hostClick(click as unknown as React.MouseEvent<HTMLAnchorElement>, target);
  }
  if (!handled && typeof window !== 'undefined' && typeof window.location?.assign === 'function') {
    window.location.assign(target);
  }
}
