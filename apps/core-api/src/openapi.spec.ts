// openapi.spec.ts — the OpenAPI document's gate (task #407).
//
// Mirrors `selfmon.module.spec.ts`: the valuable assertion about a default-OFF
// public surface is not "it works when on", it is "it is ABSENT when off, and
// absent for anything other than the exact string `'true'`". A flag that
// accidentally reads `'false'`, `'0'` or `'TRUE'` as enabled would publish a
// map of every route this service exposes to the public internet.

import {
  OPENAPI_DOCS_ENV,
  OPENAPI_DOCS_PATH,
  OPENAPI_OPSGENIE_SECRET_SCHEME,
  OPENAPI_TAG_TRIGGERS,
  openApiDocsEnabled,
  setupOpenApi,
} from './openapi';

describe('the OpenAPI document gate (task #407)', () => {
  it('is enabled ONLY by the exact string "true"', () => {
    expect(openApiDocsEnabled({ [OPENAPI_DOCS_ENV]: 'true' })).toBe(true);
  });

  it.each([
    ['unset', {}],
    ['empty', { [OPENAPI_DOCS_ENV]: '' }],
    ['false', { [OPENAPI_DOCS_ENV]: 'false' }],
    ['0', { [OPENAPI_DOCS_ENV]: '0' }],
    ['1', { [OPENAPI_DOCS_ENV]: '1' }],
    ['TRUE (wrong case)', { [OPENAPI_DOCS_ENV]: 'TRUE' }],
    ['yes', { [OPENAPI_DOCS_ENV]: 'yes' }],
    ['true with whitespace', { [OPENAPI_DOCS_ENV]: ' true ' }],
  ])('is disabled when %s', (_label, env) => {
    expect(openApiDocsEnabled(env as NodeJS.ProcessEnv)).toBe(false);
  });

  it('mounts NOTHING when disabled — no app method is touched at all', () => {
    // A bare object stands in for the application deliberately. If `setupOpenApi`
    // ever reads or calls anything on it while the flag is off, this throws
    // rather than quietly succeeding, which is a stronger claim than asserting
    // a particular method went uncalled.
    const app = new Proxy(
      {},
      {
        get(_target, property) {
          throw new Error(
            `setupOpenApi touched app.${String(property)} while disabled`,
          );
        },
      },
    );

    expect(
      setupOpenApi(app as never, { [OPENAPI_DOCS_ENV]: 'false' }),
    ).toBe(false);
  });

  it('exposes the constants the controller annotations reference', () => {
    // These are shared between `openapi.ts` and the decorators on
    // `OpsgenieWebhookController`. A rename on one side that missed the other
    // would produce a document whose security scheme resolves to nothing —
    // valid OpenAPI, silently wrong.
    expect(OPENAPI_DOCS_PATH).toBe('docs');
    expect(OPENAPI_TAG_TRIGGERS).toBe('triggers');
    expect(OPENAPI_OPSGENIE_SECRET_SCHEME).toBe('opsgenie-webhook-secret');
  });
});
