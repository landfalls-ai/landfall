// reconcile.ts — the retrospective gap diff (US3 / FR-011, T043).
//
// This is the function that makes SILENCE DISTINGUISHABLE FROM HEALTH. Without
// it, "no self-monitoring incidents this week" is ambiguous between "nothing
// fired" and "the delivery path has been broken since Tuesday" — and a
// monitoring feature whose failure mode is indistinguishable from success is
// worse than no feature at all.
//
// It closes the outage window RETROSPECTIVELY, once Landfall is back. Nothing
// closes it in real time; that is a property of the problem (a system cannot
// record its own unavailability), and the real-time half lives OUTSIDE Landfall
// in the email subscription and the SNS delivery-failure alarm (research.md
// Decision 12).

/** A `→ ALARM` transition as CloudWatch's own alarm history records it. */
export interface AlarmHistoryTransition {
  alarmName: string;
  alarmKey: string;
  /** When AWS says the alarm entered ALARM. */
  transitionedAt: string;
}

/** A `selfmon.alert.raised` event Landfall actually recorded. */
export interface RecordedRaise {
  alarmKey: string;
  /** The `firedAt` from the recorded payload. */
  firedAt: string;
}

export interface GapFinding {
  alarmKey: string;
  alarmName: string;
  missedTransitionAt: string;
}

export interface DiffOptions {
  /** Only consider transitions inside this window (default: the last 24h). */
  windowStart: Date;
  windowEnd: Date;
  /**
   * How close a recorded raise must be to a transition to count as "the same
   * one". CloudWatch's `StateChangeTime` and our `firedAt` come from the same
   * field, so this only absorbs clock/formatting slop — 60s is generous.
   */
  toleranceMs?: number;
}

export const DEFAULT_MATCH_TOLERANCE_MS = 60_000;

/**
 * Diffs what AWS knows against what Landfall recorded.
 *
 * A `→ ALARM` transition AWS knows about, inside the window, with no
 * `selfmon.alert.raised` event within tolerance, is a GAP: Landfall was unable to
 * record it. Pure and idempotent — running it repeatedly over the same inputs
 * yields the same findings, so the caller can safely re-run every 15 minutes and
 * de-duplicate on `(alarmKey, missedTransitionAt)`.
 */
export function diffAlarmHistory(
  transitions: readonly AlarmHistoryTransition[],
  recorded: readonly RecordedRaise[],
  options: DiffOptions,
): GapFinding[] {
  const tolerance = options.toleranceMs ?? DEFAULT_MATCH_TOLERANCE_MS;
  const start = options.windowStart.getTime();
  const end = options.windowEnd.getTime();

  const recordedByKey = new Map<string, number[]>();
  for (const raise of recorded) {
    const at = Date.parse(raise.firedAt);
    if (Number.isNaN(at)) {
      continue;
    }
    const list = recordedByKey.get(raise.alarmKey) ?? [];
    list.push(at);
    recordedByKey.set(raise.alarmKey, list);
  }

  const gaps: GapFinding[] = [];
  const seen = new Set<string>();

  for (const transition of transitions) {
    const at = Date.parse(transition.transitionedAt);
    if (Number.isNaN(at) || at < start || at > end) {
      continue; // outside the window — not this sweep's business
    }

    const candidates = recordedByKey.get(transition.alarmKey) ?? [];
    const matched = candidates.some((recordedAt) => Math.abs(recordedAt - at) <= tolerance);
    if (matched) {
      continue;
    }

    // Idempotent within one sweep: AWS can report the same transition more than
    // once across paginated history pages.
    const dedupKey = `${transition.alarmKey}@${at}`;
    if (seen.has(dedupKey)) {
      continue;
    }
    seen.add(dedupKey);

    gaps.push({
      alarmKey: transition.alarmKey,
      alarmName: transition.alarmName,
      missedTransitionAt: new Date(at).toISOString(),
    });
  }

  return gaps;
}
