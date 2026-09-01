// apps/core-api/test/fixtures/slack-interactivity — a LOCALLY REPLAYABLE,
// SIGNATURE-VALID Slack interactivity delivery (Landfall Edge US8, T193;
// spec.md FR-059, constitution v1.4.0 item 5).
//
// ⚠️ THIS HAD NO PRECEDENT TO COPY, WHICH IS WHY IT IS BUILT ALONGSIDE THE
// FEATURE RATHER THAN AFTER IT. There is no local Slack simulator in this
// repository and no recorded interactivity payload of any kind — the whole
// prior Slack surface is outbound. Without this, the only way to exercise the
// inbound path would be to point a real Slack app at a running Landfall, which
// is exactly the credential-bearing, un-repeatable testing constitution v1.4.0
// item 5 exists to prevent: the path would then be untestable between releases,
// and its first exercise would be a customer's.
//
// ⚠️ THE FIXTURE SIGNS, IT DOES NOT MOCK. A fixture that only carried a
// hard-coded signature string would exercise the REJECTION path forever — the
// half that already works — and would silently stop proving anything the moment
// the base string changed. This one computes a real `v0=` HMAC over the real
// serialized bytes with `computeSlackSignature`, THE function the guard's own
// verification is the inverse of, so a change to the base string on either side
// breaks the test rather than passing it.
//
// It also serializes the form body ONCE and hands back exactly those bytes.
// Signature verification is impossible without the exact bytes, and a test that
// re-serialized between signing and sending would fail for a reason that has
// nothing to do with what it is testing.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeSlackSignature, SLACK_SIGNATURE_HEADER, SLACK_TIMESTAMP_HEADER } from '@landfall/triggers';

/** The fixture payloads on disk, by name. */
export type SlackFixtureName = 'block-actions-vote';

/** One ready-to-replay delivery: the exact bytes, and the headers that sign them. */
export interface SignedSlackDelivery {
  /** The form-encoded body, verbatim — post THESE bytes, never a re-render. */
  body: string;
  headers: Record<string, string>;
  /** The parsed payload, for a test that wants to assert against what it sent. */
  payload: Record<string, unknown>;
}

/** Read one fixture payload and apply per-test overrides (a real proposal id, a
 * different action, another channel). Overrides are shallow-merged at the top
 * level and deep-replace `actions` wholesale, which is what a test wants: an
 * action array half from the fixture and half from a test is neither. */
export function slackFixture(
  name: SlackFixtureName,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const raw = readFileSync(join(__dirname, `${name}.json`), 'utf8');
  return { ...(JSON.parse(raw) as Record<string, unknown>), ...overrides };
}

/**
 * Sign one interactivity payload exactly as Slack would.
 *
 * @param secret the tenant's Slack app signing secret — the SAME value the
 *   guard resolves from the config store. A test that signed with one secret
 *   and configured another would be asserting the rejection path by accident.
 * @param nowMs the moment the delivery claims to be from. Defaults to now;
 *   pass an old value to exercise the replay window deliberately.
 */
export function signSlackDelivery(
  payload: Record<string, unknown>,
  secret: string,
  nowMs: number = Date.now(),
): SignedSlackDelivery {
  // Slack posts `payload=<url-encoded JSON>` as `application/x-www-form-urlencoded`.
  const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  const timestamp = String(Math.floor(nowMs / 1000));
  return {
    body,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      [SLACK_TIMESTAMP_HEADER]: timestamp,
      [SLACK_SIGNATURE_HEADER]: computeSlackSignature(secret, timestamp, body),
    },
    payload,
  };
}
