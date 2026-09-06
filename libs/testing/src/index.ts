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
  startOpenBao,
  type StartedPostgres,
  type StartedRedis,
  type StartedNats,
  type StartedOpenFga,
  type StartedMailhog,
  type StartedOpenBao,
} from './containers';

export {
  TestData,
  makeOrganization,
  makeUser,
  makeUserIdentity,
  makeMembership,
  makeIncident,
  makeTimelineEvent,
  nextId,
  resetIdCounter,
  BASE_TIMESTAMP,
  type OrganizationData,
  type UserData,
  type UserIdentityData,
  type MembershipData,
  type IncidentData,
  type TimelineEventData,
  type MembershipStatus,
  type MembershipSource,
  type ActorType,
} from './factories';

export { resetDatabase } from './database';

// Feature 043 (T005): run a suite with row-level security OFF, so an isolation
// guarantee is proven in the application layer rather than by the database —
// which is inert on `dev`, where this feature actually runs.
export {
  DISABLE_RLS_ENV,
  rlsDisabledByEnv,
  disableRls,
  enableRls,
  applyRlsMode,
} from './rls';

// LocalStack fixture for the feature-002 telemetry/simulation suites (T010).
export { startLocalStack, type StartedLocalStack } from './localstack';

export { typeAssertionsHold, type Equal, type Expect } from './type-assert';
