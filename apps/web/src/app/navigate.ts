// The app has no client-side router — `App.tsx` re-parses `window.location` on
// every render (see its own header comment). Before this file existed, every
// internal link was a plain `<a href>`, so moving between pages — or even just
// switching rail tabs that render the SAME page (`OrgDashboardPage`'s
// Home/Incidents/Integrations/Settings all resolve to one `org` route,
// distinguished only by `?tab=`) — triggered a full browser document reload:
// a blank-white flash, a full JS bundle re-fetch, and every in-flight query
// state thrown away and refetched from scratch.
//
// `navigate()` pushes history state and fires a same-page re-render instead.
// `App.tsx` is the only listener; it forces a re-render and remounts the
// routed subtree (keyed on the URL) so every page's existing mount-time
// assumptions (e.g. `OrgDashboardPage` reading its tab once via
// `useState(readTabFromUrl)`) keep working unchanged — this is a faster,
// flicker-free stand-in for a full reload, not a different navigation model.
import type React from 'react';

const NAVIGATE_EVENT = 'landfall:navigate';

export function navigate(url: string, options: { replace?: boolean } = {}): void {
  if (url !== window.location.pathname + window.location.search) {
    // `replace` for redirect-style hops (e.g. `IntegrationsPage` forwarding to
    // the dashboard tab) — the intermediate URL must not become a Back stop.
    if (options.replace) window.history.replaceState(null, '', url);
    else window.history.pushState(null, '', url);
  }
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/** `App.tsx`'s subscription point — fires on both `navigate()` and the browser back/forward buttons. */
export function onNavigate(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener(NAVIGATE_EVENT, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(NAVIGATE_EVENT, listener);
  };
}

/**
 * Shared click handler for internal link components (`LinkButton`,
 * `BackButton`, the rail's `RailLink`, …). Only intercepts what a full
 * browser reload would have handled identically anyway — a plain left click
 * with no modifier keys and no `target` override — so ctrl/cmd-click,
 * middle-click-to-open-in-a-new-tab, and absolute/external URLs are left to
 * native browser behavior untouched.
 */
export function handleLinkClick(e: React.MouseEvent<HTMLAnchorElement>, href: string | undefined): void {
  if (
    !href ||
    /^([a-z][a-z0-9+.-]*:)?\/\//i.test(href) ||
    e.defaultPrevented ||
    e.button !== 0 ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey ||
    (e.currentTarget.target && e.currentTarget.target !== '_self')
  ) {
    return;
  }
  e.preventDefault();
  navigate(href);
}
