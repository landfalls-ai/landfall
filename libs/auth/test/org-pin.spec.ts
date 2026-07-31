// Feature 043, tasks T047/T048 — the organization pin, as a pure predicate.
//
// Shared by the REST guard and the WebSocket handshake so the two cannot
// diverge. Battery case 7 depends on this being right in both places.

import { assertOrgPin, OrgPinViolation } from '../src/org-pin';

describe('assertOrgPin', () => {
  it('permits an UNPINNED session anywhere — a native session spans every org its owner belongs to', () => {
    expect(() =>
      assertOrgPin({ routeTenantId: 'org-b', currentSessionGeneration: 7 }),
    ).not.toThrow();
  });

  it('permits a pinned session on ITS OWN organization', () => {
    expect(() =>
      assertOrgPin({
        pinnedTenantId: 'org-a',
        sessionGeneration: 3,
        routeTenantId: 'org-a',
        currentSessionGeneration: 3,
      }),
    ).not.toThrow();
  });

  // ⚠️ Battery case 7: org A's session presented against org B's resources.
  it('REFUSES a pinned session on another organization', () => {
    expect(() =>
      assertOrgPin({
        pinnedTenantId: 'org-a',
        sessionGeneration: 0,
        routeTenantId: 'org-b',
        currentSessionGeneration: 0,
      }),
    ).toThrow(OrgPinViolation);
    try {
      assertOrgPin({ pinnedTenantId: 'org-a', routeTenantId: 'org-b' });
    } catch (error) {
      expect((error as OrgPinViolation).reason).toBe('wrong_tenant');
    }
  });

  // "We could not tell which organization this touches" is not a reason to
  // allow it.
  it('REFUSES a pinned session when the route’s tenant cannot be resolved', () => {
    expect(() => assertOrgPin({ pinnedTenantId: 'org-a' })).toThrow(OrgPinViolation);
    try {
      assertOrgPin({ pinnedTenantId: 'org-a' });
    } catch (error) {
      expect((error as OrgPinViolation).reason).toBe('unresolved_tenant');
    }
  });

  it('REFUSES a session whose generation is stale (org-wide revocation, FR-044)', () => {
    expect(() =>
      assertOrgPin({
        pinnedTenantId: 'org-a',
        sessionGeneration: 2,
        routeTenantId: 'org-a',
        currentSessionGeneration: 3,
      }),
    ).toThrow(OrgPinViolation);
  });

  it('REFUSES a pinned session with NO generation claim once the org has revoked once', () => {
    // `sgen` absent must not read as "current". A session minted before the
    // claim existed is exactly the one a revocation needs to catch.
    expect(() =>
      assertOrgPin({
        pinnedTenantId: 'org-a',
        routeTenantId: 'org-a',
        currentSessionGeneration: 1,
      }),
    ).toThrow(OrgPinViolation);
  });

  it('permits a generation equal to or above the organization’s current one', () => {
    for (const sgen of [3, 4]) {
      expect(() =>
        assertOrgPin({
          pinnedTenantId: 'org-a',
          sessionGeneration: sgen,
          routeTenantId: 'org-a',
          currentSessionGeneration: 3,
        }),
      ).not.toThrow();
    }
  });
});
