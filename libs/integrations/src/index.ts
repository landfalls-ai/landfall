// @landfall/integrations — the real-integrations framework (feature 018). An
// adapter port + registry + config-schema (wizard-driving) + health-check engine.
// Pure: real credentials are user-entered in the wizard at runtime and passed to a
// provider adapter's verify(); the framework holds none and calls no real API.
// Provider adapters (Slack/PagerDuty/Datadog/…) implement the port in later waves.
export * from './types';
export * from './validate';
export * from './registry';
export * from './mock-adapter';
export * from './slack-adapter';
export * from './pagerduty-adapter';
export * from './opsgenie-adapter';
export * from './telegram-adapter';
export * from './teams-adapter';
export * from './datadog-adapter';
export * from './coralogix-adapter';
export * from './azure-adapter';
export * from './gcp-adapter';
export * from './config-store';
export * from './health-freshness';
