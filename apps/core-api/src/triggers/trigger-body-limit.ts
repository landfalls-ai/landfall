// trigger-body-limit.ts — the per-provider byte cap for the generic
// `POST /triggers/<provider>[/<slug>]` routes, read from the registry
// (pluggable-core US4). One table, derived from each provider's
// `maxBodyBytes`, replacing the per-route files (`pagerduty-body-limit.ts`,
// `opsgenie-body-limit.ts`, `github-body-limit.ts`, `alertmanager-body-limit.ts`,
// `buzz-body-limit.ts`) for the generic routes; those files stay for the
// legacy per-provider paths they anchor to and keep their own documented
// reasoning.
//
// WHY A PARSER PER PROVIDER RATHER THAN ONE MIDDLEWARE. A Nest guard runs long
// after Express has already buffered the body, so the cap has to be a
// route-scoped `body-parser` registered AHEAD of the permissive global one
// (`pagerduty-body-limit.ts`'s header is the full argument). `body-parser`'s
// `limit` is fixed per parser instance, so "per provider" means one parser
// per provider — each claims only its own path and content type, and the
// first parser to claim a request marks it parsed, so the global 12 MB one
// never sees it. Registration order between providers does not matter (the
// paths are disjoint); registration BEFORE the global parser does.
//
// WIRING: `registerTriggerBodyParsers(app)` is meant to be called from
// `main.ts` and `trigger-ingest.main.ts` alongside the existing per-route
// registrations, before the permissive `useBodyParser('json', { limit: '12mb' })`.

import type { IncomingMessage } from 'node:http';
import type { TriggerProvider } from '@landfall/triggers';
import { bodyLimitLabel } from './providers/shared';
import { defaultTriggerProviderRegistry, type TriggerProviderRegistry } from './registry';
import { formWebhookRequestMatcher, jsonWebhookRequestMatcher } from './webhook-body-limit';

/** One route-scoped parser to register. */
export interface TriggerBodyParserRegistration {
  providerId: string;
  kind: 'json' | 'urlencoded';
  /** As `body-parser` spells it (`512kb`, `1mb`). */
  limit: string;
  type: (request: IncomingMessage) => boolean;
}

/**
 * `/triggers/<id>` or `/triggers/<id>/<slug>`, and nothing else. Anchored at
 * both ends so a path merely CONTAINING the route does not pick up a cap meant
 * for one endpoint, and so no unrelated route silently inherits one. The slug
 * segment mirrors `BUZZ_WEBHOOK_PATH`'s (letters, digits, `-`, `_`).
 */
export function triggerRoutePattern(provider: TriggerProvider): RegExp {
  return new RegExp(`^/triggers/${provider.id}(?:/[A-Za-z0-9_-]+)?/?$`);
}

/** The cap for one provider, as `body-parser` spells it. */
export function bodyLimitFor(provider: TriggerProvider): string {
  return bodyLimitLabel(provider.maxBodyBytes);
}

/** Every parser the generic routes need, one (or two, for form-capable providers) per provider. */
export function triggerBodyParserRegistrations(
  registry: TriggerProviderRegistry = defaultTriggerProviderRegistry(),
): TriggerBodyParserRegistration[] {
  const registrations: TriggerBodyParserRegistration[] = [];
  for (const provider of registry.list()) {
    const path = triggerRoutePattern(provider);
    const limit = bodyLimitFor(provider);
    registrations.push({ providerId: provider.id, kind: 'json', limit, type: jsonWebhookRequestMatcher(path) });
    if (provider.capabilities().formBody) {
      registrations.push({ providerId: provider.id, kind: 'urlencoded', limit, type: formWebhookRequestMatcher(path) });
    }
  }
  return registrations;
}

/** The subset of a Nest Express application this needs — kept structural so entrypoints and specs can pass a stub. */
export interface BodyParserApp {
  useBodyParser(kind: 'json' | 'urlencoded', options: Record<string, unknown>): unknown;
}

/** Register every generic-route parser on the app. Call BEFORE the permissive global parser. */
export function registerTriggerBodyParsers(
  app: BodyParserApp,
  registry: TriggerProviderRegistry = defaultTriggerProviderRegistry(),
): void {
  for (const registration of triggerBodyParserRegistrations(registry)) {
    app.useBodyParser(registration.kind, {
      limit: registration.limit,
      type: registration.type,
      ...(registration.kind === 'urlencoded' ? { extended: false } : {}),
    });
  }
}
