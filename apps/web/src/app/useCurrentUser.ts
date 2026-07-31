// Feature 031 US3 — the connected user, resolved for the chrome. There was no
// current-user hook before this (the app only stored a bearer token); this fills
// that gap by fetching GET /me and deriving the display name + initials for the
// user icon. Never exposes a raw id/subject (identity guardrail, feature 024).
import { useQuery } from '@tanstack/react-query';
import { getMe } from '../api';
import { initials as toInitials } from '../lib/format';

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
  /** Feature 038 — read-only usage-analytics pseudonym (`lf_<16 hex>`), or
   * `null` when the server has no `ANALYTICS_ID_SALT` configured. Never a raw id. */
  analyticsId: string | null;
}

export function useCurrentUser(): CurrentUser {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['me'],
    queryFn: getMe,
    retry: false,
    staleTime: 60_000,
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
    analyticsId: data?.analyticsId ?? null,
  };
}
