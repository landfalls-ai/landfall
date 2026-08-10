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
    return typeof contentType === 'string' && JSON_CONTENT_TYPE.test(contentType);
  };
}
