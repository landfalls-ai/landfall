// Feature 031 US3 — the connected user, resolved for the chrome. There was no
// current-user hook before this (the app only stored a bearer token); this fills
// that gap by fetching GET /me and deriving the display name + initials for the
// user icon. Never exposes a raw id/subject (identity guardrail, feature 024).
//
// Feature 038: also gates the query on a token actually being present
// (`enabled: !!getAccessToken()`). Before this, the query fired unconditionally
// on mount; that was harmless while every call site (UserMenu, ProfileSettings)
// only ever rendered inside the authenticated shell, but feature 038's
// useAnalytics() hook calls this from the app ROOT — before sign-in — where an
// unconditional fetch would 401/ECONNREFUSED against a backend that was never
// going to authorize it (apps/web/test/e2e/smoke.e2e.ts's "no fetch on mount
// without a backend" assumption caught this).
import { useQuery } from '@tanstack/react-query';
import { getMe } from '@landfall/warroom-ui/src/api/me';
import { orgHost } from '../host';
import { initials as toInitials } from '@landfall/warroom-ui';
import { isSessionExpired } from '../features/org/apiErrors';

export interface CurrentUser {
  displayName: string | null;
  email: string | null;
  /** Resolved human name: displayName, else the email local-part (FR-017). */
  name: string;
  /** Derived initials for the icon (never a raw id). */
  initials: string;
  loading: boolean;
  /** True once a profile has been resolved (the icon hides otherwise — FR-018). */
  available: boolean;
  /**
   * True ONLY when `/me` was refused with the API's uniform 401
   * (`authentication_failed`) — the session is genuinely dead. A 429, a 5xx,
   * or a network blip leaves this false: `RequireSession` used to treat every
   * `/me` failure as an expired session, clear the stored token, and bounce a
   * validly signed-in person to the sign-in screen (seen live as "clicking a
   * tab logged me out").
   */
  sessionExpired: boolean;
  /** Feature 038 — read-only usage-analytics pseudonym (`lf_<16 hex>`), or
   * `null` when the server has no `ANALYTICS_ID_SALT` configured. Never a raw id. */
  analyticsId: string | null;
}

export function useCurrentUser(): CurrentUser {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['me'],
    queryFn: getMe,
    // A dead session (uniform 401) is final — retrying it is a wasted round
    // trip. Anything else (429, 5xx, network) gets two retries so a transient
    // hiccup doesn't read as "no profile".
    retry: (failureCount, err) => !isSessionExpired(err) && failureCount < 2,
    staleTime: 60_000,
    // The host answers whether there is a session to ask `/me` for (P3e):
    // the web checks its stored token, the Edge panel its daemon's session.
    enabled: orgHost().sessionAvailable(),
  });
  const displayName = data?.displayName ?? null;
  const email = data?.email ?? null;
  const name =
    (displayName && displayName.trim()) ||
    (email ? email.split('@')[0] : '') ||
    '';
  return {
    displayName,
    email,
    name,
    initials: name ? toInitials(name) : '',
    loading: isLoading,
    available: Boolean(data) && !isError,
    sessionExpired: isError && isSessionExpired(error),
    analyticsId: data?.analyticsId ?? null,
  };
}
