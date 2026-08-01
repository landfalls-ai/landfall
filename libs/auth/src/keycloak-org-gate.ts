// keycloak-org-gate.ts — feature 043 slice 6 (FR-049 / FR-050), tasks T076 + T078.
//
// ── What this file is for ─────────────────────────────────────────────────
// A Keycloak access token used to be accepted for ANYBODY. Keycloak was the
// platform's only identity provider, so "this token verifies" and "this person
// may sign in" were the same statement. They are no longer: feature 043 gives
// every customer organization either native email+password or its OWN OIDC
// provider, and Keycloak survives for exactly one purpose — Landfall's own
// personnel (research.md Decision 10).
//
// So verification is now two questions, not one:
//
//   1. is the token authentic?          — `verifyLandfallToken`'s RS256/JWKS branch
//   2. is Keycloak allowed to speak for this person's organization?  — HERE
//
// Question 2 needs the database, and `verifyLandfallToken` is a pure function
// used from a Nest guard, a WebSocket handshake and a test with equal ease. The
// split follows `branch-resolver.ts`'s precedent exactly: the POLICY lives here
// as a pure, exhaustively-testable function over already-read organization
// facts, and the caller does the I/O.
//
// ── Why the authorizer is REQUIRED, not optional ──────────────────────────
// `VerifyOptions.keycloak.authorize` has no default. A surface that configures
// the Keycloak branch must state, in code, which organizations it will accept
// it for — and a surface that cannot answer the question says so explicitly
// with `refuseAllKeycloakOrganizations`. An optional field would have made
// "forgot to pass it" indistinguishable from "deliberately accepts everyone",
// which is precisely the state this slice exists to end. The compiler now
// refuses the omission.

/** Why a Keycloak credential was accepted. Both values are audited. */
export type KeycloakAcceptanceReason =
  /** The resolved organization is flagged `is_internal` — Landfall personnel (FR-050). */
  | 'internal'
  /**
   * FR-049's bounded transition window: the organization was once brokered
   * THROUGH Keycloak to its own IdP, and its people are not locked out while it
   * re-configures. Audited on EVERY use, never silent.
   */
  | 'deprecated-broker-path';

/** Why a Keycloak credential was refused. Never surfaced to the caller — audit/log only. */
export type KeycloakRefusalReason =
  /** The Keycloak subject maps to no Landfall user at all. */
  | 'unknown_subject'
  /** The person exists but belongs to no internal organization (the common case, FR-050). */
  | 'not_internal';

export type KeycloakOrgAcceptance =
  | { accept: true; organizationId: string; reason: KeycloakAcceptanceReason }
  | { accept: false; reason: KeycloakRefusalReason };

/** The organization facts the decision depends on. Read once by the caller. */
export interface KeycloakOrgFacts {
  organizationId: string;
  /** `Organization.isInternal`. Operator-set; deliberately absent from every admin API. */
  isInternal: boolean;
  /**
   * True when this organization carries a trace of the removed brokering path
   * (`keycloak_org_id` or `sso_config` is set). Feature 043's research Decision 9
   * expects this population to be EMPTY in every environment that has ever
   * existed — `dev` is deployed without Keycloak and `prod` has never been
   * applied — but the window is implemented anyway, because correctness must
   * not rest on that staying true.
   */
  wasBrokered: boolean;
}

export interface KeycloakGateOptions {
  /**
   * FR-049's window. While open, a brokered organization's people keep working.
   * It is DATED, not indefinite — see `AppConfigService.keycloakBrokerWindow`.
   */
  brokerWindowOpen: boolean;
}

/**
 * THE ONE PLACE a Keycloak credential is authorized for an organization.
 *
 * Order matters and is fail-closed at every step:
 *
 *  1. Any internal organization → accept. Landfall personnel.
 *  2. Otherwise, while the transition window is open, any previously-brokered
 *     organization → accept, and the caller MUST audit it.
 *  3. Otherwise → refuse. That includes the person who is a perfectly valid
 *     member of a perfectly valid customer organization: they have a password
 *     (or their own organization's IdP), and Keycloak is not their path.
 *
 * `organizations` is every ACTIVE membership the resolved person holds. An
 * empty list refuses, which is also what an unresolvable subject produces.
 */
export function decideKeycloakOrgAcceptance(
  organizations: readonly KeycloakOrgFacts[],
  opts: KeycloakGateOptions,
): KeycloakOrgAcceptance {
  const internal = organizations.find((o) => o.isInternal);
  if (internal) {
    return { accept: true, organizationId: internal.organizationId, reason: 'internal' };
  }

  if (opts.brokerWindowOpen) {
    const brokered = organizations.find((o) => o.wasBrokered);
    if (brokered) {
      return {
        accept: true,
        organizationId: brokered.organizationId,
        reason: 'deprecated-broker-path',
      };
    }
  }

  return { accept: false, reason: organizations.length === 0 ? 'unknown_subject' : 'not_internal' };
}

/**
 * Resolves a verified Keycloak subject to an acceptance decision. Supplied by
 * the caller of {@link verifyLandfallToken}, which performs the I/O this
 * module deliberately does not.
 */
export type KeycloakOrgAuthorizer = (subject: string) => Promise<KeycloakOrgAcceptance>;

/**
 * The explicit "this surface cannot answer question 2" authorizer.
 *
 * Used by surfaces that have no database handle and therefore cannot resolve a
 * Keycloak subject to an organization. Refusing is the only safe answer there,
 * and saying so in one named function keeps that a DECISION in the code rather
 * than an omission — `libs/auth`'s own `JwtAuthGuard` is the case in point.
 */
export const refuseAllKeycloakOrganizations: KeycloakOrgAuthorizer = async () => ({
  accept: false,
  reason: 'not_internal',
});

/** Thrown by the verifier when {@link KeycloakOrgAuthorizer} refuses. */
export class KeycloakOrganizationRefused extends Error {
  constructor(public readonly reason: KeycloakRefusalReason) {
    // The message reaches the debug log and the audit record, never the caller:
    // every authentication failure returns the same uniform body (FR-029).
    super(`keycloak credential is not accepted for this organization (${reason})`);
    this.name = 'KeycloakOrganizationRefused';
  }
}
