// @landfall/testing — `TestData` factory: pure builder functions that return plain
// objects for the core domain entities, with sensible defaults and per-call
// overrides. Deterministic by design — ids come from a monotonic counter and
// timestamps from a fixed base string, so snapshots and assertions are stable
// across runs. No `Math.random` / `Date.now`.

/** Fixed base timestamp used for all default `*At` fields. */
export const BASE_TIMESTAMP = '2026-01-01T00:00:00.000Z';

let idCounter = 0;

/**
 * Deterministic id generator. Produces UUID-shaped strings whose tail encodes
 * a monotonic counter, e.g. `00000000-0000-4000-8000-000000000001`. Reset
 * between tests with {@link resetIdCounter} when isolation is required.
 */
export function nextId(): string {
  idCounter += 1;
  const suffix = idCounter.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${suffix}`;
}

/** Reset the deterministic id counter (call in `beforeEach` for isolation). */
export function resetIdCounter(): void {
  idCounter = 0;
}

// ---------------------------------------------------------------------------
// Entity shapes — plain objects mirroring the Prisma models' scalar fields.
// ---------------------------------------------------------------------------

export type MembershipStatus =
  | 'active'
  | 'invited'
  | 'suspended'
  | 'deprovisioned';
export type MembershipSource = 'owner' | 'invite' | 'scim';
export type ActorType = 'human' | 'system' | 'agent';

export interface OrganizationData {
  id: string;
  slug: string;
  name: string;
  ownerUserId: string | null;
  keycloakOrgId: string | null;
  ssoEnabled: boolean;
  scimEnabled: boolean;
  createdAt: string;
  archivedAt: string | null;
}

export interface UserData {
  id: string;
  keycloakSub: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
}

export interface MembershipData {
  id: string;
  tenantId: string;
  userId: string;
  status: MembershipStatus;
  source: MembershipSource;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentData {
  id: string;
  tenantId: string;
  status: string | null;
  severity: string | null;
  title: string | null;
  createdAt: string;
}

export interface TimelineEventData {
  id: string;
  tenantId: string;
  incidentId: string;
  seq: bigint;
  type: string;
  actorType: ActorType;
  actorId: string;
  payload: Record<string, unknown>;
  occurredAt: string;
}

// ---------------------------------------------------------------------------
// Builders — each merges caller overrides over deterministic defaults.
// ---------------------------------------------------------------------------

/** Build an {@link OrganizationData} with deterministic defaults. */
export function makeOrganization(
  overrides: Partial<OrganizationData> = {},
): OrganizationData {
  const id = overrides.id ?? nextId();
  return {
    id,
    slug: `org-${id.slice(-12)}`,
    name: 'Acme Incident Response',
    ownerUserId: null,
    keycloakOrgId: null,
    ssoEnabled: false,
    scimEnabled: false,
    createdAt: BASE_TIMESTAMP,
    archivedAt: null,
    ...overrides,
  };
}

/** Build a {@link UserData} with deterministic defaults. */
export function makeUser(overrides: Partial<UserData> = {}): UserData {
  const id = overrides.id ?? nextId();
  return {
    id,
    keycloakSub: `kc-${id.slice(-12)}`,
    email: `user-${id.slice(-12)}@example.test`,
    emailVerified: true,
    createdAt: BASE_TIMESTAMP,
    ...overrides,
  };
}

/** Build a {@link MembershipData} with deterministic defaults. */
export function makeMembership(
  overrides: Partial<MembershipData> = {},
): MembershipData {
  const id = overrides.id ?? nextId();
  return {
    id,
    tenantId: overrides.tenantId ?? nextId(),
    userId: overrides.userId ?? nextId(),
    status: 'active',
    source: 'invite',
    createdAt: BASE_TIMESTAMP,
    updatedAt: BASE_TIMESTAMP,
    ...overrides,
  };
}

/** Build an {@link IncidentData} with deterministic defaults. */
export function makeIncident(
  overrides: Partial<IncidentData> = {},
): IncidentData {
  const id = overrides.id ?? nextId();
  return {
    id,
    tenantId: overrides.tenantId ?? nextId(),
    status: 'open',
    severity: 'sev2',
    title: 'Example incident',
    createdAt: BASE_TIMESTAMP,
    ...overrides,
  };
}

/** Build a {@link TimelineEventData} with deterministic defaults. */
export function makeTimelineEvent(
  overrides: Partial<TimelineEventData> = {},
): TimelineEventData {
  const id = overrides.id ?? nextId();
  return {
    id,
    tenantId: overrides.tenantId ?? nextId(),
    incidentId: overrides.incidentId ?? nextId(),
    seq: 1n,
    type: 'incident.declared',
    actorType: 'human',
    actorId: overrides.actorId ?? nextId(),
    payload: {},
    occurredAt: BASE_TIMESTAMP,
    ...overrides,
  };
}

/** Convenience namespace so callers can `import { TestData }`. */
export const TestData = {
  makeOrganization,
  makeUser,
  makeMembership,
  makeIncident,
  makeTimelineEvent,
  nextId,
  resetIdCounter,
} as const;
