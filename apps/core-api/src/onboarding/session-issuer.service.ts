import { Injectable } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import type { AuthMethod } from '@landfall/auth';
import { SignJWT } from 'jose';
import { LANDFALL_SESSION_ISSUER } from './session-auth.guard';

/** Native Landfall session JWTs are short-lived. */
const SESSION_TTL = '1h';

/**
 * Feature 043 additions to the session (contracts/auth-flows.md §4).
 *
 * The relying-party design's revocation delay is bounded by the 1-hour session
 * lifetime, and `sgen` is what makes an organization-wide revocation immediate
 * without a session-table scan.
 */
export interface SessionClaims {
  /** How this person authenticated. Enables `ssoRequired` enforcement (FR-020). */
  amr?: AuthMethod;
  /**
   * THE ORGANIZATION PIN. **Mandatory** when `amr === 'tenant_oidc'`;
   * single-valued. Absent for a native session, which may legitimately span
   * every organization the person belongs to.
   */
  tid?: string;
  /** `Organization.sessionGeneration` at issue time (FR-044). */
  sgen?: number;
}

/**
 * Issues native Landfall session JWTs (HS256, `LANDFALL_SESSION_ISSUER`),
 * verified by the unchanged `SessionAuthGuard`. Shared by every credential
 * path that ends in "sign this caller into their account" — magic-link
 * verify, password login/register, password-reset confirm, and (feature 043)
 * the tenant-OIDC callback and the CLI handoff — so the session shape stays
 * byte-identical regardless of which credential proved the user (037
 * research.md Decision 4).
 */
@Injectable()
export class SessionIssuer {
  constructor(private readonly config: AppConfigService) {}

  async signSession(sub: string, email: string, claims: SessionClaims = {}): Promise<string> {
    const secret = new TextEncoder().encode(this.config.authSessionSecret);
    // FR-019, asserted at MINT time as well as at verify time. A tenant-OIDC
    // session without a pin would be an unpinned session spanning every org the
    // person belongs to — a privilege widening, not a missing field.
    if (claims.amr === 'tenant_oidc' && !claims.tid) {
      throw new Error('a tenant-oidc session must carry its organization pin');
    }
    return new SignJWT({
      email,
      ...(claims.amr ? { amr: claims.amr } : {}),
      ...(claims.tid ? { tid: claims.tid } : {}),
      ...(claims.sgen !== undefined ? { sgen: claims.sgen } : {}),
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setIssuedAt()
      .setExpirationTime(SESSION_TTL)
      .sign(secret);
  }
}
