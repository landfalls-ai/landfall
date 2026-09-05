// buzz-body-limit.ts — the byte cap that binds on the public Buzz workflow
// webhook route `POST /triggers/buzz/:slug` (feature
// 20260905-104436-buzz-acp-integration, US4).
//
// Same defect class as issue #855 on the Opsgenie route, closed before it can
// exist here: the route is public and unauthenticated, Express body parsers
// run before any Nest guard, and without a route-scoped parser registered
// AHEAD of the global 12 MB one an unauthenticated caller could make core-api
// buffer 12 MB per request before `BuzzWebhookGuard` looked at a single
// header. See `pagerduty-body-limit.ts` / `opsgenie-body-limit.ts` for the
// full reasoning; only the two things that genuinely differ live here.
//
// WHY TWO MATCHERS. Buzz's workflow `call_webhook` action posts the `body` map
// the workflow author wrote; whether the runner serializes it as JSON or as a
// form is UNVERIFIED until the captured delivery lands (contracts/
// buzz-trigger-webhook.md, T072). Rather than guess, both content types get
// the same cap, so whichever one arrives is bounded — and a delivery in the
// other encoding can never fall through to the permissive global parser.

import type { IncomingMessage } from 'node:http';
import {
  formWebhookRequestMatcher,
  jsonWebhookRequestMatcher,
} from './webhook-body-limit';

/**
 * The cap, as `body-parser` spells it. 256 KiB: a Buzz message body plus a
 * handful of ids is a few kilobytes; this is two orders of magnitude of
 * headroom and half the 512 KB the pager routes allow, since no field here
 * can legitimately be large.
 */
export const BUZZ_WEBHOOK_BODY_LIMIT = '256kb';

/**
 * `/triggers/buzz/<slug>`, and nothing else. Anchored at both ends so no
 * unrelated route inherits this cap and no path merely containing it escapes.
 * The slug segment mirrors `PD_WEBHOOK_PATH`'s (letters, digits, `-`, `_`).
 */
const BUZZ_WEBHOOK_PATH = /^\/triggers\/buzz\/[A-Za-z0-9_-]+\/?$/;

/** True for an `application/json` POST to the Buzz webhook route. */
export const isBuzzWebhookJsonRequest: (request: IncomingMessage) => boolean =
  jsonWebhookRequestMatcher(BUZZ_WEBHOOK_PATH);

/** True for an `application/x-www-form-urlencoded` POST to the same route. */
export const isBuzzWebhookFormRequest: (request: IncomingMessage) => boolean =
  formWebhookRequestMatcher(BUZZ_WEBHOOK_PATH);
