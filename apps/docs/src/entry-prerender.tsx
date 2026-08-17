// Build-time prerender entry — the module scripts/prerender.mjs drives. Built
// separately by `vite build -c vite.ssr.config.ts` into a Node-loadable bundle
// (see that config's header for why a second Vite build is the loading
// mechanism). This is a sibling of main.tsx, never imported by it: main.tsx
// owns the browser (analytics init, hydrate/render), this file owns the
// build step, and neither drags the other's environment in.
import React from 'react';
import { renderToString } from 'react-dom/server';
import { App } from './App';

// Re-exported so prerender.mjs reads routes/titles/descriptions and builds
// JSON-LD from the SAME modules the runtime uses (nav.ts, head-data.ts),
// through this bundle, rather than keeping a second copy that can drift.
export { PAGES } from './nav';
export { buildJsonLd, canonicalFor } from './head-data';

/**
 * The static markup for one route, to be injected inside #root. The tree is
 * identical to what main.tsx hydrates (StrictMode wrapper included): the route
 * is passed as a prop here because there is no window in Node, and the
 * browser-side App reads window.location when the prop is absent, resolving
 * to the same value for a matched route.
 */
export function renderPage(route: string): string {
  return renderToString(
    <React.StrictMode>
      <App path={route} />
    </React.StrictMode>,
  );
}
