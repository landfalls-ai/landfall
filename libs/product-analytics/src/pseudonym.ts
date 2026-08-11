// pseudonym.ts — THE one derivation of the usage-analytics person identifier.
//
// Feature 102 (research R3). This logic previously lived inline in
// `apps/core-api/src/onboarding/me.service.ts`, which was the only place that
// needed it: the browser received the value on `GET /me` and identified with
// it. Feature 102 gives core-api a second caller (the server-side emitter), and
// two independent copies of a hash derivation is a specific, silent failure:
// if the prefix, the slice length, or the message string diverged by one
// character, the SAME human would appear in analytics as two different people,
// and every funnel spanning a browser event and a server event would break
// without anything erroring.
//
// So it lives here, once, and both callers import it.

import { createHmac } from 'node:crypto';

/**
 * `lf_<first 16 hex chars of HMAC-SHA256(salt, 'user:'+userId)>` — stable for
 * the life of the account (and of the salt), irreversible without the salt
 * (which never leaves the server).
 *
 * Returns `undefined` when no salt is configured. That is not an error path:
 * `ANALYTICS_ID_SALT` is optional and unset in local development and in the
 * test suite, and callers are required to omit the identifier entirely rather
 * than substitute a placeholder — a shared placeholder would merge every
 * developer into one analytics person.
 */
export function derivePseudonym(salt: string | undefined, userId: string): string | undefined {
  if (!salt) return undefined;
  const digest = createHmac('sha256', salt).update(`user:${userId}`).digest('hex');
  return `lf_${digest.slice(0, 16)}`;
}
