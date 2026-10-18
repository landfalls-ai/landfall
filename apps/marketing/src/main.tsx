import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initAnalytics } from './analytics/client';
import '../../../libs/warroom-ui/src/ds/tokens.css';
import '../../../libs/warroom-ui/src/ds/fonts.css';
import './ds/tokens.css';
import './ds/base.css';
import './ds/ds.css';
import './landing.css';

// Feature 038 — strictly cookieless analytics init, before first paint.
// `import.meta.env` access is deliberately confined to this file (never
// imported by any test — see apps/marketing/src/analytics/client.ts's header
// comment for why).
//
// This must stay ABOVE the hydrate call: `initAnalytics` mints the ephemeral
// per-visit id that App's CTA-decoration effect reads, and that effect runs as
// part of hydration.
initAnalytics({
  key: import.meta.env.VITE_POSTHOG_KEY as string | undefined,
  host: import.meta.env.VITE_POSTHOG_HOST as string | undefined,
  dev: Boolean(import.meta.env.DEV),
});

const rootEl = document.getElementById('root') as HTMLElement;
const app = (
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// The page is prerendered at build time (scripts/prerender.mjs), which stamps
// data-prerender-route onto the root element. Hydrate when that markup is
// present, otherwise do a plain client render.
//
// The stamp check is not ceremony for a single-route app: `vite dev` serves the
// SOURCE index.html, which has an empty #root and no stamp, so without this
// branch local development would call hydrateRoot against nothing and render a
// blank page. Same reason apps/docs/src/main.tsx checks it.
if (rootEl.dataset.prerenderRoute === '/' && rootEl.hasChildNodes()) {
  ReactDOM.hydrateRoot(rootEl, app);
} else {
  rootEl.replaceChildren();
  ReactDOM.createRoot(rootEl).render(app);
}
