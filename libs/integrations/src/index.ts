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
// specs/20261017-120818-jira-follow-ups: Jira Cloud, a work tracker (capability 'ticketing').
export * from './jira-adapter';
export * from './telegram-adapter';
export * from './teams-adapter';
export * from './datadog-adapter';
export * from './coralogix-adapter';
export * from './sentry-adapter';
export * from './azure-adapter';
export * from './gcp-adapter';
// Feature 046: AWS/CloudWatch, the 11th provider — and the first telemetry source
// an organization can express as its own rather than as process-wide env config.
export * from './aws-adapter';
// 604-aws-iam-onboarding (Stories 1-3): the server-generated external id and the
// trust-policy/least-privilege permission-policy JSON generators the guided
// wizard is built from.
export * from './aws-external-id';
export * from './aws-policy-generator';
// Feature 20260818: GitHub — the first provider whose credential is a single
// platform-level App registration rather than an independent per-tenant
// secret (research D2). `GithubAppAuth` mints/caches installation tokens;
// `GithubIntegrationAdapter` is the ordinary IntegrationAdapter port on top.
export * from './github-app-auth';
export * from './github-adapter';
// 20260824-otel-collector: Prometheus — self-hosted per organization, no fixed API host.
export * from './prometheus-adapter';
// 20260821-160438-loki: Loki — self-hosted per organization, same shape as Prometheus, plus an
// optional tenantId (research.md R11).
export * from './loki-adapter';
// 20260822-124217-grafana: Grafana — self-hosted per organization, same shape as Prometheus/Loki,
// authenticated with a Grafana service account token (research.md R1/R3).
export * from './grafana-adapter';
// 20260905-104436-buzz-acp-integration: Buzz — a chat provider whose credential is generated
// server-side and never typed into the wizard (research.md R5).
export * from './buzz-adapter';
// pluggable-core US4 (research R16): any MCP server over Streamable HTTP, as a read-only
// telemetry source (`McpSourcePlugin` in @landfall/signals reads its tools).
export * from './mcp-server-adapter';
// 641-cortex-xdr-integration (epic #641): API Key + API Key ID + tenant API
// base URL, per Cortex XDR's real public API auth model (research.md
// Decision 1 — not the epic's original "OAuth2" framing).
export * from './cortex-xdr-adapter';
export * from './config-store';
// Feature 046 (FR-023): deterministic, fail-closed connection resolution.
export * from './connection-resolver';
// Feature 046 (FR-042): fail-closed inference of a widget's connection from
// incident context. Never picks; refuses.
export * from './connection-inference';
export * from './health-freshness';
// 20260906-204144-data-source-sdk: the deterministic fake source's wizard door (research R9).
// Registered by core-api only under LANDFALL_FAKE_SOURCE=1; never listed in production.
export * from './fake-source-adapter';
export * from './vendor-status-adapter';
// 20260906-204144-data-source-sdk (research R6): the generic remote source, any service that
// implements the Landfall Source Protocol over HTTP or gRPC, connected by URL.
export * from './remote-source-adapter';
// specs/20261003-020000-k8s-cluster-agent: a cluster running the Landfall cluster agent. No
// credential in the wizard; verify reads the agent's liveness, never probes.
export * from './kubernetes-adapter';
export * from './mysql-adapter';
// The per-connection "plain http to a private address" opt-in the self-hosted telemetry
// providers (Prometheus/Loki/Grafana/remote source) share.
export * from './plain-http-private';
// pluggable-core US4 (research.md R18): the provider-neutral on-call shapes, the
// OnCallProvider port + token, and the per-tenant capability ports
// (OnCallReadPort / ChatPort / RelayPort). The conformance battery is deliberately
// NOT here — it is `@landfall/integrations/conformance`.
export * from './oncall-types';
export * from './oncall-provider';
export * from './capability-ports';
// Connections from a preset file (`tools/apply-integration-preset.ts`, `plugins/*/preset.json`).
export * from './integration-preset';
