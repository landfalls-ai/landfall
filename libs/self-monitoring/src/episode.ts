// episode.ts — alarm identity and the episode state machine (T035).
//
// data-model.md §5. The whole of FR-003 (a repeat appends, it does not create),
// FR-004 (a recovery never closes anything) and FR-013 (a flap stays in one room)
// falls out of this one pure machine. Episode states are DERIVED — a fold over
// the timeline — never stored, so there is no state to drift or migrate.

import { SELFMON_EVENT_TYPES } from './events';

/** Inputs to the episode key. */
export type AlarmKeyInput =
  | { shape: 'cloudwatch-alarm'; alarmArn?: string; alarmName: string }
  | { shape: 'aws-budgets'; budgetName: string; thresholdPct: string };

/**
 * The episode identity (data-model.md §4.2).
 *
 * `AlarmArn` for CloudWatch alarms — globally unique, and stable across renames
 * of everything except the alarm itself. AWS Budgets notifications carry no ARN
 * at all, so their key is synthesized as `budget:<name>:<pct>`; the percentage is
 * part of the key on purpose, because 50%, 80% and 100% of a budget are three
 * genuinely different events and must not collapse into one episode.
 *
 * Falls back to `alarm:<name>` only when a CloudWatch payload has no `AlarmArn`.
 * That is weaker (a name is not globally unique) but it is the honest best key
 * available, and it still dedups correctly within one account+region.
 */
export function deriveAlarmKey(input: AlarmKeyInput): string {
  if (input.shape === 'aws-budgets') {
    return `budget:${input.budgetName}:${input.thresholdPct}`;
  }
  return input.alarmArn && input.alarmArn.length > 0
    ? input.alarmArn
    : `alarm:${input.alarmName}`;
}

/** The derived episode state for one `alarmKey`. */
export type EpisodeState = 'NONE' | 'OPEN_ALARMING' | 'OPEN_RECOVERED';

/** A timeline event, reduced to what the episode fold needs. */
export interface EpisodeEvent {
  type: string;
}

/**
 * Folds an OPEN incident's timeline into its episode state.
 *
 * Only meaningful for an incident that is still open — a human setting the
 * status to resolved/closed ENDS the episode, and that check belongs to the
 * caller's query (data-model.md §4.2), not to this fold.
 */
export function deriveEpisodeState(events: readonly EpisodeEvent[]): EpisodeState {
  let state: EpisodeState = 'NONE';
  for (const event of events) {
    if (event.type === SELFMON_EVENT_TYPES.ALERT_RAISED) {
      state = 'OPEN_ALARMING';
    } else if (event.type === SELFMON_EVENT_TYPES.ALERT_RECOVERED) {
      // Only a recovery of an already-open episode is meaningful; a stray
      // recovery on a stream that never raised leaves the state alone.
      if (state === 'OPEN_ALARMING') {
        state = 'OPEN_RECOVERED';
      }
    }
  }
  return state;
}

/** What the ingest path should do with one normalized alert. */
export type EpisodeAction =
  /** No open episode → create a brand-new incident (FR-001). */
  | { kind: 'create' }
  /** An episode is open → append, never create (FR-003 / FR-013). */
  | { kind: 'append_raise'; repeat: true }
  /** An OK arrived for an open episode → append; status stays untouched (FR-004). */
  | { kind: 'append_recover' }
  /**
   * FR-012's circuit breaker: too many NEW incidents for this key in 24h. The
   * alert is still recorded — appended to the newest existing incident — because
   * dropping it silently would be worse than the noise it prevents.
   */
  | { kind: 'circuit_breaker' }
  /** Nothing to do (e.g. a recovery with no episode to recover). */
  | { kind: 'noop'; reason: 'no_open_episode' };

export interface EpisodeRouteInput {
  /** What the notification represents. */
  alert: 'raise' | 'recover';
  /** Whether an OPEN incident already exists for this `alarmKey`. */
  hasOpenEpisode: boolean;
  /** New incidents created for this `alarmKey` in the rolling 24h window. */
  incidentsInWindow: number;
  /** `SELFMON_MAX_INCIDENTS_PER_DAY`. */
  maxIncidentsPerDay: number;
  /** Whether ANY incident exists for this key to append the throttled alert to. */
  hasAnyIncident: boolean;
}

/**
 * The pure routing decision. Every row of data-model.md §5's transition table is
 * covered by `test/episode.spec.ts`.
 */
export function routeEpisode(input: EpisodeRouteInput): EpisodeAction {
  if (input.alert === 'recover') {
    return input.hasOpenEpisode
      ? { kind: 'append_recover' }
      : { kind: 'noop', reason: 'no_open_episode' };
  }

  // A repeat (or a flap back to ALARM after a recovery) appends to the SAME
  // incident. This is what bounds the loop's output at one incident per alarm
  // per human-resolution cycle (research.md Decision 9 brake 2).
  if (input.hasOpenEpisode) {
    return { kind: 'append_raise', repeat: true };
  }

  // The breaker holds even if someone later allow-lists a 1-minute alarm — it
  // depends on no assumption about upstream alarm configuration (brake 3).
  if (input.incidentsInWindow >= input.maxIncidentsPerDay && input.hasAnyIncident) {
    return { kind: 'circuit_breaker' };
  }

  return { kind: 'create' };
}
