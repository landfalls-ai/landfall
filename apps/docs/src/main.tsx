import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initAnalytics } from './analytics/client';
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

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
