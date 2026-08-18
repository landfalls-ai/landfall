// github-body-limit.ts — the byte cap that actually binds on the public
// GitHub webhook route (feature 20260818, mirrors `pagerduty-body-limit.ts`
// exactly — see that file for why a route-scoped parser registered ahead of
// the global one is the fix, not a new parser).

import { jsonWebhookRequestMatcher } from './webhook-body-limit';

/**
 * The cap, as `body-parser` spells it. MUST stay in step with
 * `MAX_BODY_BYTES` in `github-webhook-signature.guard.ts`. GitHub webhook
 * payloads are typically well under 1 MB; 1 MB leaves headroom for a PR event
 * carrying a long description while keeping the pre-authentication memory
 * cost bounded (larger than PagerDuty's 512 KB — GitHub's payloads run
 * somewhat bigger, e.g. `pull_request` events embed the full PR body).
 */
export const GITHUB_WEBHOOK_BODY_LIMIT = '1mb';

/**
 * `/triggers/github`, and nothing else — no `:slug` segment, because a
 * GitHub App has exactly one webhook URL platform-wide (research D8(a)).
 * Anchored at both ends for the same reason `pagerduty-body-limit.ts`
 * anchors its own pattern.
 */
const GITHUB_WEBHOOK_PATH = /^\/triggers\/github\/?$/;

/** True when this request is a GitHub webhook delivery the strict parser should handle. */
export const isGithubWebhookRequest: (request: import('node:http').IncomingMessage) => boolean =
  jsonWebhookRequestMatcher(GITHUB_WEBHOOK_PATH);
