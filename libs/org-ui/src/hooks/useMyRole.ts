// useMyRole — the signed-in member's role in one organization (feature
// 20260904-091743). Read from `GET /me/organizations`, which already returns
// the raw role key per organization (`owner | admin | billing_admin |
// responder | viewer`, or null when the membership carries no role).
//
// Owner and admin are "admins" for the settings area, the same rule the
// server's invitations and audit checks apply. This is a courtesy for the UI
// (hide what cannot be used); the server enforces every route regardless.
//
// Gated on the current user being resolvable: a guest or edge session cannot
// call `/me/*` at all, and must never trigger the request.
import { useQuery } from '@tanstack/react-query';
import { ADMIN_ROLES, getMyOrganizations } from '@landfall/warroom-ui/src/api/me';
import { useCurrentUser } from './useCurrentUser';

export { ADMIN_ROLES };

export interface MyRole {
  role: string | null;
  isAdmin: boolean;
  isLoading: boolean;
  /** Whether the answer is known (the request settled, or no session to ask). */
  ready: boolean;
  /** The role is `viewer`: reads the whole organization and changes nothing in it. */
  isViewer: boolean;
  /**
   * Hide what writes: a viewer, or a role still being read (the profile or the organizations are in flight).
   * The second half keeps a viewer from seeing a composer or a Declare button for a moment that then goes
   * away. A failed read counts as answered, and a session with no profile (a guest) has nothing to ask, so
   * neither locks anyone out; the server refuses a viewer's writes either way (landfalls-ai/landfall#2408).
   */
  isReadOnly: boolean;
}

/** Whether a role key is the read-only one. A membership with no role is a member, not a viewer. */
export function isViewerRole(role: string | null | undefined): boolean {
  return role === 'viewer';
}

/** Whether to hide what writes, from a role and whether the answer is known. Pure, so a test reads it without a query. */
export function readOnlyFor(role: string | null | undefined, ready: boolean): boolean {
  return !ready || isViewerRole(role);
}

export function roleLabel(role: string | null): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'admin':
      return 'Admin';
    case 'billing_admin':
      return 'Billing admin';
    case 'responder':
      return 'Responder';
    case 'viewer':
      return 'Viewer';
    default:
      return 'Member';
  }
}

export function useMyRole(slug: string): MyRole {
  const me = useCurrentUser();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['my-organizations'],
    queryFn: getMyOrganizations,
    enabled: me.available,
    staleTime: 60_000,
  });
  const role = data?.find((o) => o.slug === slug)?.role ?? null;
  const ready = !me.available || Boolean(data) || isError;
  return {
    role,
    isAdmin: ADMIN_ROLES.has(role ?? ''),
    isLoading: me.available && isLoading,
    ready,
    isViewer: isViewerRole(role),
    isReadOnly: me.loading || readOnlyFor(role, ready),
  };
}
