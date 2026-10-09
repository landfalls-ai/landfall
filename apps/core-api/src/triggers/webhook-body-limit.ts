// webhook-body-limit.ts — the one place that decides "is this request a JSON
// POST to <this public webhook route>?", shared by every route-scoped body
// parser registered in `main.ts` (issue #855).
//
// WHY THIS FILE EXISTS. `pagerduty-body-limit.ts` (task #237) established the
// pattern: a public, unauthenticated webhook route gets its own strict JSON
// parser registered AHEAD of the global 12 MB one, because a Nest guard runs
// long after Express has already buffered the body and so can only ever refuse
// bytes it has already paid for. Story #207 then added a SECOND public webhook
// route, `POST /triggers/opsgenie`, which inherited the global 12 MB parser —
// the same defect, on the sibling route, found by #432 and filed as #855.
//
// The matching logic is identical for both routes and is the part that is easy
// to get subtly wrong (anchoring, query/fragment stripping, content-type
// parameters), so it lives here once rather than being copied per route. What
// stays per route is the thing that genuinely differs and deserves its own
// documented reasoning: the path pattern and the cap. See
// `pagerduty-body-limit.ts` and `opsgenie-body-limit.ts`.

import type { IncomingMessage } from 'node:http';

/**
 * `application/json`, with or without parameters — what the global parser
 * matches, and therefore exactly the set of requests a route-scoped parser has
 * to claim first in order to bind before it.
 */
const JSON_CONTENT_TYPE = /^application\/json\s*(?:;|$)/i;

/**
 * `application/x-www-form-urlencoded`, with or without parameters.
 *
 * WHY A SECOND CONTENT TYPE EXISTS HERE AT ALL (Landfall Edge US8/T199). Every
 * public webhook route before this one posted JSON, so
 * {@link jsonWebhookRequestMatcher} was the whole story. Slack's INTERACTIVITY
 * deliveries do not: they are form-encoded, with the entire event as a JSON
 * string in a single `payload` field. A JSON-only matcher does not claim them,
 * so a Slack delivery would fall through to the global 12 MB parser — the exact
 * defect issue #855 found on the Opsgenie route, arriving again by a different
 * door.
 */
const FORM_CONTENT_TYPE = /^application\/x-www-form-urlencoded\s*(?:;|$)/i;

/**
 * Builds a `body-parser` `type` predicate matching a JSON POST to `path`.
 *
 * THE CONTENT-TYPE TEST IS DELIBERATE, NOT INCIDENTAL. A delivery that is not
 * `application/json` must fall through to exactly the path it took before any
 * of this existed (no parser touches it; the route's own guard handles the
 * stream if it reads one at all), so that adding a limit cannot change HOW any
 * request is refused — only how much memory refusing it costs.
 *
 * @param path anchored at BOTH ends by its author, so that a URL merely
 *   CONTAINING the route does not pick up a cap meant for one endpoint — and,
 *   far more importantly, so no unrelated route silently inherits a limit it
 *   was never designed for.
 */
export function jsonWebhookRequestMatcher(
  path: RegExp,
): (request: IncomingMessage) => boolean {
  return matcherFor(path, JSON_CONTENT_TYPE);
}

/**
 * Builds a `body-parser` `type` predicate matching a FORM-ENCODED POST to
 * `path` (Landfall Edge US8/T199) — {@link jsonWebhookRequestMatcher}'s sibling,
 * differing in exactly one thing: which content type it claims.
 *
 * ⚠️ THE PARSER THIS FEEDS MUST PRESERVE `req.rawBody`, AND THAT IS NOT AN
 * ASSUMPTION — it is checked. Slack's v0 signature is computed over the exact
 * request bytes, so a re-serialized form body fails every signature and the
 * route would refuse every genuine delivery while looking, from the outside,
 * like a signing-secret problem. Nest's `rawBody: true` installs a `verify` hook
 * on the parsers it registers, INCLUDING the ones registered through
 * `app.useBodyParser(...)`, so the bytes survive. `slack-body-limit.spec.ts`
 * and the inbound integration spec both assert it against a real request rather
 * than trusting this paragraph.
 */
export function formWebhookRequestMatcher(
  path: RegExp,
): (request: IncomingMessage) => boolean {
  return matcherFor(path, FORM_CONTENT_TYPE);
}

function matcherFor(
  path: RegExp,
  contentTypePattern: RegExp,
): (request: IncomingMessage) => boolean {
  return (request: IncomingMessage): boolean => {
    if (request.method !== 'POST') {
      return false;
    }
    const url = request.url ?? '';
    const pathname = url.split('?')[0].split('#')[0];
    if (!path.test(pathname)) {
      return false;
    }
    const contentType = request.headers?.['content-type'];
    return typeof contentType === 'string' && contentTypePattern.test(contentType);
  };
}
