// trigger-sources.ts — THE single ordered vocabulary of trigger sources
// (pluggable-core, US4, research.md R17; closes story #320).
//
// Before this file two vocabularies disagreed: the `TriggerSourceSchema` enum
// here (which types `incident.triggered`) and a four-value union in
// `libs/triggers/src/types.ts` that served the session-authenticated preview
// dispatcher. This list is now the only one; `libs/triggers` re-exports it, the
// `TriggerProviderRegistry` in `apps/core-api/src/triggers/registry.ts`
// registers exactly the webhook providers named in {@link TRIGGER_PROVIDER_IDS}
// and in this order, and a registry test asserts the two never drift.
//
// ORDER IS PART OF THE CONTRACT for the provider ids: it is the order
// `TriggerProviderRegistry.detect()` tries providers when a body arrives on the
// shared ingest-token surface (`POST /triggers`) with no provider named in the
// URL. CloudWatch, Datadog, Coralogix and Sentry keep the exact order
// `normalizeAutomated` has always checked them in — each later discriminator
// is narrower than the ones before it, so a fifth branch cannot change what
// the first four accept (see `normalize.ts`'s original header).

/**
 * The webhook providers — every source that can open an incident from its own
 * signal through the public trigger surface. One `TriggerProvider`
 * implementation exists per id, and only per id.
 */
export const TRIGGER_PROVIDER_IDS = [
  'cloudwatch',
  'datadog',
  'coralogix',
  'sentry',
  'pagerduty',
  'opsgenie',
  'github',
  'alertmanager',
  'buzz',
  // Admitted together with a real ingest path (a Grafana `TriggerProvider`,
  // shared-header auth, Alertmanager-compatible payload) — research.md R17's
  // rule that the enum never admits a source that cannot open an incident.
  'grafana',
  // 20260906-204144-data-source-sdk (research R7). A hosted data source speaking the
  // Landfall Source Protocol opens an incident by POSTing `SourceTriggerPayload`
  // (`landfallSource: 'remote'`) to the same ingest-token surface Datadog/CloudWatch/
  // Coralogix/Sentry use. Placed LAST: its detector is the narrowest of the shared-surface
  // providers (a literal `landfallSource === 'remote'` field), so it is tried only after
  // every other shared-surface shape has had its chance, per this file's own ordering rule.
  'remote',
  // 641-cortex-xdr-integration (epic #641): Palo Alto Cortex XDR's own
  // incident-notification webhook, authenticated via `hmac-sha256` mode (its
  // own per-tenant signing secret) — NOT the shared ingest-token surface the
  // providers above use. Its relative position in this list therefore does
  // NOT govern a detection-collision risk the way it does for the
  // ingest-token-mode providers above (`TriggerProviderRegistry.detect()`
  // filters by auth mode before ever trying `detects()` — see
  // `trigger-webhook.guard.ts` and research.md Decision 7's M4/M5
  // correction). Appended last simply as the newest entry.
  'cortex-xdr',
] as const;

/**
 * The sources that are NOT webhook providers: a PERSON, not a monitoring
 * system, is the origin. `manual` is a member declaring an incident from the
 * app; `edge-investigation` (story #192) is an engineer reaching for
 * production from their own machine, opening a provisional room. Neither has
 * an auth mode, a body cap or a detector, so neither is a `TriggerProvider`,
 * but both stamp `incident.triggered` and therefore belong to the vocabulary.
 *
 * `vendor-status` (specs/20260825-vendor-status-watch) joins them for a THIRD
 * reason to be internal rather than a `TriggerProvider`: it is not a person
 * either, but a background poller inside Landfall detecting a third party's
 * published disruption — there is no external caller to authenticate, so it
 * has no auth mode/body cap/detector any more than `manual`/`edge-investigation`
 * do. See `IncidentTriggeredPayloadSchema.ingest`'s `'internal'` member
 * (trigger-events.ts) for the credential-path distinction this does NOT
 * collapse into: `source` says WHERE the trigger came from, `ingest` says
 * WHICH CREDENTIAL PATH admitted it, and a poller has none.
 *
 * `heartbeat` (specs/067-heartbeat-sweep) joins for the SAME third reason as
 * `vendor-status`: `HeartbeatSweepJob` is a background sweep inside Landfall
 * detecting a registered heartbeat's own silence, not a third-party payload —
 * there is no external caller to authenticate. See `apps/core-api/src/triggers/
 * resolve.ts`'s `heartbeat` arm for how this source resolves an entity and a
 * proposed severity (a `TriggerProvider`-registry entry would not apply here
 * for the identical reason it does not for `vendor-status`).
 */
export const INTERNAL_TRIGGER_SOURCES = ['manual', 'edge-investigation', 'vendor-status', 'heartbeat'] as const;

/** Every source an `incident.triggered` event may carry. */
export const TRIGGER_SOURCES = [...TRIGGER_PROVIDER_IDS, ...INTERNAL_TRIGGER_SOURCES] as const;

export type TriggerProviderId = (typeof TRIGGER_PROVIDER_IDS)[number];
export type InternalTriggerSource = (typeof INTERNAL_TRIGGER_SOURCES)[number];
// NOTE: the `TriggerSource` TYPE is exported from `./trigger-events.ts` (as
// `z.infer<typeof TriggerSourceSchema>`, where it always lived) so existing
// imports keep resolving; it is structurally `(typeof TRIGGER_SOURCES)[number]`.
type TriggerSource = (typeof TRIGGER_SOURCES)[number];

/** Type guard: is this string a registered webhook provider id? */
export function isTriggerProviderId(value: string): value is TriggerProviderId {
  return (TRIGGER_PROVIDER_IDS as readonly string[]).includes(value);
}

/** Type guard: is this string any member of the trigger-source vocabulary? */
export function isTriggerSource(value: string): value is TriggerSource {
  return (TRIGGER_SOURCES as readonly string[]).includes(value);
}
