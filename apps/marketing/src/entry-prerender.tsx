// Build-time prerender entry — the module scripts/prerender.mjs drives. Built
// separately by `vite build -c vite.ssr.config.ts` into a Node-loadable bundle
// (see that config's header for why a second Vite build is the loading
// mechanism). Sibling of main.tsx, never imported by it: main.tsx owns the
// browser (analytics init, hydrate) and this file owns the build step, so
// neither drags the other's environment in.
//
// Unlike the docs site this app has exactly ONE route, so there is no route
// parameter and no per-route metadata to re-export: index.html's head is
// already correct and static, and the only thing missing from the served HTML
// was the body.
import React from 'react';
import { renderToString } from 'react-dom/server';
import { App, SECTION_IDS } from './App';

/** Re-exported so scripts/prerender.mjs can check that every tracked section
 * actually rendered with its `id`. */
export { SECTION_IDS };

/**
 * The landing page's static markup, to be injected inside #root.
 *
 * The tree is identical to what main.tsx hydrates, StrictMode wrapper
 * included, because hydration compares the first client render against this
 * markup. `App` is safe to render here only because every browser-only read it
 * performs is inside an effect (`track`, the IntersectionObserver) or deferred
 * behind the `visitorIdReady` state gate (CTA href decoration), never at render
 * time. If a future change reads `window` or `document` during render, this
 * call is where it will throw, which is the intended place to find out.
 */
export function renderApp(): string {
  return renderToString(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
