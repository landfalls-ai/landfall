// @landfall/contracts — shared zod schemas + inferred TypeScript types.
// Single source of truth for REST DTOs (openapi.yaml) and internal domain
// events (events.md). Framework-agnostic: pure zod/TS, no NestJS imports.

export * from './dto/onboarding';
export * from './dto/auth';
export * from './dto/organizations';
export * from './dto/members';
export * from './dto/invitations';
export * from './dto/billing';
export * from './dto/incidents';
export * from './dto/postmortems';
export * from './dto/dashboards';
// Canvas widget menu and info view (20260921-092354): the widget detail read.
export * from './dto/widget-detail';
export * from './dto/resources';
export * from './entity';
export * from './dto/audit';
export * from './dto/agent';
export * from './dto/slo';
export * from './dto/tenant-idp';
export * from './dto/scim';
export * from './dto/edge-intent';
// Landfall Edge (20260831-105509-landfall-edge, T011-T014). One declaration
// validated by the Edge daemon, the panel and core-api alike — plan.md's
// Structure Decision names this as a concrete reason `apps/edge` stays in this
// monorepo rather than following `landfall-cli` out of it.
export * from './dto/edge-capture';
export * from './dto/edge-guardrail';
export * from './dto/edge-decisions';
export * from './dto/edge-routing';
export * from './dto/governance';
export * from './dto/org-memory';
// Second brain learning cycle (20261002): the model draft, the stored review,
// `memory.learned` and improvements.
export * from './dto/learning';
export * from './dto/api-keys';
// Data source marketplace (20260906-204144-data-source-sdk, US5).
export * from './dto/marketplace';
// War-room chat and context (20260921-101054-war-room-chat-context, T001): the
// twelve new timeline payloads + the additive fields on existing ones.
export * from './dto/room-events';
// Follow-ups and Jira ticket trace (specs/20261017-120818-jira-follow-ups).
export * from './dto/follow-ups';
// Native on-call (specs/20261017-130858-native-oncall): schedules, layers,
// overrides, escalation policies and the on-call source.
export * from './dto/native-oncall';
// Routing rules and automatic paging (specs/20261017-oncall-routing-autopage).
export * from './dto/oncall-routing';
// On-call contact details (specs/20261017-oncall-contact-details): phone,
// time zone, contact order and a second email, per member per organization.
export * from './dto/member-contact';
export * from './dto/canvas-layout-event';
// Suggest-only remediation: the record that a person applied a suggestion
// outside Landfall, for Beacon's suggestions and any agent's alike.
export * from './dto/remediation-applied-event';
export * from './dto/external-view-event';
// Kubernetes cluster agent (specs/20261003-020000-k8s-cluster-agent): cluster.involved /
// cluster.uninvolved and the involvement fold.
export * from './dto/cluster-events';
// Same feature (FR-025, R9): the organization's versioned instructions document.
export * from './dto/instructions';
// Same feature (FR-027, R14): the optional `{ focus }` body of POST …/diagnose.
export * from './dto/diagnosis';
export * from './events';
export * from './trigger-sources';
export * from './trigger-events';
export * from './vendor-status-providers';
export * from './buzz-events';
// 639-incident-classification: the classification vocabulary + the one
// checked-in source → category mapping (FR-014).
export * from './incident-category';
// specs/20260910-222116-maintenance-suppression-windows (epic #201).
export * from './maintenance-windows';
export * from './heartbeats';
// Demo sandbox (specs/20261002-124029-practice-rooms): the `/o/:slug/practice` shapes.
export * from './dto/practice';

// Generated, typed API client + the raw OpenAPI types it wraps (T092).
export * from './client';
export * from './contact';
