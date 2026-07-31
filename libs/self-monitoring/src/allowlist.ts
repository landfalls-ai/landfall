// allowlist.ts — the pure allow-list matcher (feature 040, T034).
//
// FR-014: the set of alarms that open incidents MUST be explicitly enumerated,
// not "whatever arrives on the channel", so adding a noisy alarm is a deliberate
// act. The enumerated SET lives in checked-in application code
// (`apps/core-api/src/selfmon/alarm-allowlist.ts`, contracts/alarm-allowlist.md);
// only the matching RULE lives here, where it is testable in isolation.

import type { SelfMonEnvironment } from './events';

export interface AllowedAlarm {
  /** Exact CloudWatch `AlarmName`, or the synthesized `budget:<name>:<pct>`. */
  readonly match: string;
  readonly environment: SelfMonEnvironment;
  readonly severity: 'sev1' | 'sev2' | 'sev3' | 'sev4';
  /** MANDATORY (FR-014): the noise characteristics considered before inclusion. */
  readonly noiseNote: string;
}

/**
 * Matches an alarm name (or synthesized budget key) against the enumerated set.
 *
 * EXACT STRING EQUALITY ONLY. No globs, no prefixes, no regex, no
 * case-insensitivity — a pattern is precisely how "whatever arrives on the
 * channel" sneaks back in, and `landfall-dev-*` would silently adopt every
 * future alarm anyone adds to that environment.
 */
export function matchAllowedAlarm(
  alarmName: string,
  allowlist: readonly AllowedAlarm[],
): AllowedAlarm | undefined {
  return allowlist.find((entry) => entry.match === alarmName);
}
