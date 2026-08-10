// The route switch. It used to be fully hookless (all state lived in the
// pages) — feature 048 (Problem A) adds exactly one hookful piece: the
// session guard below. `App()` itself stays a plain switch; the guard's hooks
// live in the small `RequireSession` wrapper rather than promoting the whole
// switch to a stateful component, so every page still owns its own state the
// way it always has.
import React from 'react';
import { parseRoute, href } from './app/routes';
import { onNavigate } from './app/navigate';
import { getAccessToken, clearAccessToken } from './api';
import { useCurrentUser } from './app/useCurrentUser';
import { OnboardingFlow } from './pages/OnboardingFlow';
import { AcceptInvite } from './invitations/AcceptInvite';
import { RedeemSharePage } from './pages/RedeemSharePage';
import { decodeEdgeScope } from './lib/edgeSession';
import { WarRoomPage } from './pages/WarRoomPage';
import { PostmortemPage } from './pages/PostmortemPage';
import { CommsPage } from './pages/CommsPage';
import { StatusPage } from './pages/StatusPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { OrgDashboardPage } from './pages/OrgDashboardPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { CliAuthHandoff } from './features/auth/CliAuthHandoff';
import { SsoCompletePage } from './pages/SsoCompletePage';
import { SecuritySettingsPage } from './pages/SecuritySettingsPage';
import { ConnectAssistantPage } from './pages/ConnectAssistantPage';
import { Brand } from './ds';
import './styles.css';

/**
 * RequireSession — feature 048 (Problem A), the worst of the four problems
 * this pass fixes: signed out, with a fabricated org slug and an all-zeros
 * incident id that did not exist, `?warroom=1&slug=acme&incident=00000000-…`
 * used to render a fully functional-looking war room (LIVE badge, "Start
 * investigation", a chat composer with suggested prompts). No data leaked —
 * the API correctly refused every read — but the CHROME lied about the
 * visitor's state, and nothing sent them to sign in.
 *
 * Every authenticated `Route.kind` below is now wrapped in this. Two failure
 * shapes exist and both go to the same place: no token at all (never signed
 * in), and a token that no longer resolves (`GET /me` errors — expired or
 * revoked, `useCurrentUser` surfaces this as `!available` once loading
 * settles). Either way the visitor is bounced to sign-in with the page they
 * were headed to preserved as `returnTo` (`href.signIn`), so authenticating
 * lands them where they meant to go rather than always at their pinned
 * organization's home.
 *
 * While the check is in flight (token present, `/me` request outstanding) or
 * a redirect has just been issued, this renders a skeleton — never the
 * guarded page, and never a raw error string in its place.
 */
function RequireSession({
  children,
  edgeIncident,
}: {
  children: React.ReactElement;
  /**
   * When set (the incident-scoped routes pass their own incident id), a
   * guest/edge session pinned to exactly this incident is admitted WITHOUT
   * the `/me` round trip — `/me` rejects guest sessions by design, so
   * checking it would bounce every invited guest back to sign-in. The token
   * is still verified by the server on every actual read; a bad one renders
   * a shell whose requests are all refused, same as any expired session.
   */
  edgeIncident?: { slug: string; incident: string };
}): React.ReactElement {
  const token = getAccessToken();
  const hasToken = Boolean(token);
  const edgeScope = React.useMemo(() => decodeEdgeScope(token), [token]);
  const guestAdmitted = Boolean(
    edgeIncident &&
      edgeScope &&
      edgeScope.slug === edgeIncident.slug &&
      edgeScope.incidentId === edgeIncident.incident,
  );
  const me = useCurrentUser();
  const redirected = React.useRef(false);

  // `useCurrentUser` gates its own query on a token being present, so `loading`
  // stays false (and `available` false) when there was never a token to check —
  // that case is decided by `hasToken` alone, with no network round trip.
  //
  // Denial means "this session cannot work": no token, or the server's uniform
  // 401 (`me.sessionExpired`). Any OTHER `/me` failure — a 429 from rate
  // limiting, a 5xx, a network blip mid-navigation — is NOT a dead session:
  // clearing the token on those logged validly signed-in people out (observed
  // live as "clicking the Status tab sent me back to sign-in"). On a transient
  // failure the page renders and its own queries surface whatever is wrong.
  const denied = !guestAdmitted && (!hasToken || me.sessionExpired);
  const authenticated =
    guestAdmitted || (hasToken && !me.sessionExpired && (me.available || !me.loading));

  React.useEffect(() => {
    if (!denied || redirected.current) return;
    redirected.current = true;
    if (hasToken) clearAccessToken(); // a token that no longer resolves is dead weight
    const destination = window.location.pathname + window.location.search;
    window.location.href = href.signIn(destination);
  }, [denied, hasToken]);

  if (authenticated) return children;
  // Inline-styled rather than a new stylesheet class — App.tsx is the only
  // owned file this guard lives in, and this state is on-screen only for the
  // brief window before the redirect above fires (or while `/me` resolves).
  const bar = (width: string): React.ReactElement => (
    <div
      style={{
        width,
        height: 12,
        borderRadius: 6,
        background: 'var(--hair)',
        marginBottom: 10,
      }}
    />
  );
  return (
    <div
      role="status"
      aria-label="Checking your session"
      style={{ padding: 24, maxWidth: 320 }}
    >
      {bar('40%')}
      {bar('70%')}
      {bar('55%')}
    </div>
  );
}

/**
 * The route switch stays exactly as it was — this just wraps it in a
 * `key`-forced remount driven by `navigate()`/`popstate` instead of the
 * previous full browser reload (see `app/navigate.ts`). Same subtree, same
 * per-page mount-time assumptions; only the reload mechanism changed.
 */
export function App(): React.ReactElement {
  const [, forceRerender] = React.useReducer((c: number) => c + 1, 0);
  React.useEffect(() => onNavigate(forceRerender), []);
  return <React.Fragment key={window.location.pathname + window.location.search}>{renderRoute()}</React.Fragment>;
}

function renderRoute(): React.ReactElement {
  const route = parseRoute();
  switch (route.kind) {
    case 'warroom':
      return (
        <RequireSession edgeIncident={{ slug: route.slug, incident: route.incident }}>
          <WarRoomPage slug={route.slug} incident={route.incident} />
        </RequireSession>
      );
    case 'integrations':
      return (
        <RequireSession>
          <IntegrationsPage slug={route.slug} />
        </RequireSession>
      );
    case 'security':
      return (
        <RequireSession>
          <SecuritySettingsPage slug={route.slug} />
        </RequireSession>
      );
    case 'org':
      return (
        <RequireSession>
          <OrgDashboardPage slug={route.slug} />
        </RequireSession>
      );
    case 'postmortem':
      return (
        <RequireSession edgeIncident={{ slug: route.slug, incident: route.incident }}>
          <PostmortemPage slug={route.slug} incident={route.incident} />
        </RequireSession>
      );
    case 'comms':
      return (
        <RequireSession edgeIncident={{ slug: route.slug, incident: route.incident }}>
          <CommsPage slug={route.slug} incident={route.incident} />
        </RequireSession>
      );
    case 'status':
      return (
        <RequireSession edgeIncident={{ slug: route.slug, incident: route.incident }}>
          <StatusPage slug={route.slug} incident={route.incident} />
        </RequireSession>
      );
    // Unguarded by design: the single-use ticket in the URL is the credential,
    // and the page's whole job is to turn it into a session.
    case 'redeem-share':
      return <RedeemSharePage slug={route.slug} incident={route.incident} />;
    case 'accept-invite':
      return (
        <main className="app">
          <div className="brand">
            <Brand size={22} />
          </div>
          <AcceptInvite />
        </main>
      );
    case 'reset-password':
      return <ResetPasswordPage token={route.token} />;
    case 'cli-auth':
      return <CliAuthHandoff />;
    case 'connect-assistant':
      return <ConnectAssistantPage slug={route.slug} req={route.req} />;
    case 'sso-complete':
      return <SsoCompletePage token={route.token} org={route.org} returnTo={route.returnTo} />;
    case 'onboarding':
    default:
      return <OnboardingFlow />;
  }
}
