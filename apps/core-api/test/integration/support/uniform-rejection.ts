// uniform-rejection.ts — the shared assertion behind FR-002 (task #418, story #208).
//
// `POST /triggers/pagerduty/:slug` and `POST /triggers/opsgenie` are PUBLIC and
// can create an incident. Their guards refuse for several different reasons —
// wrong secret, tampered signature, missing signature header, a secret that
// belongs to a different organization, a slug that resolves to nothing at all.
// The security property that matters is not that each of those is refused; it
// is that a caller CANNOT TELL THEM APART. The moment "unknown organization"
// and "known organization, wrong signature" differ by one byte, the endpoint
// stops being a webhook and becomes a customer-enumeration oracle: probe slugs,
// read off which organizations exist from the difference in the replies.
//
// That property is easy to write a test for and easy to write a WEAK test for.
// Asserting `expect(res.status).toBe(401)` three times passes just as happily
// when the three bodies say "unknown org", "bad signature" and "no secret
// configured" — three different answers, all of them 401, an oracle the whole
// time. So the comparison has to be BETWEEN the responses, not between each
// response and a constant. That is what this helper is: it takes the set of
// responses produced by every distinct rejection cause and fails unless they
// are indistinguishable to whoever is holding them.
//
// Three deliberate strictnesses, each of which exists because the obvious
// lenient version silently passes on a real regression:
//
//   1. AT LEAST TWO RESPONSES ARE REQUIRED. "Are these the same?" asked of one
//      response is vacuously true. A suite that drifted down to passing a
//      single response would keep reporting green while proving nothing, so
//      that case throws rather than passes.
//
//   2. EVERY STATUS MUST BE A 4xx. A guard that regressed into ACCEPTING all
//      three bad-auth requests produces three uniform `202`s — perfectly
//      indistinguishable, and the endpoint is now unauthenticated. Uniformity
//      alone is not the contract; uniform *refusal* is. 5xx is excluded too:
//      every rejection class in contracts/ingest-hardening.md is a 4xx, and a
//      uniform 500 means something crashed rather than refused.
//
//   3. THE RAW BODY TEXT IS COMPARED, not just the parsed body. Two responses
//      can parse to the same object and still ship different bytes — different
//      key order, different whitespace — which is a difference an attacker can
//      read even though `toEqual` cannot. When every response carries its raw
//      text, that is what gets compared; the parsed body is compared as well so
//      a response set that only exposes `body` is still covered.
//
// There is deliberately NO option to exempt a "volatile" field from the
// comparison. Such an option would be used the first time a response carried a
// request id, and from then on the helper would be attesting to a property it
// no longer checked. If a rejection body ever needs to vary, that is a change
// to the contract and belongs in a conversation, not in a parameter here.
//
// Framework-agnostic on purpose: it throws a plain `Error` rather than calling
// `expect`, so it can be exercised in a unit spec with no HTTP server, no jest
// matchers and no container (this task's third acceptance criterion). Any test
// runner reports a thrown error as a failure.

import { isDeepStrictEqual } from 'node:util';

/**
 * The part of an HTTP response this assertion reads.
 *
 * Structural rather than an import of supertest's `Response` so that a plain
 * object literal satisfies it — that is what makes the helper unit-testable
 * without a server. A real supertest `Response` satisfies it as-is.
 */
export interface RejectionResponse {
  status: number;
  /** Parsed body, when the runner parsed one (supertest's `.body`). */
  body?: unknown;
  /** Raw response text, when available (supertest's `.text`). */
  text?: string;
}

export interface UniformRejectionOptions {
  /**
   * Human labels for each response, positionally aligned with `responses`
   * (e.g. `['wrong secret', 'tampered signature', 'missing header']`). Used
   * only to make the failure message name the causes instead of indexes —
   * "which response(s) differed and how" is the whole value of the message
   * when this fires months from now.
   */
  labels?: string[];
  /**
   * When given, every response must also carry exactly this status. Uniformity
   * is checked regardless; this pins WHICH status they must agree on, for a
   * suite that wants "all three are 401" rather than "all three match".
   */
  expectedStatus?: number;
}

/** Label for a response, falling back to its position. */
function labelFor(index: number, labels?: string[]): string {
  const label = labels?.[index];
  return label ? `#${index} (${label})` : `#${index}`;
}

/** Readable rendering of a body for the failure message. */
function render(value: unknown): string {
  if (value === undefined) return '<absent>';
  if (typeof value === 'string') return JSON.stringify(value);
  try {
    return JSON.stringify(value);
  } catch {
    // A body with a circular reference cannot be an HTTP payload, but the
    // failure message must not itself throw and hide the real difference.
    return String(value);
  }
}

/**
 * Fail unless every supplied response is indistinguishable from the others in
 * status code and body — the FR-002 invariant that no rejection reason acts as
 * an oracle for another.
 *
 * Pass one response per distinct rejection CAUSE. Comparison is against the
 * first response, which the message names as the reference.
 *
 * @throws Error with a message naming each differing response and the field it
 *   differed on. Never returns a boolean: a silently-ignored `false` is exactly
 *   the outcome this assertion exists to prevent.
 */
export function assertUniformRejection(
  responses: RejectionResponse[],
  options: UniformRejectionOptions = {},
): void {
  const { labels, expectedStatus } = options;

  if (!Array.isArray(responses)) {
    throw new Error('assertUniformRejection: expected an array of responses.');
  }

  // Vacuous truth is the enemy here — see strictness (1) in the header.
  if (responses.length < 2) {
    throw new Error(
      `assertUniformRejection: needs at least 2 responses to compare, received ${responses.length}. ` +
        'Comparing a single response proves nothing — pass one response per distinct rejection cause.',
    );
  }

  responses.forEach((response, index) => {
    if (!response || typeof response.status !== 'number') {
      throw new Error(
        `assertUniformRejection: response ${labelFor(index, labels)} has no numeric \`status\`.`,
      );
    }
  });

  // Strictness (2): uniform ACCEPTANCE is not the contract being tested.
  const notRejections = responses
    .map((response, index) => ({ response, index }))
    .filter(({ response }) => response.status < 400 || response.status >= 500);
  if (notRejections.length > 0) {
    throw new Error(
      'assertUniformRejection: every response must be a 4xx rejection, but ' +
        notRejections
          .map(({ response, index }) => `${labelFor(index, labels)} returned ${response.status}`)
          .join(', ') +
        '. A uniform non-rejection means the endpoint accepted input it should have refused ' +
        '(or crashed), which uniformity alone would otherwise hide.',
    );
  }

  if (expectedStatus !== undefined) {
    const wrongStatus = responses
      .map((response, index) => ({ response, index }))
      .filter(({ response }) => response.status !== expectedStatus);
    if (wrongStatus.length > 0) {
      throw new Error(
        `assertUniformRejection: expected every response to return ${expectedStatus}, but ` +
          wrongStatus
            .map(({ response, index }) => `${labelFor(index, labels)} returned ${response.status}`)
            .join(', ') +
          '.',
      );
    }
  }

  const [reference] = responses;
  const referenceLabel = labelFor(0, labels);
  const differences: string[] = [];

  for (let index = 1; index < responses.length; index += 1) {
    const response = responses[index];
    const label = labelFor(index, labels);

    if (response.status !== reference.status) {
      differences.push(
        `  ${label} status ${response.status} ≠ ${referenceLabel} status ${reference.status}`,
      );
    }

    // Strictness (3): raw bytes, when both responses expose them. Compared only
    // when BOTH carry text, so a hand-built fixture that supplies just `body`
    // is not failed for a field it never claimed to have.
    if (typeof response.text === 'string' && typeof reference.text === 'string') {
      if (response.text !== reference.text) {
        differences.push(
          `  ${label} body text ${render(response.text)} ≠ ${referenceLabel} body text ${render(reference.text)}`,
        );
      }
    }

    if (!isDeepStrictEqual(response.body, reference.body)) {
      differences.push(
        `  ${label} body ${render(response.body)} ≠ ${referenceLabel} body ${render(reference.body)}`,
      );
    }
  }

  if (differences.length > 0) {
    throw new Error(
      `assertUniformRejection: ${differences.length} difference(s) across ${responses.length} rejection responses — ` +
        'each one is an oracle telling a caller which check failed (FR-002).\n' +
        differences.join('\n'),
    );
  }
}
