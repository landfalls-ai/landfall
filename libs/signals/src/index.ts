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
// 20260906-204144-data-source-sdk: the conformance suite every source runs (research R9).
// Framework-free at runtime (it only names the runner's `describe`/`it` globals).
export * from './testing/conformance';
// 20260906-204144-data-source-sdk: the Landfall Source Protocol (schema, wire codec, reference server).
export * from './protocol';
