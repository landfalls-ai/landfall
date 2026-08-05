// CI smoke test (2026-08-05): confirms Actions gets a real runner post-budget-fix
// and that a PR only triggers `verify`, never `integration`. Safe to revert/close
// without merging once confirmed — this comment has no functional effect.
import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { initTheme } from './theme/theme';
import { applyRailWidth } from './shell/railWidth';
import { queryClient } from './app/queryClient';
import { initAnalytics } from './analytics/client';
import { useAnalytics } from './analytics/useAnalytics';
import './ds/tokens.css';
import './ds/fonts.css';
import './ds/base.css';
import './ds/ds.css';

// Apply the stored/OS theme and rail width before first paint.
initTheme();
applyRailWidth();

// Feature 038 — analytics init, before the router mounts. `import.meta.env`
// access is deliberately confined to this file (never imported by any test —
// see apps/web/src/analytics/client.ts's header comment for why).
initAnalytics({
  key: import.meta.env.VITE_POSTHOG_KEY as string | undefined,
  host: import.meta.env.VITE_POSTHOG_HOST as string | undefined,
  dev: Boolean(import.meta.env.DEV),
});

/** Thin wrapper so `App` (a deliberately "hookless route switch" — see its
 * own header comment) doesn't need to know about analytics identification. */
function Root(): React.ReactElement {
  useAnalytics();
  return <App />;
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>
  </React.StrictMode>
);
