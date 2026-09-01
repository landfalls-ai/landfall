// slack-body-limit.spec.ts — the route-scoped parser matcher for the Slack
// interactivity route (Landfall Edge US8, T199).
//
// ⚠️ THE PROPERTY UNDER TEST IS A DIFFERENCE, NOT A SIMILARITY. Every other
// public webhook route in this repo posts `application/json`, so the existing
// `jsonWebhookRequestMatcher` covers them. Slack interactivity posts
// `application/x-www-form-urlencoded`. A JSON matcher does not claim it, and an
// unclaimed request falls through to the global parser — which is precisely the
// 12 MB-per-unauthenticated-request defect issue #855 found on the Opsgenie
// route. The failure is silent: the route works perfectly and simply has no cap.

import type { IncomingMessage } from 'node:http';
import { isOpsgenieWebhookRequest } from './opsgenie-body-limit';
import { SLACK_WEBHOOK_BODY_LIMIT, isSlackInteractivityRequest } from './slack-body-limit';
import { formWebhookRequestMatcher, jsonWebhookRequestMatcher } from './webhook-body-limit';

function req(
  url: string,
  contentType = 'application/x-www-form-urlencoded',
  method = 'POST',
): IncomingMessage {
  return { url, method, headers: { 'content-type': contentType } } as unknown as IncomingMessage;
}

describe('isSlackInteractivityRequest', () => {
  it('claims a form-encoded POST to /triggers/slack/<slug>', () => {
    expect(isSlackInteractivityRequest(req('/triggers/slack/acme'))).toBe(true);
    expect(isSlackInteractivityRequest(req('/triggers/slack/acme/'))).toBe(true);
    expect(isSlackInteractivityRequest(req('/triggers/slack/acme?x=1'))).toBe(true);
    expect(
      isSlackInteractivityRequest(req('/triggers/slack/acme', 'application/x-www-form-urlencoded; charset=utf-8')),
    ).toBe(true);
  });

  it('does NOT claim a JSON post to the same path', () => {
    // Left exactly as it was: no parser claims it here, and the guard refuses it
    // having read no body through this path. Adding a cap must change how much
    // memory a refusal costs, never how a request is refused.
    expect(isSlackInteractivityRequest(req('/triggers/slack/acme', 'application/json'))).toBe(false);
  });

  it('is anchored at BOTH ends, so no unrelated route inherits this cap', () => {
    expect(isSlackInteractivityRequest(req('/triggers/slack'))).toBe(false);
    expect(isSlackInteractivityRequest(req('/triggers/slack/acme/extra'))).toBe(false);
    expect(isSlackInteractivityRequest(req('/api/triggers/slack/acme'))).toBe(false);
    expect(isSlackInteractivityRequest(req('/triggers/slackish/acme'))).toBe(false);
  });

  it('only claims POSTs', () => {
    expect(isSlackInteractivityRequest(req('/triggers/slack/acme', 'application/x-www-form-urlencoded', 'GET'))).toBe(false);
  });

  it('does not overlap with any other route’s matcher', () => {
    // Express runs parsers in registration order and the FIRST to claim a
    // request marks it parsed. Two matchers claiming one request is how a route
    // silently gets the wrong cap.
    expect(isOpsgenieWebhookRequest(req('/triggers/slack/acme'))).toBe(false);
    expect(isSlackInteractivityRequest(req('/triggers/opsgenie', 'application/json'))).toBe(false);
  });

  it('matches the byte cap every other public webhook route documents', () => {
    expect(SLACK_WEBHOOK_BODY_LIMIT).toBe('512kb');
  });
});

describe('formWebhookRequestMatcher is the json matcher’s sibling', () => {
  const path = /^\/x\/?$/;
  it('differs in exactly one thing: which content type it claims', () => {
    const json = jsonWebhookRequestMatcher(path);
    const form = formWebhookRequestMatcher(path);
    expect(json(req('/x', 'application/json'))).toBe(true);
    expect(form(req('/x', 'application/json'))).toBe(false);
    expect(json(req('/x', 'application/x-www-form-urlencoded'))).toBe(false);
    expect(form(req('/x', 'application/x-www-form-urlencoded'))).toBe(true);
    // Everything else — method, anchoring, query/fragment stripping — is shared,
    // which is the point of extracting it rather than writing a second matcher.
    expect(form(req('/x', 'application/x-www-form-urlencoded', 'GET'))).toBe(false);
    expect(form(req('/x#frag', 'application/x-www-form-urlencoded'))).toBe(true);
  });
});
