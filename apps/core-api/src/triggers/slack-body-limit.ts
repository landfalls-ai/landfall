// slack-body-limit.ts — the byte cap that actually binds on the public Slack
// interactivity route (Landfall Edge US8, T199).
//
// SAME DEFECT CLASS AS #855, PRE-EMPTED RATHER THAN FOUND. `POST
// /triggers/slack/:slug` is public and unauthenticated until its guard runs.
// Without a route-scoped parser it would inherit the global
// `app.useBodyParser('urlencoded', ...)` Nest registers by default — and a Nest
// guard cannot un-buffer bytes Express already read, so the guard's own check
// could only ever refuse memory it had already spent. That is task #237's
// finding and issue #855's, arriving on a third route.
//
// ⚠️ AND IT ARRIVES BY A DOOR THE EXISTING MATCHERS DO NOT COVER. Every public
// webhook route before this one posts `application/json`, so
// `jsonWebhookRequestMatcher` was the whole story. Slack interactivity posts
// `application/x-www-form-urlencoded` with the entire event as a JSON string in
// a single `payload` field, which no JSON matcher claims — hence
// `formWebhookRequestMatcher`, and hence a parser registered as `urlencoded`
// rather than `json`.

import type { IncomingMessage } from 'node:http';
import { formWebhookRequestMatcher } from './webhook-body-limit';

/**
 * The cap, as `body-parser` spells it.
 *
 * WHY 512 KB, THE SAME AS EVERY OTHER PUBLIC WEBHOOK ROUTE. A Slack
 * interactivity payload is a few KB at most — one `block_actions` envelope with
 * the originating message inlined. It COULD take a far tighter bound than the
 * others, and it deliberately does not: a cap is an availability decision as
 * much as a memory one, no measured distribution of real interactivity payload
 * sizes exists to size it against, and a 413 on a genuine click is a vote that
 * silently never happened. 512 KB is orders of magnitude above any realistic
 * payload, matches the bound the other public webhook routes document, and
 * still closes the actual finding (12 MB → 512 KB). Tightening it later is a
 * one-line change backed by real data; loosening it after a customer has hit it
 * is an incident.
 */
export const SLACK_WEBHOOK_BODY_LIMIT = '512kb';

/**
 * `/triggers/slack/<slug>`, and nothing else. Anchored at both ends for the
 * same reason `PD_WEBHOOK_PATH` is: so no unrelated route inherits a cap it was
 * never designed for, and no path merely containing this one escapes it.
 *
 * The route takes a `:slug` segment (unlike Opsgenie's) because the tenant
 * cannot be resolved any other way here: a Slack app has ONE Request URL, the
 * customer configures it in their OWN Slack app, and the signing secret the
 * delivery is checked against is per-tenant. The slug selects which secret to
 * check; the signature is the proof — the identical division of labour
 * `PagerDutySignatureGuard` step 4 spells out.
 */
const SLACK_WEBHOOK_PATH = /^\/triggers\/slack\/[^/]+\/?$/;

/**
 * True when this request is a Slack interactivity delivery the strict parser
 * should handle.
 *
 * A delivery that is not form-encoded is left exactly as it was: no parser
 * claims it here, and the guard refuses it having read no body through this
 * path. Adding this cap changes how much memory a refusal costs, never how a
 * request is refused.
 */
export const isSlackInteractivityRequest: (request: IncomingMessage) => boolean =
  formWebhookRequestMatcher(SLACK_WEBHOOK_PATH);
