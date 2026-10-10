// disposable-domains.ts: email domains that exist to receive one message and be thrown away, and that a bot
// registering accounts in bulk reaches for first.
//
// The list itself is a vendored copy of a maintained, CC0 licensed open source list (see
// disposable-domains.data.ts for the source, license and date). It replaced a hand written list of about 70
// domains (review S9 of PR #2354). An operator adds a domain with SIGNUP_BLOCKED_EMAIL_DOMAINS, no deploy of
// this list needed. A domain matches itself and every subdomain of itself.
import { DISPOSABLE_EMAIL_DOMAIN_LIST } from './disposable-domains.data';

export const DISPOSABLE_EMAIL_DOMAINS: readonly string[] = DISPOSABLE_EMAIL_DOMAIN_LIST;

const BUILT_IN = new Set(DISPOSABLE_EMAIL_DOMAINS);

/** The part after the last @, lowercased, or null when there is none. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return null;
  return email.slice(at + 1).trim().toLowerCase();
}

/** True when the address is on a disposable domain, or on one the operator added. */
export function isBlockedEmailDomain(email: string, extraDomains: readonly string[] = []): boolean {
  const domain = emailDomain(email);
  if (!domain) return false;
  const extra = new Set(extraDomains.map((d) => d.toLowerCase()));
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i += 1) {
    const candidate = parts.slice(i).join('.');
    if (BUILT_IN.has(candidate) || extra.has(candidate)) return true;
  }
  return false;
}
