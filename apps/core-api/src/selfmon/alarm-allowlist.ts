// alarm-allowlist.ts — THE ENUMERATED ALARM SET (feature 040, T036).
//
// FR-014: the set of alarms that open incidents MUST be explicitly enumerated,
// not "whatever arrives on the channel", so adding a noisy alarm is a deliberate
// act.
//
// WHY A SOURCE FILE AND NOT AN ENV VAR (contracts/alarm-allowlist.md §1): an env
// var can be widened at 03:00 by the person the noise is annoying — no review, no
// diff, no record. A checked-in constant requires a commit, a diff, a PR and a
// redeploy. That friction IS the requirement. FR-014 does not ask for a
// configurable list; it asks that adding a noisy alarm be deliberate.
//
// THE EMERGENCY STOP IS `SELFMON_ENABLED=false`, not editing this list. If
// self-monitoring is producing junk mid-incident, turn the whole thing off (one
// SSM value + a redeploy) and fix the entry properly afterwards.
//
// `noiseNote` is MANDATORY and exists to force whoever adds an entry to write
// down its noise characteristics BEFORE it can ship. If you cannot state the
// noise profile in one sentence, you do not know it yet. See
// contracts/alarm-allowlist.md §6 for the six-step checklist, whose last step is
// "revisit against SC-006, and remove it if the operator did not want to know."

import type { AllowedAlarm } from '@landfall/self-monitoring';

export const SELF_MONITORING_ALARMS: readonly AllowedAlarm[] = Object.freeze([
  {
    match: 'landfall-dev-log-ingest-daily',
    environment: 'dev',
    severity: 'sev4',
    noiseNote:
      'The dogfooding target. Structurally quiet: feature 039 sets period = 86400 and ' +
      'evaluation_periods = 1, so it can change state AT MOST ONCE PER DAY. sev4 because dev ' +
      'is disposable. BLOCKED on the OTel-noise prerequisite (tasks T008-T010): live dev ' +
      'core-api currently burns ~15% of this alarm\'s 34 MB/day budget on exporter stack ' +
      'traces, so enabling before that is fixed makes the feature\'s first output a junk ' +
      'incident about our own logging.',
  },
  {
    match: 'landfall-prod-log-ingest-daily',
    environment: 'prod',
    severity: 'sev3',
    noiseNote:
      'Same once-per-day structure as dev, on the real environment. Feature 039\'s own ' +
      'research flagged this threshold as sitting at ~77% of the volume estimate and needing ' +
      're-tuning after real measurement — expect it to be the first entry that needs ' +
      'attention. prod has never been applied, so this entry is inert until it is.',
  },
  {
    match: 'budget:landfall-combined:100',
    environment: 'all',
    severity: 'sev2',
    noiseNote:
      'The highest-value alert in the account, and can fire at most once for the whole ' +
      'bounded evaluation window (the budget is ANNUALLY-scoped and one-time). Also the one ' +
      'most likely to arrive when Landfall is already stopped — 035\'s Budget Action stops ' +
      'compute at exactly this threshold — included anyway because it costs nothing and ' +
      'covers the window before that action takes effect.',
  },
]);

// DELIBERATELY EXCLUDED (contracts/alarm-allowlist.md §4), recorded so the
// absences are decisions rather than oversights:
//
//   * Budget @ 50% and @ 80% — informational, not actionable. Email-only. Opening
//     an incident for "you have spent $100 of $200" is exactly the cry-wolf
//     failure SC-006 forbids.
//   * `landfall-sns-delivery-failure` — excluded BY CONSTRUCTION, not by policy.
//     It publishes to `landfall-selfmon-gap-alerts`, a separate topic with no
//     HTTPS subscriber, so it is structurally unable to reach this endpoint.
//     Listing it here would be misleading.
//   * CloudWatch `INSUFFICIENT_DATA` on any alarm — not a failure. Handled in
//     `normalize.ts` as neither raise nor recover.
//   * Everything else that arrives on the topic — verified, then audited as
//     `selfmon.alert.ignored` and dropped with 200. Not silent: a new alarm's
//     existence stays discoverable in the audit log without being disruptive.
//     This is the default-deny posture (Principle II).
