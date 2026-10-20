// me.ts — the caller's own organizations (feature 20260904-095747, D2).
//
// WHY THIS FILE EXISTS. The Context tab shows "Admit" to organization ADMINS
// only (FR-007, FR-011), and nothing the war room already held says what the
// viewer's role is: `MeProfile` carries no role, and `WarRoomPage` passes
// none. The one place the web already learns it is `GET /me/organizations`
// (`apps/web/src/api/me.ts`, the org switcher), whose `role` is
// `membership.role.key`, one of `owner | admin | billing_admin | responder | viewer`
// (the seeded keys in `libs/persistence/src/seed/default-roles.ts`). This is
// that call, re-declared here because `@landfall/warroom-ui` is browser-only
// by construction and imports nothing from `apps/web` (`./governance`'s
// header records the same rule for the projection types).
//
// The QUERY KEY is shared with `apps/web` on purpose: `['my-organizations']`
// is what `OrgSwitcher` and `SwitchOrgMenu` register, so the Context tab reads
// the cache the shell already filled rather than fetching a second time.
import { apiBase, fetchJson } from './client';

/** Mirror of `MyOrganization` (`libs/contracts`). `role` is the membership
 * role key, `null` for a membership with no role row. */
export interface MyOrganization {
  slug: string;
  name: string;
  role: string | null;
}

/** The roles that count as "admin" for the Context tab's Admit control. The
 * org owner is written as FGA `admin` (`organizations.service.ts`), so the
 * server's one relation is these two keys on the web. */
export const ADMIN_ROLES: ReadonlySet<string> = new Set(['owner', 'admin']);

export const MY_ORGANIZATIONS_KEY = ['my-organizations'] as const;

export async function getMyOrganizations(): Promise<MyOrganization[]> {
  return fetchJson(`${apiBase()}/me/organizations`);
}

/** Whether `role` (as `GET /me/organizations` reports it for one org) is an
 * admin role. Pure, so the rule is testable without a fetch. */
export function isAdminRole(role: string | null | undefined): boolean {
  return typeof role === 'string' && ADMIN_ROLES.has(role);
}

/** `GET /me` — one source for the profile (specs/20260914-090029-edge-desktop-
 * parity, P3e). Used to live in `apps/web/src/api/me.ts` only, so the org
 * surface's `useCurrentUser`/`useOrgName` could not move without copying it. */
export interface MeProfile {
  displayName: string | null;
  email: string;
  kind?: 'member' | 'guest';
  /** Feature 038 — read-only, derived usage-analytics pseudonym (`lf_<16 hex>`).
   * Absent when the server has no `ANALYTICS_ID_SALT` configured; never a raw
   * id (contracts/analytics-events.md §4). */
  analyticsId?: string;
  /** Feature 045 (FR-023) — the organization THIS SESSION is pinned to,
   * derived server-side from the token's `tid`. `null` for an unpinned
   * (legacy native) session. */
  sessionOrganization?: { slug: string; name: string } | null;
}

export interface UpdateProfileInput {
  displayName: string;
}

export async function getMe(): Promise<MeProfile> {
  return fetchJson(`${apiBase()}/me`);
}

export async function updateProfile(input: UpdateProfileInput): Promise<MeProfile> {
  return fetchJson(`${apiBase()}/me`, { method: 'PATCH', body: input });
}
