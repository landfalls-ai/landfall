import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initAnalytics } from './analytics/client';
import './ds/tokens.css';
import './ds/base.css';
import './ds/ds.css';
import './landing.css';

// Feature 038 — strictly cookieless analytics init, before first paint.
// `import.meta.env` access is deliberately confined to this file (never
// imported by any test — see apps/marketing/src/analytics/client.ts's header
// comment for why).
initAnalytics({
  key: import.meta.env.VITE_POSTHOG_KEY as string | undefined,
  host: import.meta.env.VITE_POSTHOG_HOST as string | undefined,
  dev: Boolean(import.meta.env.DEV),
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
