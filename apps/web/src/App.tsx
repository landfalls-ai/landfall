// The route switch. It used to be fully hookless (all state lived in the
// pages) — feature 048 (Problem A) adds exactly one hookful piece: the
// session guard below. `App()` itself stays a plain switch; the guard's hooks
// live in the small `RequireSession` wrapper rather than promoting the whole
// switch to a stateful component, so every page still owns its own state the
// way it always has.
import React from 'react';
import { parseRoute, href, type Route } from './app/routes';
import { onNavigate } from './app/navigate';
import { AppRail } from './shell/AppRail';
import { isRoomRoute, railSectionFor } from './shell/railSection';
import { getAccessToken, clearAccessToken } from './api';
import { useCurrentUser } from './app/useCurrentUser';
import { OnboardingFlow } from './pages/OnboardingFlow';
import { AcceptInvite } from './invitations/AcceptInvite';
import { RedeemSharePage } from './pages/RedeemSharePage';
import { decodeEdgeScope } from './lib/edgeSession';
import { ContactPrompt, contactReminderAllowedOnRoute } from '@landfall/org-ui';
import { WarRoomPage } from './pages/WarRoomPage';
import { PostmortemPage } from './pages/PostmortemPage';
import { CommsPage } from './pages/CommsPage';
import { StatusPage } from './pages/StatusPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { OrgDashboardPage } from './pages/OrgDashboardPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { CliAuthHandoff } from './features/auth/CliAuthHandoff';
import { SsoCompletePage } from './pages/SsoCompletePage';
import { SecuritySettingsPage } from './pages/SecuritySettingsPage';
import { YourSettingsPage } from './pages/YourSettingsPage';
import { ConnectAssistantPage } from './pages/ConnectAssistantPage';
import { Brand, TooltipRoot } from '@landfall/warroom-ui';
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
 * The contact-details reminder (specs/20261017-oncall-contact-details, M7):
 * a banner inside the shell, never a modal. Not for guest or agent-scoped
 * sessions: an edge-scoped token has no membership to remind.
 */
function ShellContactPrompt({ slug }: { slug: string }): React.ReactElement {
  const edgeScope = React.useMemo(() => decodeEdgeScope(getAccessToken()), []);
  const route = parseRoute();
  const onContactTab = route.kind === 'me' && route.tab === 'contact';
  return <ContactPrompt slug={slug} enabled={!edgeScope} hidden={onContactTab || !contactReminderAllowedOnRoute(route.kind)} />;
}

/**
 * The org-scoped page for a shell route — everything that renders INSIDE the
 * persistent `.shell` + `AppRail` chrome — plus what the shell needs to know
 * about it. `null` for every other kind.
 */
function orgShellPage(route: Route): {
  page: React.ReactElement;
  slug: string;
  /** What remounts the page. The URL for every page but an incident's. */
  key?: string;
  edgeIncident?: { slug: string; incident: string };
} | null {
  switch (route.kind) {
    // Every tab of an incident is a view OF one war room (design revision
    // 2026-09-03), so all five render the same `WarRoomPage`, keyed by the
    // incident rather than the URL: a tab switch changes its `view` and
    // `docPage` and never remounts it (2026-09-27, see docTrailingSlot.ts).
    case 'warroom':
    case 'context':
    case 'postmortem':
    case 'comms':
    case 'status': {
      const { slug, incident } = route;
      const docPage =
        route.kind === 'postmortem' ? (
          <PostmortemPage slug={slug} incident={incident} />
        ) : route.kind === 'comms' ? (
          <CommsPage slug={slug} incident={incident} />
        ) : route.kind === 'status' ? (
          <StatusPage slug={slug} incident={incident} />
        ) : undefined;
      return {
        page: (
          <WarRoomPage
            slug={slug}
            incident={incident}
            initialSub={route.kind === 'warroom' ? route.sub : null}
            view={route.kind === 'warroom' ? 'canvas' : route.kind}
            docPage={docPage}
          />
        ),
        slug,
        key: `incident:${slug}:${incident}`,
        edgeIncident: { slug, incident },
      };
    }
    case 'org':
      return { page: <OrgDashboardPage slug={route.slug} />, slug: route.slug };
    case 'integrations':
      return { page: <IntegrationsPage slug={route.slug} />, slug: route.slug };
    case 'security':
      return { page: <SecuritySettingsPage slug={route.slug} />, slug: route.slug };
    case 'me':
      return { page: <YourSettingsPage slug={route.slug} tab={route.tab} />, slug: route.slug };
    default:
      return null;
  }
}

/**
 * `navigate()`/`popstate` drive a re-render instead of a full browser reload
 * (see `app/navigate.ts`). The authenticated org-scoped routes render inside
 * ONE persistent shell: `RequireSession`, `.shell` and `AppRail` sit OUTSIDE
 * the URL-keyed fragment, so switching between an incident's views (or the
 * dashboard's tabs) remounts only the page content — the rail never redraws,
 * its open dialogs survive, and nothing chrome-shaped flickers. The key on the
 * content keeps every page's mount-time assumptions (e.g. `OrgDashboardPage`
 * reading `?tab=` once via `useState(readTabFromUrl)`) working unchanged.
 * An incident's pages are the exception: they key on the incident, so moving
 * between its tabs does not remount the war room at all (`orgShellPage`).
 *
 * The key is a URL SNAPSHOT advanced only by those navigation events —
 * deliberately not read live at render time. Several pages rewrite their own
 * URL with a raw `history.replaceState` after consuming a single-use
 * credential (`AcceptInvite` and `ResetPasswordConfirmForm` strip their
 * emailed token, analytics strips `?lf_v=`), and they do it right after
 * storing a fresh session — which is exactly when `useAnalytics`'
 * `useCurrentUser` query resolves and re-renders `Root`. Reading the location
 * live meant that incidental re-render saw a different URL, changed the key,
 * and remounted the page mid-flow: observed live as the accept page
 * succeeding and then re-mounting into "This invitation link is missing its
 * token." A fresh object per event keeps the always-re-render behavior the
 * old `forceRerender` had even when the URL is unchanged (e.g. sign-out
 * re-navigating to `/`).
 */
function AppRoutes(): React.ReactElement {
  const [nav, setNav] = React.useState(() => ({ url: currentUrl() }));
  React.useEffect(() => onNavigate(() => setNav({ url: currentUrl() })), []);
  const route = parseRoute();
  const url = nav.url;
  const shell = orgShellPage(route);
  if (shell) {
    return (
      <RequireSession edgeIncident={shell.edgeIncident}>
        <div className="shell">
          <AppRail slug={shell.slug} section={railSectionFor(route)} inRoom={isRoomRoute(route)} />
          <React.Fragment key={shell.key ?? url}>{shell.page}</React.Fragment>
          <ShellContactPrompt slug={shell.slug} />
        </div>
      </RequireSession>
    );
  }
  return <React.Fragment key={url}>{renderRoute(route)}</React.Fragment>;
}

/** The app. `TooltipRoot` is the one shared tooltip provider (specs/20261018-ui-overhaul,
 * research R1): it gives every tooltip the same open delay and lets a neighbour open at
 * once after one has shown. A `Tooltip` with no root provides for itself, so this is
 * about timing, not about it working. */
export function App(): React.ReactElement {
  return (
    <TooltipRoot>
      <AppRoutes />
    </TooltipRoot>
  );
}

/** The app-relative URL as the router sees it (path + query, no hash). */
function currentUrl(): string {
  return window.location.pathname + window.location.search;
}

function renderRoute(route: Route): React.ReactElement {
  switch (route.kind) {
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
    case 'verify-email':
      return <VerifyEmailPage token={route.token} />;
    case 'cli-auth':
      return <CliAuthHandoff />;
    case 'connect-assistant':
      return <ConnectAssistantPage slug={route.slug} req={route.req} />;
    case 'sso-complete':
      return (
        <SsoCompletePage
          token={route.token}
          refreshToken={route.refreshToken}
          org={route.org}
          returnTo={route.returnTo}
        />
      );
    case 'onboarding':
    default:
      return <OnboardingFlow />;
  }
}
