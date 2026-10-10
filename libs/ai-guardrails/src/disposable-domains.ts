// disposable-domains.ts: email domains that exist to receive one message and be thrown away, and
// that a bot registering accounts in bulk reaches for first.
//
// This is a short list of the long-standing, widely known services, not a complete feed: keeping a
// complete list current is a job for a maintained service, and a list this size catches the lazy bulk
// signup without risking a real customer. An operator adds more with SIGNUP_BLOCKED_EMAIL_DOMAINS, no
// deploy needed. A domain matches itself and every subdomain of itself.

export const DISPOSABLE_EMAIL_DOMAINS: readonly string[] = Object.freeze([
  '10minutemail.com',
  '10minutemail.net',
  '20minutemail.com',
  '33mail.com',
  'anonbox.net',
  'burnermail.io',
  'byom.de',
  'crazymailing.com',
  'dayrep.com',
  'discard.email',
  'discardmail.com',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'fakemail.net',
  'filzmail.com',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxbear.com',
  'inboxkitten.com',
  'jetable.org',
  'mail-temporaire.fr',
  'mailcatch.com',
  'maildrop.cc',
  'maildrop.cc',
  'mailforspam.com',
  'mailinator.com',
  'mailinator.net',
  'mailinator2.com',
  'mailnesia.com',
  'mailnull.com',
  'mailsac.com',
  'mintemail.com',
  'moakt.com',
  'mohmal.com',
  'mt2015.com',
  'mytemp.email',
  'nada.email',
  'noclickemail.com',
  'sharklasers.com',
  'spam4.me',
  'spamavert.com',
  'spambog.com',
  'spamgourmet.com',
  'spamherelots.com',
  'spamhole.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempinbox.com',
  'tempmail.com',
  'tempmail.net',
  'tempmailaddress.com',
  'tempmailo.com',
  'throwawaymail.com',
  'tmail.ws',
  'tmpmail.net',
  'tmpmail.org',
  'trash-mail.com',
  'trashmail.com',
  'trashmail.de',
  'trashmail.net',
  'wegwerfmail.de',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'zetmail.com',
]);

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
