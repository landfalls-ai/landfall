// registry.ts — the `TriggerProviderRegistry` (pluggable-core US4, research.md
// R17). One place that knows which webhook providers exist, in which order a
// body with no provider named in the URL is tried against them, and how to
// find one by id. The generic guard, the generic body-limit table, the generic
// `POST /triggers/:provider` route, `normalizeAutomated` and `resolveTrigger`
// all read from here; none of them names a provider.
//
// NOT a NestJS class. It is a plain object so the pure specs, the thin legacy
// guards (constructed by hand in their own specs) and the entrypoints can all
// hold one without a DI container; `TriggersModule` provides the default
// instance under the class token so injected code gets the same one.

import {
  TRIGGER_PROVIDER_IDS,
  type TriggerProviderId,
  type TriggerSource,
} from '@landfall/contracts';
import type { TriggerAuthMode, TriggerProvider } from '@landfall/triggers';
import { alertmanagerProvider } from './providers/alertmanager.provider';
import { buzzProvider } from './providers/buzz.provider';
import { cloudwatchProvider } from './providers/cloudwatch.provider';
import { coralogixProvider } from './providers/coralogix.provider';
// 641-cortex-xdr-integration (epic #641): Palo Alto Cortex XDR's own signed
// (hmac-sha256) incident-notification webhook — NOT on the shared
// ingest-token surface the providers above are (research.md Decision 7).
import { cortexXdrProvider } from './providers/cortex-xdr.provider';
import { datadogProvider } from './providers/datadog.provider';
import { githubProvider } from './providers/github.provider';
import { grafanaProvider } from './providers/grafana.provider';
import { opsgenieProvider } from './providers/opsgenie.provider';
import { pagerdutyProvider } from './providers/pagerduty.provider';
import { sentryProvider } from './providers/sentry.provider';
// 20260906-204144-data-source-sdk (research R7): a developer-hosted service speaking
// the Landfall Source Protocol, on the same ingest-token surface as CloudWatch/Datadog/
// Coralogix/Sentry above.
import { remoteProvider } from './providers/remote.provider';

export class TriggerProviderRegistry {
  private readonly providers = new Map<TriggerSource, TriggerProvider>();

  /** Register a provider. A second registration of the same id is a bug, not an override. */
  register(provider: TriggerProvider): this {
    if (this.providers.has(provider.id)) {
      throw new Error(`trigger provider "${provider.id}" is already registered`);
    }
    this.providers.set(provider.id, provider);
    return this;
  }

  /** The provider for an id, or `undefined` for an unregistered/internal source. */
  get(id: string): TriggerProvider | undefined {
    return this.providers.get(id as TriggerSource);
  }

  /** The provider for an id, or a thrown `Error` — for callers that already validated it. */
  require(id: string): TriggerProvider {
    const provider = this.get(id);
    if (!provider) {
      throw new Error(`no trigger provider registered for "${id}"`);
    }
    return provider;
  }

  /** Every registered provider, in registration order. */
  list(): TriggerProvider[] {
    return [...this.providers.values()];
  }

  /** Registered ids, in registration order. */
  ids(): TriggerSource[] {
    return [...this.providers.keys()];
  }

  /**
   * The FIRST registered provider (registration order) whose `detects` claims
   * the body, optionally restricted to one auth mode — the shared
   * `POST /triggers` surface passes `{ mode: 'ingest-token' }` so a body
   * shaped like, say, a Buzz delivery is never ingested on an ingest token.
   * ORDER IS PART OF THE CONTRACT: see `TRIGGER_PROVIDER_IDS`.
   */
  detect(body: unknown, filter: { mode?: TriggerAuthMode } = {}): TriggerProvider | undefined {
    for (const provider of this.providers.values()) {
      if (filter.mode && provider.auth.mode !== filter.mode) continue;
      if (provider.capabilities().detection && provider.detects(body)) return provider;
    }
    return undefined;
  }
}

/**
 * The providers this build ships, in `TRIGGER_PROVIDER_IDS` order — the
 * registry test asserts the two lists are identical, so adding a provider here
 * without admitting it to the contracts vocabulary (or the reverse) fails.
 */
export const TRIGGER_PROVIDERS: readonly TriggerProvider[] = [
  cloudwatchProvider,
  datadogProvider,
  coralogixProvider,
  sentryProvider,
  pagerdutyProvider,
  opsgenieProvider,
  githubProvider,
  alertmanagerProvider,
  buzzProvider,
  grafanaProvider,
  remoteProvider,
  cortexXdrProvider,
];

let defaultRegistry: TriggerProviderRegistry | undefined;

/** The process-wide registry of the shipped providers (memoized). */
export function defaultTriggerProviderRegistry(): TriggerProviderRegistry {
  if (!defaultRegistry) {
    const registry = new TriggerProviderRegistry();
    for (const provider of TRIGGER_PROVIDERS) {
      registry.register(provider);
    }
    defaultRegistry = registry;
  }
  return defaultRegistry;
}

/** Type guard used by the generic route: is this URL segment a provider id? */
export function isRegisteredProviderId(value: string): value is TriggerProviderId {
  return (TRIGGER_PROVIDER_IDS as readonly string[]).includes(value);
}
