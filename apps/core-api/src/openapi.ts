// openapi.ts — the OpenAPI document for core-api (task #407, story #207).
//
// WHY THIS FILE EXISTS NOW. PRODUCT_PLAN §14 names `@nestjs/swagger` as one of
// the Nest building blocks to adopt rather than reinvent, and issue #172 records
// that the application had no OpenAPI document at all. Task #407 asked for
// Swagger annotations on `POST /triggers/opsgenie` — but annotations with no
// document to render them are decorations nothing reads, so the document is
// created here and the route is annotated against it.
//
// SCOPE, STATED PLAINLY. This mounts the document and annotates ONE controller,
// the public Opsgenie webhook. Every other route in the service is still
// undocumented; sweeping the rest of the surface is #172's job, not this one.
// Nothing here depends on that sweep happening — an unannotated controller
// still appears in the document with its inferred path and verb, it simply
// carries no prose.
//
// WHY IT IS OFF BY DEFAULT. The document enumerates every route this service
// exposes, and core-api is reachable from the public internet
// (`api-dev.landfalls.ai`). That is a map worth handing to an operator and not
// worth handing to everyone, so it follows the same posture every other new
// public surface in this codebase uses — `SELFMON_ENABLED`,
// `VOICE_AUDIO_ENABLED`, `MCP_GATEWAY_ENABLED`, `ONBOARDING_KIT_ENABLED`: when
// the flag is not exactly `'true'`, the routes are NOT REGISTERED AT ALL. Not
// guarded, not 404-ing behind a filter — absent. Turning it on is an operator
// decision, and one they can reverse with an environment variable rather than a
// deploy of new code.

import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/** The env var that mounts the document. Exactly `'true'`, nothing else. */
export const OPENAPI_DOCS_ENV = 'OPENAPI_DOCS_ENABLED';

/** Where the human-readable UI is served when enabled. */
export const OPENAPI_DOCS_PATH = 'docs';

/** Tag applied to the public, secret-authenticated webhook ingest routes. */
export const OPENAPI_TAG_TRIGGERS = 'triggers';

/** Security-scheme name the Opsgenie route references. */
export const OPENAPI_OPSGENIE_SECRET_SCHEME = 'opsgenie-webhook-secret';

/** True only when the flag is set to exactly `'true'`. */
export function openApiDocsEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env[OPENAPI_DOCS_ENV] === 'true';
}

/**
 * Mounts the OpenAPI document and its UI, or does nothing at all.
 *
 * Returns whether it mounted, so a caller (and the spec) can assert the gate
 * rather than infer it from the absence of a route.
 */
export function setupOpenApi(
  app: INestApplication,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!openApiDocsEnabled(env)) return false;

  const config = new DocumentBuilder()
    .setTitle('Landfall core-api')
    .setDescription(
      'The Landfall platform API. Most routes carry a session bearer token; ' +
        'the public webhook ingest routes under /triggers authenticate with a ' +
        "per-organization shared secret or signature instead, and never with a " +
        'session.',
    )
    .setVersion('1.0')
    .addTag(
      OPENAPI_TAG_TRIGGERS,
      'Public, unauthenticated-by-session ingest endpoints. Each one proves ' +
        'its own origin and resolves the tenant from that proof, never from ' +
        'the request body.',
    )
    // Declared as an API-key scheme because that is what it is: a shared secret
    // presented verbatim in a custom header. Naming it here is what lets the
    // route reference it with `@ApiSecurity` instead of describing the header
    // as an ordinary parameter, which would imply it is optional.
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'X-Landfall-Opsgenie-Secret',
        description:
          "The organization's Opsgenie webhook secret, issued once by " +
          'POST /o/{slug}/triggers/opsgenie-secret and stored by Landfall only ' +
          'as a SHA-256 digest.',
      },
      OPENAPI_OPSGENIE_SECRET_SCHEME,
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup(OPENAPI_DOCS_PATH, app, document);
  return true;
}
