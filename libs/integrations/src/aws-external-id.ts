// aws-external-id.ts — 604-aws-iam-onboarding (Story 1 / issue #605, research.md R3).
//
// The one place this feature mints the external id that binds one customer IAM
// role's trust to one Landfall connection (FR-001/FR-004): a fresh, high-entropy
// value generated server-side, before the administrator has created anything in
// AWS — never an administrator-invented string as the only option.
import { randomBytes } from 'node:crypto';

/**
 * 256 bits of entropy, base64url-encoded. Matches this codebase's own
 * established pattern for a server-generated secret meant to be displayed and
 * copy-pasted by a human (PKCE verifiers `oidc-client.factory.ts`, Edge device
 * codes `auth.ts`): `base64url` (not `hex`) gives a shorter representation for
 * the same entropy, with no escaping needed once it lands inside a generated
 * trust-policy JSON string. Comfortably exceeds AWS's own 8-character
 * `ExternalId` minimum.
 */
export function generateExternalId(): string {
  return randomBytes(32).toString('base64url');
}
