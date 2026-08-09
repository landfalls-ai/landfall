// opsgenie-body-limit.ts — the byte cap that actually binds on the public
// Opsgenie webhook route (issue #855, found by #432/T016).
//
// THE DEFECT THIS CLOSES. `POST /triggers/opsgenie` (story #207) is public and
// unauthenticated. Until this file existed it had NO byte cap of any kind before
// its guard ran: `isPagerDutyWebhookRequest` is anchored to
// `/triggers/pagerduty/<slug>`, so an Opsgenie delivery fell through to the
// global `app.useBodyParser('json', { limit: '12mb' })` and an unauthenticated
// caller could make core-api buffer up to 12 MB of heap per request before
// `OpsgenieWebhookGuard` looked at a single header.
//
// Neither of the two things that LOOK protective bounds the bytes, because
// Express body parsers are middleware and run before any Nest guard:
//
//   * the route's `@Throttle({ limit: 60, ttl: 60_000 })` is a guard — it runs
//     after buffering, and bounds RATE rather than per-request SIZE;
//   * `MAX_SECRET_HEADER_LENGTH = 4096` in the guard caps the HEADER, not the
//     body.
//
// This is task #237's finding reappearing on the sibling route, exactly as
// `pagerduty-body-limit.ts`'s own header predicted it could: feature 040's SNS
// guard is safe only because SNS posts `text/plain`, which no JSON parser
// claims. PagerDuty posts `application/json` and needed the fix. Opsgenie posts
// `application/json` too.

import type { IncomingMessage } from 'node:http';
import { jsonWebhookRequestMatcher } from './webhook-body-limit';

/**
 * The cap, as `body-parser` spells it.
 *
 * WHY 512 KB, THE SAME AS THE OTHER TWO PUBLIC WEBHOOK ROUTES. #855 notes,
 * correctly, that this route COULD take a tighter bound than PagerDuty's:
 * `PagerDutySignatureGuard` must hash the exact signed bytes and so genuinely
 * needs them, whereas `OpsgenieWebhookGuard` authenticates on a header and reads
 * no body bytes at all — nothing here imposes a lower bound of its own.
 *
 * It is deliberately NOT tightened in this change. A cap is a availability
 * decision as much as a memory one: too low and a legitimate alert carrying a
 * long description, many tags, `details` and `extraProperties` is refused with a
 * 413 that looks, from Opsgenie's side, like Landfall being broken. No measured
 * distribution of real Opsgenie action-webhook payload sizes exists to size it
 * against, and inventing a smaller number from a guess would trade a bounded,
 * documented memory cost for an unbounded, undiagnosable delivery failure.
 * 512 KB is orders of magnitude above any realistic payload, matches the bound
 * the other two public webhook routes already document, and closes the actual
 * finding (12 MB → 512 KB). Tightening it later is a one-line change backed by
 * real data; loosening it after a customer has hit it is an incident.
 */
export const OG_WEBHOOK_BODY_LIMIT = '512kb';

/**
 * `/triggers/opsgenie`, and nothing else. Anchored at both ends for the same
 * reason `PD_WEBHOOK_PATH` is: so that no unrelated route inherits a cap it was
 * never designed for, and no path merely containing this one escapes it.
 *
 * The route takes no path parameter (the tenant is resolved from the secret
 * header, never from the untrusted URL), so unlike the PagerDuty pattern there
 * is no `<slug>` segment here — only an optional trailing slash.
 */
const OG_WEBHOOK_PATH = /^\/triggers\/opsgenie\/?$/;

/**
 * True when this request is an Opsgenie webhook delivery the strict parser
 * should handle.
 *
 * A delivery that is not `application/json` is left exactly as it was: no parser
 * claims it, and the guard refuses it on the header check having read no body.
 * Adding this cap changes how much memory a refusal costs, never how a request
 * is refused — which is what keeps story #207's uniform-rejection contract
 * (FR-003) intact.
 */
export const isOpsgenieWebhookRequest: (request: IncomingMessage) => boolean =
  jsonWebhookRequestMatcher(OG_WEBHOOK_PATH);
