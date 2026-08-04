// useOrgName.ts — feature 048 (Problem D): the org display name for the
// chrome, never the raw lowercase slug.
//
// `GET /me` already carries `sessionOrganization: { slug, name }` (feature
// 045, FR-023) — the organization the current session is pinned to. That is
// an existing source, so this reads it rather than adding an endpoint. It
// shares TanStack Query's `['me']` cache key with `useCurrentUser`
// (`app/useCurrentUser.ts`) and `AppRail`'s own internal use of that hook, so
// mounting this alongside the rail costs no extra request.
//
// Only trusted when the session is actually pinned to THIS slug — a stale or
// cross-org session must never label one organization's chrome with another
// organization's name. Falls back to `undefined` (callers fall back to the
// slug themselves, e.g. `AppRail`'s own `orgName?.trim() || slug`).
import { useQuery } from '@tanstack/react-query';
import { getMe, getAccessToken } from '../../api';

export function useOrgName(slug: string): string | undefined {
  const { data } = useQuery({
    queryKey: ['me'],
    queryFn: getMe,
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(getAccessToken()),
  });
  const pinned = data?.sessionOrganization;
  return pinned && pinned.slug === slug ? pinned.name : undefined;
}
