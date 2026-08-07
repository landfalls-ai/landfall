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
// Feature 046: AWS/CloudWatch, the 11th provider — and the first telemetry source
// an organization can express as its own rather than as process-wide env config.
export * from './aws-adapter';
// Feature 051: the two voice-provider wizard/verify adapters — LiveKit (media)
// and Whisper/OpenAI-compatible (transcription). Real media/transcription logic
// lives in @landfall/voice; these own schema + verify() only.
export * from './livekit-adapter';
export * from './whisper-adapter';
export * from './config-store';
// Feature 046 (FR-023): deterministic, fail-closed connection resolution.
export * from './connection-resolver';
// Feature 046 (FR-042): fail-closed inference of a widget's connection from
// incident context. Never picks; refuses.
export * from './connection-inference';
export * from './health-freshness';
