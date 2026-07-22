// @landfall/testing — shared test fixtures and factories for the Landfall platform.
// Implemented in Foundational task T025 (see specs/001-base-infrastructure/tasks.md).
//
// - Ephemeral infrastructure via Testcontainers (Postgres / Redis / NATS).
// - Deterministic `TestData` builders for the core domain entities.
// - A `resetDatabase` helper for integration-test isolation.

export {
  startPostgres,
  startRedis,
  startNats,
  startOpenFga,
  startMailhog,
  type StartedPostgres,
  type StartedRedis,
  type StartedNats,
  type StartedOpenFga,
  type StartedMailhog,
} from './containers';

export {
  TestData,
  makeOrganization,
  makeUser,
  makeMembership,
  makeIncident,
  makeTimelineEvent,
  nextId,
  resetIdCounter,
  BASE_TIMESTAMP,
  type OrganizationData,
  type UserData,
  type MembershipData,
  type IncidentData,
  type TimelineEventData,
  type MembershipStatus,
  type MembershipSource,
  type ActorType,
} from './factories';

export { resetDatabase } from './database';

// LocalStack fixture for the feature-002 telemetry/simulation suites (T010).
export { startLocalStack, type StartedLocalStack } from './localstack';
