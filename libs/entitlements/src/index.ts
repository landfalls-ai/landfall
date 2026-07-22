// @landfall/entitlements — the platform's single source of truth for translating a
// billing Plan row into the concrete capabilities a tenant is entitled to
// (US5). Deliberately framework-agnostic: pure functions over plain inputs, no
// NestJS / Prisma imports, so it can be reused by any service (or a test) that
// already holds a plan's `seatLimit` + `featureFlags`.

/**
 * The resolved capabilities of a tenant's current plan.
 *
 * - `seatLimit`: maximum billable seats, or `null` for unlimited.
 * - `featureFlags`: the set of enabled feature keys (e.g. `['sso']`).
 */
export interface Entitlements {
  seatLimit: number | null;
  featureFlags: string[];
}

/**
 * The subset of a persisted `Plan` row this library needs. Accepts the raw
 * shapes Prisma yields (`seatLimit: number | null`, `featureFlags` as an
 * arbitrary JSON value) without importing Prisma types.
 */
export interface PlanLike {
  seatLimit?: number | null;
  /**
   * The plan's feature flags as stored in the DB `Json` column. Supported
   * shapes: an object of `{ key: boolean }` (a key is enabled when truthy), or
   * an array of enabled key strings. Anything else resolves to no features.
   */
  featureFlags?: unknown;
}

/** Normalise a plan's `featureFlags` JSON into a list of enabled feature keys. */
function normaliseFeatureFlags(flags: unknown): string[] {
  if (Array.isArray(flags)) {
    return flags.filter((f): f is string => typeof f === 'string');
  }
  if (flags !== null && typeof flags === 'object') {
    return Object.entries(flags as Record<string, unknown>)
      .filter(([, value]) => Boolean(value))
      .map(([key]) => key);
  }
  return [];
}

/**
 * Resolve a plan row into its concrete {@link Entitlements}. `seatLimit`
 * defaults to `null` (unlimited) when absent; feature flags are normalised via
 * {@link normaliseFeatureFlags}.
 */
export function resolveEntitlements(plan: PlanLike): Entitlements {
  return {
    seatLimit: plan.seatLimit ?? null,
    featureFlags: normaliseFeatureFlags(plan.featureFlags),
  };
}

/** True when `key` is among the entitlement's enabled feature flags. */
export function hasFeature(entitlements: Entitlements, key: string): boolean {
  return entitlements.featureFlags.includes(key);
}

/**
 * True when `activeCount` has reached (or exceeded) the entitlement's seat
 * limit. A `null` seat limit means unlimited and never reaches the cap.
 */
export function seatLimitReached(
  entitlements: Entitlements,
  activeCount: number,
): boolean {
  if (entitlements.seatLimit === null) {
    return false;
  }
  return activeCount >= entitlements.seatLimit;
}
