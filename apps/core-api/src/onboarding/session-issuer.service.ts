import { Injectable } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { SignJWT } from 'jose';
import { LANDFALL_SESSION_ISSUER } from './session-auth.guard';

/** Native Landfall session JWTs are short-lived. */
const SESSION_TTL = '1h';

/**
 * Issues native Landfall session JWTs (HS256, `LANDFALL_SESSION_ISSUER`),
 * verified by the unchanged `SessionAuthGuard`. Shared by every credential
 * path that ends in "sign this caller into their account" — magic-link
 * verify, password login/register, and password-reset confirm — so the
 * session shape stays byte-identical regardless of which credential proved
 * the user (037 research.md Decision 4).
 */
@Injectable()
export class SessionIssuer {
  constructor(private readonly config: AppConfigService) {}

  async signSession(sub: string, email: string): Promise<string> {
    const secret = new TextEncoder().encode(this.config.authSessionSecret);
    return new SignJWT({ email })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setIssuedAt()
      .setExpirationTime(SESSION_TTL)
      .sign(secret);
  }
}
