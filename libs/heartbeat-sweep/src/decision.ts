// decision.ts — specs/067-heartbeat-sweep (epic #199, story #226), research.md R1a.
//
// PURE. No I/O, no NestJS — a heartbeat with `lastSeenAt === null` is silent from
// `registeredAt + expectedIntervalSeconds + graceSeconds` (spec.md Edge Cases: a never-pinged
// heartbeat is not given an unbounded grace period beyond what was configured); otherwise silent
// from `lastSeenAt + expectedIntervalSeconds + graceSeconds`.

/** `true` iff the heartbeat is silent (past its interval+grace deadline) at `now`. */
export function isHeartbeatSilent(
  lastSeenAt: Date | null,
  registeredAt: Date,
  expectedIntervalSeconds: number,
  graceSeconds: number,
  now: Date,
): boolean {
  const anchor = lastSeenAt ?? registeredAt;
  const deadline = anchor.getTime() + (expectedIntervalSeconds + graceSeconds) * 1000;
  return now.getTime() > deadline;
}

/** The anchor `isHeartbeatSilent` computed the deadline from — `lastSeenAt` when the heartbeat has
 * ever been pinged, else `registeredAt`. Exposed so the trigger builder can fold it into a stable
 * `deliveryId` (research.md R2): while this anchor stays unchanged, the heartbeat's silence is the
 * SAME continuous episode. */
export function silenceAnchor(lastSeenAt: Date | null, registeredAt: Date): Date {
  return lastSeenAt ?? registeredAt;
}
