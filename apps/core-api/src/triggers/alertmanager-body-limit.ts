// alertmanager-body-limit.ts — the byte cap for the public Alertmanager webhook route
// (20260824-otel-collector, US3), mirroring `opsgenie-body-limit.ts` exactly. `POST
// /triggers/alertmanager` is public and unauthenticated-until-the-guard-runs, and Express body
// parsers are middleware that run BEFORE any Nest guard — so without a route-scoped parser this
// route would inherit the global 12 MB limit, letting an unauthenticated caller make core-api
// buffer up to 12 MB of heap per request before `AlertmanagerWebhookGuard` looks at a single
// header.

import type { IncomingMessage } from 'node:http';
import { jsonWebhookRequestMatcher } from './webhook-body-limit';

/**
 * The cap, as `body-parser` spells it. Same 512 KB every other public webhook route in this
 * codebase uses (`opsgenie-body-limit.ts`'s own header explains the reasoning: orders of
 * magnitude above any realistic payload — an Alertmanager notification's `alerts[]` array is
 * bounded by `max_alerts` on the receiver config — with no measured distribution to size a
 * tighter bound against, and a too-tight cap is an availability decision that looks, from
 * Alertmanager's side, like Landfall being broken).
 */
export const AM_WEBHOOK_BODY_LIMIT = '512kb';

/**
 * `/triggers/alertmanager`, and nothing else. Anchored at both ends, same reasoning as
 * `OG_WEBHOOK_PATH`. No `:slug` segment (the secret itself resolves the organization).
 */
const AM_WEBHOOK_PATH = /^\/triggers\/alertmanager\/?$/;

/**
 * True when this request is an Alertmanager webhook delivery the strict parser should handle. A
 * delivery that is not `application/json` is left exactly as it was — Alertmanager always posts
 * JSON, but a request that somehow isn't is refused on the header check having read no body,
 * with no cap-related change to how it is refused.
 */
export const isAlertmanagerWebhookRequest: (request: IncomingMessage) => boolean =
  jsonWebhookRequestMatcher(AM_WEBHOOK_PATH);
