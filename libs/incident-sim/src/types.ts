// types.ts — the shared input/output shapes every assertion closes over
// (contracts/incident-sim-and-override.md §7, data-model.md §§1-2).
//
// `events` uses the canonical `TimelineEvent` DTO from `@landfall/contracts`
// rather than a lib-local minimal subset (the pattern `@landfall/vetting` and
// `@landfall/remediation` each use for their OWN narrower event-type union) —
// this library is deliberately cross-cutting (it reads vetting, remediation,
// widget, and artifact events together), so importing the one canonical DTO is
// simpler than re-deriving a fourth local subset of the same shape.
import type { TimelineEvent } from '@landfall/contracts';
import type { AuditLogEntry, Incident, IncidentMetrics } from '@landfall/persistence';

/** A stable id for each of the 8 standing pitfall assertions (spec.md FR-008–015). */
export type AssertionId = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8';

/**
 * One assertion's verdict. `evidence` MUST carry at least one of `seq`/`dbRow`
 * on every verdict, pass or fail (FR-032) — an assertion that reports only
 * pass/fail is not actionable at 3am.
 */
export interface PitfallAssertion {
  id: AssertionId;
  verdict: 'pass' | 'fail';
  evidence: { seq?: number; dbRow?: { table: string; id: string } };
  /** Human-readable reason on `fail`; `null` on `pass`. */
  shortfall: string | null;
}

/** One tool call the scripted edge investigator made, in order. */
export interface ToolCallLogEntry {
  tool: string;
  args: unknown;
  result: unknown;
  atMs: number;
}

/** Row state the timeline alone cannot show (data-model.md §2's whole point —
 * a failed artifact share leaves a trace ONLY in `AuditLogEntry`, never in the
 * timeline, since the `artifact.shared` event is appended after the object-
 * store write succeeds and never appended at all when it doesn't). */
export interface DbSnapshot {
  incident: Incident;
  incidentMetrics: IncidentMetrics;
  auditLog: AuditLogEntry[];
}

/** The single input shape every assertion in this library closes over. */
export interface HarnessRun {
  events: TimelineEvent[];
  toolCallLog: ToolCallLogEntry[];
  dbSnapshot: DbSnapshot;
}

/** A pure, deterministic predicate: same `HarnessRun` in, same verdict out —
 * no wall-clock, no randomness, no I/O (FR-004). */
export type Assertion = (run: HarnessRun) => PitfallAssertion;
