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

export {
  cloudfront5xxScenario,
  cloudfront5xxRefs,
  type CloudFront5xxOptions,
  type CloudFront5xxRefs,
  paymentsDegradedScenario,
  paymentsRefs,
  type PaymentsRefs,
};

/** Known scenarios, keyed by their `key`. */
export const SCENARIOS: Record<string, (opts?: CloudFront5xxOptions) => Scenario> = {
  'cloudfront-5xx': cloudfront5xxScenario,
  'payments-degraded': () => paymentsDegradedScenario(),
};

/** Resolve a scenario factory by key, or throw with the available keys. */
export function scenarioByKey(key: string): (opts?: CloudFront5xxOptions) => Scenario {
  const factory = SCENARIOS[key];
  if (!factory) {
    throw new Error(
      `Unknown scenario "${key}". Available: ${Object.keys(SCENARIOS).join(', ')}`,
    );
  }
  return factory;
}
