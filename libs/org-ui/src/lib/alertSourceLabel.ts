// alertSourceLabel.ts — the incident tile feature: a display label for the
// integration an alert came from, per `incident.triggered.source`
// (`libs/contracts/src/trigger-events.ts`'s `TriggerSourceSchema`).
//
// Deliberately a small local map rather than something read from
// `IntegrationsPanel`'s provider catalog: that catalog names CONFIGURED
// providers for THIS org, while this labels a fixed, product-wide enum of
// trigger sources (including `edge-investigation` and `manual`, neither of
// which is a configurable integration at all).
//
// Also deliberately NOT `lib/sourceMeta.ts` (`SourceBadge`'s glyph map,
// #1045): that one labels which SIGNALS PLUGIN a widget/query pulled
// telemetry from (today just `cloudwatch`/`datadog`, a small compact-glyph
// vocabulary sized for an inline chat/widget badge) — a third, genuinely
// different enum from this one, which the trigger-events.ts contract's own
// header already notes disagrees with `libs/triggers/src/types.ts`'s
// `TriggerSource` too. A row in an incident list has room for a real word
// ("PagerDuty"), so it gets a labeled text badge rather than a 2-letter
// monogram.
//
// Pure + exported so it is unit-testable without rendering anything.

const ALERT_SOURCE_LABELS: Record<string, string> = {
  datadog: 'Datadog',
  cloudwatch: 'AWS CloudWatch',
  pagerduty: 'PagerDuty',
  opsgenie: 'Opsgenie',
  coralogix: 'Coralogix',
  sentry: 'Sentry', // feature 20260819-121117
  alertmanager: 'Alertmanager', // 20260824-otel-collector
  grafana: 'Grafana',
  'edge-investigation': 'Declared from CLI',
  manual: 'Manually declared',
};

/** Falls back to the raw value for a source this map hasn't caught up to yet
 * — additive, so a new `TriggerSource` member never renders blank. */
export function alertSourceLabel(source: string): string {
  return ALERT_SOURCE_LABELS[source] ?? source;
}
