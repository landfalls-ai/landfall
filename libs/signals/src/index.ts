// @situ/signals — the read-only, credential-proxied telemetry data-access layer
// (feature 002). Exposes the normalized signal model (metrics/logs/changes), the
// credential-proxy that owns source clients, and the adapter contract + registry.
// Strictly read-only: callers pass queries only and never hold source credentials.

export * from './model';
export * from './adapters';
export * from './proxy';
