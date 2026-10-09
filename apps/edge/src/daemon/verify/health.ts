// health.ts — the OPERATOR-facing health report for one Edge daemon
// (Landfall Edge T218; constitution Definition of Done, *"observability
// (health/metrics/traces) present"*).
//
// ── WHY THIS IS NOT `status`, AND WHY COLLAPSING THEM WOULD SERVE NEITHER ───
//
// T050's `status` verb is the PANEL's read. It answers "what should I render":
// a connection flag, an age in milliseconds, a set of counters, all raw, all
// un-judged, because the panel is a UI and the person looking at it is the
// person the numbers are about.
//
// This answers a different question, asked by somebody looking at a FLEET: "is
// this daemon healthy, and if not, which component is wrong." The difference is
// judgment. A `freshnessMs` of 400,000 is a number; "the mirror has not synced
// in seven minutes and this daemon is DEGRADED" is a verdict, and a verdict is
// what you can alert on across two hundred laptops without each operator
// re-deriving the thresholds. T218 says the two *"must not be collapsed into one
// thing that serves neither"*, and the failure mode of collapsing them is
// concrete in both directions: the panel would start rendering an operator's
// thresholds at a person who can see for themselves that they are offline, and
// the fleet view would inherit a shape with no verdict in it, which is a
// dashboard of raw numbers nobody can page on.
//
// ── BUT IT IS A PURE FOLD OVER THE SAME `StatusResult` ──────────────────────
//
// Two SOURCES of truth would be the real bug: a daemon reporting healthy to an
// operator while telling its own investigator it is offline is worse than
// either signal alone. So this takes the exact object the `status` verb builds
// and derives from it. Different judgment, one input. The same discipline
// `divergence.ts` states for the server-side folds, applied here.
//
// ── THE READINESS SHAPE, REUSED RATHER THAN REINVENTED ──────────────────────
//
// `libs/observability/src/health/readiness.ts` is the platform's contract for
// "which dependency gates this component" — a keyed check, a verdict, and a
// payload with the diagnosis attached, because *"a probe that never answers is
// worse than one that answers `down`: the orchestrator's own probe timeout fires
// with no diagnosis attached."* The shape is mirrored here rather than imported:
// the daemon does not run Nest, has no Terminus, no HTTP probe and no
// orchestrator, and `ReadinessCheck.probe()` is an async round trip against a
// live dependency — which is exactly what this must NOT be. See the next note.
//
// ⚠️ SYNCHRONOUS AND NETWORK-FREE, LIKE EVERY OTHER READ VERB. `read-verbs.ts`
// is binding: *"Nothing in this file may `await` a network call… a read that
// could block on the network turns 'the office wifi dropped' into a panel that
// spins during an incident."* A health check that probed the control plane would
// be the one read that hangs precisely when the thing it reports on is broken.
// So connectivity is reported from the daemon's OWN observed connection state,
// which is what `live-room.ts` maintains and what actually determines whether
// this daemon is working.
import type { StatusResult } from '../ipc/protocol';

/** Component verdict. Deliberately three-valued: `degraded` is the state a
 * desktop daemon spends most of a partition in, and flattening it into `down`
 * would page somebody for an investigator who is working fine offline — which
 * is the product working as designed (FR-004, SC-011), not an outage. */
export type HealthState = 'ok' | 'degraded' | 'down';

export interface HealthCheck {
  /** Stable key, as `ReadinessCheck.key` is stable. Alert rules bind to this. */
  key: string;
  state: HealthState;
  /** Always present, always actionable. A result with no detail is a result an
   * operator cannot act on — `self-check.ts`'s rule, and the same reason. */
  detail: string;
}

export interface DaemonHealthReport {
  /** The worst component state. `down` if any is down, else `degraded` if any
   * is degraded, else `ok`. */
  state: HealthState;
  /** When this was computed, so a collected report is never mistaken for a live
   * one. */
  observedAt: string;
  daemon: { version: string; pid: number; startedAt: string };
  /** Per-component verdicts, in a fixed order so a diff between two collections
   * is readable. */
  checks: HealthCheck[];
  /**
   * The counters T218 asks for, carried on the report rather than exported to a
   * metrics pipeline.
   *
   * ⚠️ THAT IS A DECISION AND NOT AN OMISSION. This process is a daemon on
   * somebody's laptop: it has no OTLP collector to reach, and giving it one
   * would mean every investigator's machine holding an exporter endpoint and
   * pushing telemetry outbound continuously — a new egress path, on a
   * notarized MDM-deployed binary, for numbers a fleet tool can collect by
   * asking. So the counters travel WITH the verdict, to whoever asked.
   */
  counters: {
    /** Entries queued and not yet published (FR-003/SC-011). */
    spoolPending: number;
    /** Writes the spool REFUSED at its bound. Not the same as a drop: SC-011's
     * restated bound is that a full spool refuses and says so. */
    spoolRefused: number;
    /** FR-013's "drop the capture, never the turn", and FR-009's over-redacted
     * drop. Separate fields because they are different decisions with different
     * fixes. */
    captureDroppedBackpressure: number;
    captureDroppedOverRedacted: number;
    captureErrors: number;
    /** Everything capture was offered, for a denominator — a drop count with no
     * denominator cannot distinguish a broken redactor from a quiet hour. */
    captureOffered: number;
  };
}

/** How stale the mirror may get before this daemon is DEGRADED.
 *
 * Five minutes, and the number is chosen against SC-003 rather than picked: a
 * timeline change is meant to be visible to every participant within 3 seconds,
 * so a mirror that has not moved in five minutes is not "a bit behind", it is
 * two orders of magnitude outside the promise. It is deliberately far above any
 * normal reconnect, because a health signal that flapped on every wifi handoff
 * is a health signal operators mute. */
export const MIRROR_STALE_DEGRADED_MS = 5 * 60 * 1000;

/** Spool depth at which this daemon is DEGRADED. Below the refusal bound on
 * purpose: by the time the spool REFUSES, findings are already being turned
 * away, and a fleet signal that only fires then has told the operator after the
 * loss rather than before it. */
export const SPOOL_PENDING_DEGRADED = 100;

function worst(states: readonly HealthState[]): HealthState {
  if (states.includes('down')) return 'down';
  if (states.includes('degraded')) return 'degraded';
  return 'ok';
}

/**
 * Fold one `StatusResult` into an operator-facing verdict.
 *
 * Pure and synchronous: no I/O, no clock beyond the one passed in, so it is
 * exhaustively testable and cannot be the thing that makes a health read hang.
 */
export function buildDaemonHealth(
  status: StatusResult,
  now: () => number = Date.now,
): DaemonHealthReport {
  const checks: HealthCheck[] = [];

  // 1. Control-plane connectivity.
  //
  // ⚠️ DISCONNECTED IS `degraded`, NEVER `down`, AND THAT IS THE PRODUCT
  // POSITION RATHER THAN LENIENCE. FR-004 and SC-011 promise an investigator
  // keeps working through a partition: reads serve the mirror, writes spool.
  // A daemon that reported `down` while doing exactly what it was designed to do
  // would train operators to ignore the signal, and the one that mattered would
  // be ignored with it.
  checks.push(
    status.controlPlane.connected
      ? { key: 'control-plane', state: 'ok', detail: 'connected' }
      : {
          key: 'control-plane',
          state: 'degraded',
          detail: `not connected${status.controlPlane.reason ? `: ${status.controlPlane.reason}` : ''} — reads serve the local mirror and writes spool (FR-004, SC-011)`,
        },
  );

  // 2. Mirror freshness.
  const freshnessMs = status.mirror.freshnessMs;
  checks.push(
    freshnessMs > MIRROR_STALE_DEGRADED_MS
      ? {
          key: 'mirror',
          state: 'degraded',
          detail: `mirror is ${Math.round(freshnessMs / 1000)}s old at seq ${status.mirror.asOfSeq} (degraded above ${MIRROR_STALE_DEGRADED_MS / 1000}s)`,
        }
      : {
          key: 'mirror',
          state: 'ok',
          detail: `mirror at seq ${status.mirror.asOfSeq}, ${Math.round(freshnessMs / 1000)}s old`,
        },
  );

  // 3. The outbound spool.
  //
  // A REFUSAL IS `down` FOR THIS COMPONENT, not degraded, and the asymmetry with
  // the control-plane check above is deliberate. A partition loses nothing; a
  // refusal means a finding an investigator produced was turned away, which is
  // the one loss SC-011's restated bound admits can happen and the one an
  // operator has to act on rather than wait out.
  const pending = status.capture.pending;
  const refused = status.capture.refusedSpoolFull;
  checks.push(
    refused > 0
      ? {
          key: 'spool',
          state: 'down',
          detail: `${refused} write(s) refused at the spool bound — captured work was turned away (SC-011)`,
        }
      : pending > SPOOL_PENDING_DEGRADED
        ? {
            key: 'spool',
            state: 'degraded',
            detail: `${pending} entries pending publication (degraded above ${SPOOL_PENDING_DEGRADED})`,
          }
        : { key: 'spool', state: 'ok', detail: `${pending} entries pending publication` },
  );

  // 4. Attach tier (FR-032/FR-033).
  //
  // ⚠️ NO HARNESS AT ALL IS `ok`, NOT `down`. An investigator who has not opened
  // a coding agent is not a broken daemon, and reporting one as unhealthy would
  // make this signal fire on every machine every morning. What IS reported is a
  // harness sitting at `detached`, which is a discovered harness that failed to
  // attach — a real fault with a real cause.
  const detached = status.attach.filter((a) => a.tier === 'detached');
  checks.push(
    detached.length > 0
      ? {
          key: 'attach',
          state: 'degraded',
          detail: `${detached.length} discovered harness(es) detached: ${detached.map((a) => a.harnessId).join(', ')}`,
        }
      : {
          key: 'attach',
          state: 'ok',
          detail:
            status.attach.length === 0
              ? 'no harness discovered on this machine'
              : status.attach.map((a) => `${a.harnessId}=${a.tier}`).join(', '),
        },
  );

  // 5. Guardrail rule-set staleness.
  //
  // ⚠️ `inactive` IS `ok` AND `stale` IS `down`, WHICH LOOKS BACKWARDS UNTIL YOU
  // READ IT AS AN OPERATOR. `inactive` means the ORGANIZATION has no guardrails
  // — the default-off posture `guardrail-config.service.ts` is built around, and
  // the common case. Nothing is wrong. `stale` means the org HAS guardrails and
  // this laptop is enforcing an old copy of them: somebody deleted a rule and it
  // is still firing, or added one and it is not. That is a policy surface
  // lying, which is the single most dangerous state this product has —
  // `self-check.ts` says the same thing about a stubbed-green guardrail check.
  const guardrail = status.guardrail.state;
  checks.push(
    guardrail === 'stale'
      ? {
          key: 'guardrail',
          state: 'down',
          detail: `enforcing a stale rule set${status.guardrail.asOf ? ` (as of ${status.guardrail.asOf})` : ''} — the org's current policy is not what this machine applies`,
        }
      : guardrail === 'active'
        ? {
            key: 'guardrail',
            state: 'ok',
            detail: `active${status.guardrail.asOf ? ` as of ${status.guardrail.asOf}` : ''}`,
          }
        : {
            key: 'guardrail',
            state: 'ok',
            detail: 'inactive — this organization has configured no guardrails (default-off)',
          },
  );

  return {
    state: worst(checks.map((c) => c.state)),
    observedAt: new Date(now()).toISOString(),
    daemon: {
      version: status.daemon.version,
      pid: status.daemon.pid,
      startedAt: status.daemon.startedAt,
    },
    checks,
    counters: {
      spoolPending: pending,
      spoolRefused: refused,
      captureDroppedBackpressure: status.capture.droppedForBackpressure,
      captureDroppedOverRedacted: status.capture.droppedOverRedacted,
      captureErrors: status.capture.errors,
      captureOffered: status.capture.offered,
    },
  };
}
