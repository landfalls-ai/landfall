// freshness.ts — FR-004's age, attached to every read (Landfall Edge T049).
//
// THE REQUIREMENT IS NOT "SHOW A SPINNER WHEN OFFLINE". FR-004 and US1 AS4 are
// specific: with the control plane unreachable, the investigator sees the LAST
// KNOWN STATE, CLEARLY MARKED AS STALE — not an error, not an empty view, not a
// loading state. `data-model.md` §10 states the mirror's half of that in one
// line: *"`readFrame` already carries `freshnessMs`; the mirror must SURFACE it
// rather than silently serving stale state as current."*
//
// ⚠️ THERE ARE TWO DIFFERENT AGES HERE AND CONFLATING THEM IS THE BUG THIS FILE
// EXISTS TO PREVENT.
//
//   1. THE FRAME'S OWN `freshnessMs`, computed server-side, is the age of the
//      NEWEST TIMELINE EVENT (`room-state.port.ts`'s `lastOccurredMs`). A quiet
//      incident with no new events for ten minutes has a large one and is
//      perfectly current. It answers "how long since anything happened".
//   2. THE MIRROR'S AGE is how long since THIS daemon last heard from the
//      control plane. A partition makes it grow without bound while the frame's
//      own number is frozen at whatever it was when the connection died.
//
// Serving (1) as though it were (2) is precisely "serving stale state as
// current": during a partition the frame's number stops moving, so a panel
// rendering it would show a confidently small, permanently wrong age. So
// {@link aged} computes (2) and carries (1) alongside it, and the panel labels
// the read with (2).
import type { Aged } from '../ipc/protocol';

export interface FreshnessInputs {
  /** The mirror's head sequence for this incident. `-1` when nothing is
   * mirrored yet — a real and honest state, never rendered as `0`. */
  asOfSeq: number;
  /** When the mirror last successfully synced with the control plane, in epoch
   * ms. `undefined` means "never", which is NOT the same as "a long time ago"
   * and must not be collapsed into it. */
  lastSyncedAtMs?: number;
  /** Is the daemon connected to the control plane right now? */
  connected: boolean;
  now: number;
}

/**
 * Wrap a locally-served value with its age and its staleness.
 *
 * `stale` is TRUE whenever the daemon is not currently connected — including
 * the instant the socket drops, before any measurable time has passed. Staleness
 * is a statement about whether the value is being kept current, not about how
 * old it is; a value that nothing is updating any more is stale at age zero.
 */
export function aged<T>(value: T, inputs: FreshnessInputs): Aged<T> {
  return {
    value,
    asOfSeq: inputs.asOfSeq,
    freshnessMs: mirrorAgeMs(inputs),
    stale: !inputs.connected,
  };
}

/**
 * How old the mirror's knowledge is, in ms.
 *
 * `Number.POSITIVE_INFINITY` when the mirror has never synced. That is
 * deliberately not `0` and not `-1`: `0` would read as "current" — the single
 * most dangerous possible answer — and `-1` would silently sort ahead of every
 * real age. Infinity is the only value that cannot be mistaken for fresh, and it
 * is already the value `EdgeDaemon.status()` reports for an unconnected daemon.
 *
 * A clock that moved BACKWARD since the last sync produces a negative
 * difference; it is clamped to `0` rather than reported. FR-004's age is a
 * display value, and a negative age tells the investigator nothing true, while
 * "very fresh" at least matches what the `stale` flag is already saying. This is
 * the same asymmetry the retention reaper takes (`store.ts`: a backward clock
 * jump means do not purge) — never let a wrong clock produce a confident wrong
 * action.
 */
export function mirrorAgeMs(inputs: Pick<FreshnessInputs, 'lastSyncedAtMs' | 'now'>): number {
  if (inputs.lastSyncedAtMs === undefined) return Number.POSITIVE_INFINITY;
  return Math.max(0, inputs.now - inputs.lastSyncedAtMs);
}

/** Human-facing age, for the panel's stale badge. Kept here rather than in the
 * renderer so the daemon and the panel can never disagree about what "4m ago"
 * means. */
export function describeAge(ageMs: number): string {
  if (!Number.isFinite(ageMs)) return 'never synced';
  const seconds = Math.floor(ageMs / 1000);
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
