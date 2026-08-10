// uniform-rejection.spec.ts — task #418, story #208.
//
// This helper is itself a test assertion, so the thing worth proving about it
// is not that it passes on identical responses (it would be hard to write one
// that didn't) but that it FAILS on every difference an attacker could read.
// A uniform-rejection assertion that quietly passes is worse than no assertion:
// the suite reports the oracle is closed while it is open.
//
// Exercised entirely on object literals — no HTTP server, no container, no
// supertest — which is this task's third acceptance criterion and the reason
// the helper takes a structural type and throws a plain `Error`.

import { assertUniformRejection } from './uniform-rejection';

/** The real uniform 401 body from `pagerduty-signature.guard.ts`. */
const UNAUTHORIZED = { error: 'unauthorized' };

function res(status: number, body: unknown, text?: string) {
  return text === undefined ? { status, body } : { status, body, text };
}

describe('assertUniformRejection — passes only when responses are indistinguishable', () => {
  it('accepts the three distinct invalid-auth causes when all three are byte-identical', () => {
    // Wrong secret / tampered signature / missing header — the US1 case.
    expect(() =>
      assertUniformRejection(
        [
          res(401, UNAUTHORIZED, '{"error":"unauthorized"}'),
          res(401, { error: 'unauthorized' }, '{"error":"unauthorized"}'),
          res(401, { error: 'unauthorized' }, '{"error":"unauthorized"}'),
        ],
        { labels: ['wrong secret', 'tampered signature', 'missing header'] },
      ),
    ).not.toThrow();
  });

  it('accepts responses that expose only a parsed body', () => {
    expect(() =>
      assertUniformRejection([res(422, { error: 'unprocessable' }), res(422, { error: 'unprocessable' })]),
    ).not.toThrow();
  });

  it('accepts empty bodies, and undefined and absent bodies alike', () => {
    expect(() => assertUniformRejection([res(401, {}, ''), res(401, {}, '')])).not.toThrow();
    expect(() => assertUniformRejection([{ status: 401 }, { status: 401 }])).not.toThrow();
  });
});

describe('assertUniformRejection — the differences it must never let through', () => {
  it('FAILS when one body names its reason and another does not', () => {
    // The canonical oracle: "unknown organization" vs "bad signature".
    expect(() =>
      assertUniformRejection(
        [res(401, { error: 'unauthorized' }), res(401, { error: 'unknown_organization' })],
        { labels: ['wrong signature', 'unknown slug'] },
      ),
    ).toThrow(/unknown_organization/);
  });

  it('FAILS when statuses differ, even though both are rejections', () => {
    expect(() =>
      assertUniformRejection([res(401, UNAUTHORIZED), res(403, UNAUTHORIZED)]),
    ).toThrow(/status 403 ≠ .*status 401/);
  });

  it('FAILS on raw-byte differences that parse to the same object', () => {
    // Same parsed body, different key order on the wire. `toEqual` cannot see
    // this; a caller diffing response bytes can.
    expect(() =>
      assertUniformRejection([
        res(401, { error: 'unauthorized', code: 1 }, '{"error":"unauthorized","code":1}'),
        res(401, { code: 1, error: 'unauthorized' }, '{"code":1,"error":"unauthorized"}'),
      ]),
    ).toThrow(/body text/);
  });

  it('FAILS on a nested difference, not just a top-level one', () => {
    expect(() =>
      assertUniformRejection([
        res(400, { error: 'bad_request', detail: { field: 'signature' } }),
        res(400, { error: 'bad_request', detail: { field: 'body' } }),
      ]),
    ).toThrow(/detail/);
  });

  it('names every differing response, not merely the first', () => {
    let message = '';
    try {
      assertUniformRejection(
        [res(401, { error: 'a' }), res(401, { error: 'b' }), res(401, { error: 'c' })],
        { labels: ['first', 'second', 'third'] },
      );
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('second');
    expect(message).toContain('third');
    expect(message).toContain('2 difference(s)');
  });
});

describe('assertUniformRejection — refuses to pass vacuously', () => {
  it('FAILS on a single response, which is trivially "uniform"', () => {
    expect(() => assertUniformRejection([res(401, UNAUTHORIZED)])).toThrow(/at least 2 responses/);
    expect(() => assertUniformRejection([])).toThrow(/at least 2 responses/);
  });

  it('FAILS when the endpoint uniformly ACCEPTED what it should have refused', () => {
    // A guard regressed into letting every bad-auth request through: three
    // perfectly indistinguishable 202s, and the route is now unauthenticated.
    expect(() =>
      assertUniformRejection([res(202, { accepted: true }), res(202, { accepted: true })], {
        labels: ['wrong secret', 'missing header'],
      }),
    ).toThrow(/must be a 4xx rejection/);
  });

  it('FAILS on a uniform 5xx — a crash is not a fail-closed refusal', () => {
    expect(() => assertUniformRejection([res(500, {}), res(500, {})])).toThrow(
      /must be a 4xx rejection/,
    );
  });

  it('FAILS on a malformed response object rather than skipping it', () => {
    expect(() =>
      assertUniformRejection([res(401, UNAUTHORIZED), { body: UNAUTHORIZED } as never]),
    ).toThrow(/no numeric `status`/);
    expect(() => assertUniformRejection(undefined as never)).toThrow(/expected an array/);
  });
});

describe('assertUniformRejection — expectedStatus pins which status they agree on', () => {
  it('passes when every response carries the expected status', () => {
    expect(() =>
      assertUniformRejection([res(401, UNAUTHORIZED), res(401, UNAUTHORIZED)], {
        expectedStatus: 401,
      }),
    ).not.toThrow();
  });

  it('FAILS when they agree with each other but on the wrong status', () => {
    expect(() =>
      assertUniformRejection([res(400, { error: 'bad_request' }), res(400, { error: 'bad_request' })], {
        expectedStatus: 401,
        labels: ['wrong secret', 'missing header'],
      }),
    ).toThrow(/expected every response to return 401/);
  });
});
