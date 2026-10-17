// oncall-types.ts — the provider-NEUTRAL on-call read shapes (pluggable-core US4,
// research.md R18). These used to live in `pagerduty-adapter.ts`; they moved here
// so `OnCallProvider` (`./oncall-provider.ts`) can be typed over them without
// naming one vendor, and `pagerduty-adapter.ts` re-exports every one of them so
// its existing importers keep compiling unchanged.
//
// Deliberately flat, libs/integrations-local shapes — NOT libs/oncall's
// ScheduleResolution/ScheduleShift (already shipped, different shapes;
// libs/integrations cannot and must not import @landfall/oncall, because that
// lib's escalation logic is what consumes these reads). The `Pd*` names are kept
// as-is for compatibility: they name the SHAPE PagerDuty first produced, and every
// provider maps its own payload onto that shape.

/** One resolved on-call responder (read-only projection of a provider's on-call list). */
export interface OnCallReadResponder {
  id: string;
  name: string;
  email?: string;
  role: 'primary' | 'secondary' | 'other';
  escalationPolicyRef: string;
}

export interface OnCallReadResult {
  responders: OnCallReadResponder[];
  outcome: 'resolved' | 'no-oncall';
}

export interface OnCallQuery {
  escalationPolicyIds?: string[];
  serviceIds?: string[];
}

/** One shift on a schedule — a flat, adapter-local shape (see header note). */
export interface PdScheduleShift {
  responders: OnCallReadResponder[];
  startsAt: string; // ISO8601, passed through verbatim
  endsAt: string;
}

export type PdScheduleOutcome = 'resolved' | 'no-coverage' | 'lookup-failed';

export interface PdScheduleResult {
  scheduleId: string;
  outcome: PdScheduleOutcome;
  current: PdScheduleShift | null;
  next: PdScheduleShift | null;
}

export interface ScheduleQuery {
  scheduleIds: string[];
  /** Horizon for the "next" shift lookahead; a caller-supplied default is applied if absent. */
  sinceIso?: string;
  untilIso?: string;
}

export interface PdEscalationLevel {
  level: number; // 1-based, ascending — renumbered over non-empty rules only
  responders: OnCallReadResponder[];
  /** EVERY schedule id that fed this level's responders (one entry per distinct
   * schedule target — a split/follow-the-sun level commonly has more than one).
   * Lets a caller fetch the FULL current+next shift detail (with boundary timing)
   * for this level via `readSchedules`, which this level's own `responders` alone
   * don't carry (no shift start/end here). Absent/empty for a user-only level.
   * Corrected from an earlier single-`scheduleId` field (PR review finding): that
   * shape silently dropped any level fed by more than one schedule. */
  scheduleIds?: string[];
  /** This level's own ack wait in minutes (native policies,
   * specs/20261017-130858-native-oncall). Absent for PagerDuty. */
  waitMinutes?: number;
  /** A native step that resolved to nobody. Only a `stableLevels` result
   * carries one, with `responders: []`. */
  skipped?: { reason: 'nobody-on-call'; scheduleIds: string[]; scheduleNames?: string[] };
}

export interface PdEscalationPolicyResult {
  policyId: string;
  levels: PdEscalationLevel[];
  /** Native policies: level numbers are stable (`repeatIndex * steps + step`),
   * skipped levels are kept, and callers must not renumber. Absent for PagerDuty. */
  stableLevels?: boolean;
}

export interface EscalationPolicyQuery {
  policyIds: string[];
}
