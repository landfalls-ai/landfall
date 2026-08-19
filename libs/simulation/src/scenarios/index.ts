// Scenario registry (feature 002, US3). Maps a scenario key → a factory, so the
// CLI (`nx run simulation:run --scenario <key>`) and tests resolve by name.

import type { Scenario } from '../model';
import {
  cloudfront5xxScenario,
  cloudfront5xxRefs,
  type CloudFront5xxOptions,
  type CloudFront5xxRefs,
} from './cloudfront-5xx';
import { paymentsDegradedScenario, paymentsRefs, type PaymentsRefs } from './payments-degraded';
import { dbPoolExhaustionScenario } from './db-pool-exhaustion';
import { queueBacklogScenario } from './queue-backlog';
import { cacheStampedeScenario } from './cache-stampede';
import { adversarialMisleadingScenario } from './adversarial-misleading';

export {
  cloudfront5xxScenario,
  cloudfront5xxRefs,
  type CloudFront5xxOptions,
  type CloudFront5xxRefs,
  paymentsDegradedScenario,
  paymentsRefs,
  type PaymentsRefs,
  dbPoolExhaustionScenario,
  queueBacklogScenario,
  cacheStampedeScenario,
  adversarialMisleadingScenario,
};

/**
 * Known scenarios, keyed by their `key`. Widened (feature 119, T006) from
 * `(opts?: CloudFront5xxOptions) => Scenario` to a uniform zero-arg factory — every
 * registered scenario's own options (if any) are all-optional at the call site, so
 * each factory is wrapped to take none, letting new scenarios use their own distinct
 * options types internally without a shared, ever-widening options union here.
 */
export const SCENARIOS: Record<string, () => Scenario> = {
  'cloudfront-5xx': () => cloudfront5xxScenario(),
  'payments-degraded': () => paymentsDegradedScenario(),
  'db-pool-exhaustion': () => dbPoolExhaustionScenario(),
  'queue-backlog': () => queueBacklogScenario(),
  'cache-stampede': () => cacheStampedeScenario(),
  'adversarial-misleading': () => adversarialMisleadingScenario(),
};

/** Resolve a scenario factory by key, or throw with the available keys. */
export function scenarioByKey(key: string): () => Scenario {
  const factory = SCENARIOS[key];
  if (!factory) {
    throw new Error(
      `Unknown scenario "${key}". Available: ${Object.keys(SCENARIOS).join(', ')}`,
    );
  }
  return factory;
}
