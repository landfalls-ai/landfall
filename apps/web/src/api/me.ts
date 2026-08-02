// Feature 031 US3 — the connected user's own profile (self-scoped GET/PATCH /me).
import { API_BASE, fetchJson } from './client';

export interface MeProfile {
  displayName: string | null;
  email: string;
  kind?: 'member' | 'guest';
  /** Feature 038 — read-only, derived usage-analytics pseudonym (`lf_<16 hex>`).
   * Absent when the server has no `ANALYTICS_ID_SALT` configured; never a raw
   * id (contracts/analytics-events.md §4). */
  analyticsId?: string;
  /**
   * Feature 045 (FR-023) — the organization THIS SESSION is pinned to, derived
   * server-side from the token's `tid`.
   *
   * This is what places an authenticated person, and it is the ONLY thing that
   * may: the recall list in `features/auth/orgRecall.ts` is an unauthenticated
   * convenience hint and must never decide where a signed-in person lands.
   * `null` for an unpinned (legacy native) session.
   */
  sessionOrganization?: { slug: string; name: string } | null;
}

export interface UpdateProfileInput {
  displayName: string;
}

/** Read the caller's own profile. */
export async function getMe(): Promise<MeProfile> {
  return fetchJson(`${API_BASE}/me`);
}

/** Update the caller's own display name. */
export async function updateProfile(input: UpdateProfileInput): Promise<MeProfile> {
  return fetchJson(`${API_BASE}/me`, { method: 'PATCH', body: input });
}

/** One organization the caller already belongs to (feature 037). */
export interface MyOrganization {
  slug: string;
  name: string;
  role: string | null;
}

/** The organizations the caller already belongs to — lets onboarding offer
 * "join an existing organization" alongside "create a new one". */
export async function getMyOrganizations(): Promise<MyOrganization[]> {
  return fetchJson(`${API_BASE}/me/organizations`);
}
