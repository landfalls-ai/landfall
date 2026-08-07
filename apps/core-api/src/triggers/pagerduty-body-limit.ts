// pagerduty-body-limit.ts — the byte cap that actually binds on the public
// PagerDuty webhook route (task #237).
//
// WHY THIS FILE EXISTS AT ALL. `PagerDutySignatureGuard` documents a 512 KB
// pre-authentication memory bound, and its own `readRawBody()` enforces one —
// but a Nest guard runs LONG after Express has already parsed the request. The
// global `app.useBodyParser('json', { limit: '12mb' })` in `main.ts` (raised for
// feature 025's near-cap artifact uploads) buffers up to 12 MB into
// `req.rawBody`/`req.body` before any guard is consulted, so the guard could
// only ever refuse bytes it had already paid for. The real bound on an
// unauthenticated request was 12 MB, not 512 KB.
//
// Feature 040's SNS guard, which this endpoint's guard was modelled on, does not
// have the problem: SNS posts `Content-Type: text/plain`, which the global JSON
// parser never touches, so that guard's own stream read is the only buffering
// that happens. PagerDuty Webhooks v3 posts `application/json`. Same code,
// different content type, different outcome — which is exactly the kind of thing
// that is invisible until someone writes it down.
//
// THE FIX IS ORDERING, NOT A NEW PARSER. A second JSON body parser is registered
// AHEAD of the global one, matching only this route, with the cap the guard
// claims. `body-parser` rejects an oversized `Content-Length` before reading the
// stream at all and aborts a chunked body once it passes the cap, so a 10 MB
// forgery costs ~nothing instead of 10 MB of heap. When it does handle a request
// it marks the body as parsed, so the global 12 MB parser then skips it; every
// other route on the service is completely unaffected.

import type { IncomingMessage } from 'node:http';

/**
 * The cap, as `body-parser` spells it. MUST stay in step with
 * `MAX_BODY_BYTES` in `pagerduty-signature.guard.ts` — the guard's check is the
 * backstop for a body no parser handled, this one is the bound that binds first.
 */
export const PD_WEBHOOK_BODY_LIMIT = '512kb';

/**
 * `/triggers/pagerduty/<slug>`, and nothing else. Anchored at both ends so a
 * path that merely CONTAINS the route (`/x/triggers/pagerduty/y/z`) does not
 * pick up a cap meant for one endpoint — and, far more importantly, so no other
 * route silently inherits a 512 KB limit it was never designed for.
 */
const PD_WEBHOOK_PATH = /^\/triggers\/pagerduty\/[^/?#]+\/?$/;

/** `application/json`, with or without parameters — what the global parser matches. */
const JSON_CONTENT_TYPE = /^application\/json\s*(?:;|$)/i;

/**
 * True when this request is a PagerDuty webhook delivery the strict parser
 * should handle.
 *
 * The content-type test is deliberate rather than incidental: a delivery that is
 * NOT `application/json` must fall through to exactly the path it took before
 * this file existed (no parser touches it, the guard's own capped stream read
 * handles it), so that adding a limit cannot change how any request is refused —
 * only how much memory refusing it costs.
 */
export function isPagerDutyWebhookRequest(request: IncomingMessage): boolean {
  if (request.method !== 'POST') {
    return false;
  }
  const url = request.url ?? '';
  const path = url.split('?')[0].split('#')[0];
  if (!PD_WEBHOOK_PATH.test(path)) {
    return false;
  }
  const contentType = request.headers?.['content-type'];
  return typeof contentType === 'string' && JSON_CONTENT_TYPE.test(contentType);
}
