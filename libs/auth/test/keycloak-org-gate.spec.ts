// keycloak-org-gate.spec.ts — feature 043 slice 6 (FR-049/FR-050), tasks T076/T078.
//
// The POLICY, exhaustively. Mirrors branch-resolver.spec.ts's shape: the
// function is pure over already-read organization facts, so every branch is
// reachable without a database.
import { decideKeycloakOrgAcceptance, type KeycloakOrgFacts } from '../src/keycloak-org-gate';

const org = (over: Partial<KeycloakOrgFacts> = {}): KeycloakOrgFacts => ({
  organizationId: 'org-customer',
  isInternal: false,
  wasBrokered: false,
  ...over,
});

const OPEN = { brokerWindowOpen: true };
const CLOSED = { brokerWindowOpen: false };

describe('decideKeycloakOrgAcceptance — FR-050', () => {
  it('accepts an internal organization', () => {
    const result = decideKeycloakOrgAcceptance(
      [org({ organizationId: 'org-landfall', isInternal: true })],
      CLOSED,
    );
    expect(result).toEqual({
      accept: true,
      organizationId: 'org-landfall',
      reason: 'internal',
    });
  });

  // THE ASSERTION THIS SLICE EXISTS FOR. Before it, this returned "accepted".
  it('REFUSES a perfectly ordinary customer organization', () => {
    const result = decideKeycloakOrgAcceptance([org()], CLOSED);
    expect(result).toEqual({ accept: false, reason: 'not_internal' });
  });

  it('refuses when the subject resolves to nobody', () => {
    expect(decideKeycloakOrgAcceptance([], OPEN)).toEqual({
      accept: false,
      reason: 'unknown_subject',
    });
  });

  // A person may belong to both their employer and Landfall (a contractor, a
  // founder's personal org). The internal membership is what authorizes the
  // credential — and it is checked FIRST, so ordering of the list cannot
  // change the answer.
  it('accepts when ANY membership is internal, whatever the order', () => {
    const memberships = [org({ organizationId: 'org-a' }), org({ organizationId: 'org-b', isInternal: true })];
    expect(decideKeycloakOrgAcceptance(memberships, CLOSED)).toMatchObject({
      accept: true,
      organizationId: 'org-b',
      reason: 'internal',
    });
    expect(decideKeycloakOrgAcceptance([...memberships].reverse(), CLOSED)).toMatchObject({
      accept: true,
      organizationId: 'org-b',
    });
  });
});

describe('decideKeycloakOrgAcceptance — FR-049 transition window', () => {
  // The ordering hazard the analyze pass flagged, as an executable assertion:
  // narrowing to `isInternal` WITHOUT this window locks out exactly the
  // organizations the window exists to protect.
  it('accepts a previously-brokered organization while the window is OPEN', () => {
    const result = decideKeycloakOrgAcceptance(
      [org({ organizationId: 'org-legacy', wasBrokered: true })],
      OPEN,
    );
    expect(result).toEqual({
      accept: true,
      organizationId: 'org-legacy',
      reason: 'deprecated-broker-path',
    });
  });

  it('refuses the same organization once the window has CLOSED', () => {
    const result = decideKeycloakOrgAcceptance(
      [org({ organizationId: 'org-legacy', wasBrokered: true })],
      CLOSED,
    );
    expect(result).toEqual({ accept: false, reason: 'not_internal' });
  });

  // The window is a compatibility shim, not a second way to be internal: an
  // internal organization is reported as `internal` so the audit trail does not
  // fill with deprecation records that no one needs to act on.
  it('prefers `internal` over the deprecated path when both apply', () => {
    const result = decideKeycloakOrgAcceptance(
      [org({ organizationId: 'org-both', isInternal: true, wasBrokered: true })],
      OPEN,
    );
    expect(result).toMatchObject({ accept: true, reason: 'internal' });
  });

  // The window must NOT become a general amnesty. A customer org that was never
  // brokered is refused even while it is open.
  it('does not widen to organizations that were never brokered', () => {
    expect(decideKeycloakOrgAcceptance([org()], OPEN)).toEqual({
      accept: false,
      reason: 'not_internal',
    });
  });
});
