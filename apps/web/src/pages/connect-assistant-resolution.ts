// connect-assistant-resolution.ts — the PURE org-resolution decision for the
// global connector address (feature 086), pulled out of ConnectAssistantPage
// so it is testable without a DOM: this file imports nothing from `../api`
// (no `import.meta`), matching this app's existing "pure modules and
// presentational components" test convention (see `apps/web/jest.config.ts`).
//
// Given what the caller already fetched (never fetches anything itself),
// decide which of the picker states to show. The trust order this encodes —
// session pin beats the memberships list — mirrors the SERVER's own order in
// `mcp-gateway.controller.ts`'s `consentDecision` (research D1): this module
// decides what to SHOW, the server decides what to TRUST, and they agree by
// construction because both read the same two facts (the pin, the list) in
// the same order.

export interface MyOrganizationLike {
  slug: string;
  name: string;
}

export type OrgResolution =
  | { kind: 'session-pinned'; slug: string; name: string }
  | { kind: 'auto'; slug: string; name: string }
  | { kind: 'picker'; options: MyOrganizationLike[] }
  | { kind: 'none' };

/**
 * Pure decision: given a session's own organization pin (or `null` for an
 * unpinned/native session) and the caller's own memberships, decide what the
 * global address's consent screen should show.
 */
export function resolveOrgChoice(
  sessionOrganization: MyOrganizationLike | null,
  organizations: readonly MyOrganizationLike[],
): OrgResolution {
  if (sessionOrganization) {
    return { kind: 'session-pinned', slug: sessionOrganization.slug, name: sessionOrganization.name };
  }
  if (organizations.length === 0) return { kind: 'none' };
  if (organizations.length === 1) {
    return { kind: 'auto', slug: organizations[0].slug, name: organizations[0].name };
  }
  return { kind: 'picker', options: [...organizations] };
}
