// git-flow smoke test (2026-08-05→06): confirms a PR into `dev` runs verify-only
// and auto-deploys, and a dev->main PR runs verify+integration. No functional
// effect — safe to close without merging once confirmed.
import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { initTheme } from './theme/theme';
import { applyRailWidth, isRoomUrl } from './shell/railWidth';
import { queryClient } from './app/queryClient';
import { installOrgUiHost, installWarRoomUiHost } from './app/warroomUiHost';
import { initAnalytics } from './analytics/client';
import { useAnalytics } from './analytics/useAnalytics';
// The design system moved into `@landfall/warroom-ui` with the war-room
// surface it belongs to (T015). The stylesheets are imported here, at the
// composition root, for the same reason they always were: they are global
// cascade, so their order must not depend on render order.
import '@landfall/warroom-ui/src/ds/tokens.css';
import '@landfall/warroom-ui/src/ds/fonts.css';
import '@landfall/warroom-ui/src/ds/base.css';
import '@landfall/warroom-ui/src/ds/ds.css';

// Install this app as @landfall/warroom-ui's host BEFORE anything renders
// (Landfall Edge T015b). The lib throws rather than defaulting when
// unconfigured, so this must precede the first import that reaches it.
installWarRoomUiHost();
installOrgUiHost();

// Apply the stored/OS theme and rail width before first paint. The route is not parsed yet, so the
// rail reads the address for a war room: a room below 1600px then paints with the icon rail from
// the first frame (specs/20261018-ui-overhaul, T030).
initTheme();
applyRailWidth({ inRoom: isRoomUrl(window.location.search) });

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
