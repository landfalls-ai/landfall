// @landfall/signals — the read-only, credential-proxied telemetry data-access layer
// (feature 002, US2). Exposes the RAW signal model (the `RawResult` provenance
// envelope — NO cross-provider normalization), the source-plugin contract + the
// concrete CloudWatch/Datadog plugins, the plugin registry, and the
// credential-proxy factory that owns the source clients. Strictly read-only:
// callers pass an operation + params and never hold source credentials.

export * from './model';
export * from './plugins';
export * from './registry';
export * from './proxy';
