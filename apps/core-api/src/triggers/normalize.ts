// Trigger normalization (feature 002, T015) — since pluggable-core US4
// (research.md R17) a THIN FACADE over the per-provider `TriggerProvider`
// implementations in `./providers/`. Every `normalizeX`/`isX` function that
// used to live here was moved verbatim into its provider file; the names are
// re-exported so the modules that import from here (`triggers.controller.ts`,
// `pagerduty.service.ts`, `github.service.ts`, `opsgenie-webhook.controller.ts`,
// `alertmanager-webhook.controller.ts`, `buzz-webhook.controller.ts`, and the
// per-provider specs) keep working unchanged.
//
// What is genuinely still this file's: `normalizeAutomated` (the shared
// ingest-token surface's structural dispatch, now over the registry) and
// `normalizeManual` (a person declaring an incident — not a provider).

import { UnprocessableEntityException } from '@nestjs/common';
import type { ManualTrigger } from '@landfall/contracts';
import type { NormalizedOpsgenieAction, NormalizedTrigger } from './triggers.types';
import { normalizeOpsgenie as opsgenieNormalize } from './providers/opsgenie.provider';
import { defaultTriggerProviderRegistry } from './registry';

export { normalizePagerDutyTrigger } from './providers/pagerduty.provider';
export { normalizeGithubTrigger } from './providers/github.provider';
export { normalizeAlertmanager } from './providers/alertmanager.provider';
export {
  BUZZ_TEXT_MAX_BYTES,
  normalizeBuzz,
  readBuzzWebhookBody,
  type BuzzWebhookBody,
} from './providers/buzz.provider';

/**
 * An Opsgenie action webhook payload → {@link NormalizedOpsgenieAction}. The
 * implementation is `providers/opsgenie.provider.ts`'s; this is a plain
 * function (not an `export … from` re-export) so `opsgenie-webhook.controller
 * .spec.ts` can still `jest.spyOn(normalizeModule, 'normalizeOpsgenie')` — a
 * re-export compiles to a getter, which a spy cannot replace.
 */
export function normalizeOpsgenie(
  payload: Record<string, unknown>,
  receivedAt: string,
): NormalizedOpsgenieAction {
  return opsgenieNormalize(payload, receivedAt);
}

/**
 * Normalize an automated ingest payload on the shared ingest-token surface
 * (`POST /triggers`: CloudWatch alarm, Datadog webhook, Coralogix outbound
 * webhook, or Sentry issue-alert webhook). The shape is discriminated
 * structurally by `TriggerProviderRegistry.detect()`, restricted to the
 * providers that authenticate with the ingest token; an unrecognized payload
 * throws 422 and no partial incident is created (trigger-api.yaml).
 *
 * ORDER IS PART OF THE CONTRACT and now lives in ONE place —
 * `TRIGGER_PROVIDER_IDS` in `@landfall/contracts`: CloudWatch, Datadog,
 * Coralogix, Sentry, each later discriminator narrower than the ones before it
 * (see `isCoralogixWebhook`, `isSentryWebhook`), so adding a provider cannot
 * change what the earlier ones accept. A looser check placed earlier could
 * swallow a body that happens to carry an overlapping field name, which would
 * be a silent mis-attribution rather than a visible failure.
 */
export function normalizeAutomated(payload: unknown): NormalizedTrigger {
  const provider = defaultTriggerProviderRegistry().detect(payload, { mode: 'ingest-token' });
  if (!provider) {
    throw new UnprocessableEntityException(
      'Unrecognized trigger payload: expected a Datadog webhook, CloudWatch alarm, Coralogix alert, or Sentry issue alert',
    );
  }
  return provider.normalize(payload, new Date());
}

/** Normalize a manual (session-originated) trigger. */
export function normalizeManual(body: ManualTrigger): NormalizedTrigger {
  return {
    source: 'manual',
    title: body.title,
    occurredAt: new Date().toISOString(),
    entityHints: body.entityHint ? [body.entityHint] : [],
    severityHints: body.severity ? { priority: body.severity } : {},
    rawSummary: body.title,
    rawPayload: { ...body },
  };
}
