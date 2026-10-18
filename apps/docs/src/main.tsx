import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initAnalytics } from './analytics/client';
import '../../../libs/warroom-ui/src/ds/tokens.css';
import '../../../libs/warroom-ui/src/ds/fonts.css';
import './ds/tokens.css';
import './ds/base.css';

// Feature 102 — strictly cookieless analytics init, before first paint, with
// the identical posture to apps/marketing (see analytics/client.ts's header for
// why copying it exactly is load-bearing rather than lazy). `import.meta.env`
// access is deliberately confined to this file, which no test imports.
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

// Every route is prerendered at build time (scripts/prerender.mjs), and the
// prerenderer stamps WHICH route's markup a file carries onto the root element
// (data-prerender-route). Hydrate only when that stamp matches the route this
// load will actually render; otherwise discard the server markup and do a
// plain client render, exactly the pre-prerender behavior. The stamp check is
// not paranoia: CloudFront's SPA fallback serves the HOMEPAGE's prerendered
// file for any path that is not a real S3 object (trailing-slash variants
// like /getting-started/, unknown paths), and hydrating the quickstart into
// homepage markup would be a guaranteed whole-tree hydration mismatch.
// `vite` dev serves the source index.html (empty #root, no stamp) and takes
// the client-render branch, so local dev needs no prerender step.
const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
if (rootEl.dataset.prerenderRoute === currentPath && rootEl.hasChildNodes()) {
  ReactDOM.hydrateRoot(rootEl, app);
} else {
  rootEl.replaceChildren();
  ReactDOM.createRoot(rootEl).render(app);
}
