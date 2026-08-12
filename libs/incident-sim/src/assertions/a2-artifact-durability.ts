// a2-artifact-durability.ts — FR-009: every `upload_artifact` tool call MUST
// return 2xx AND produce a durable, retrievable record. Per `ArtifactsService`
// (feature 025), the durable record is EVENT-SOURCED — an `artifact.shared`
// timeline event appended AFTER the object-store write succeeds — not a
// database row (there is no artifact table in the schema at all, confirmed
// against libs/persistence/prisma/schema.prisma). A storage failure therefore
// leaves NO timeline trace.
//
// CORRECTION vs. an earlier draft: `AuditLogEntry.outcome` is a Prisma enum
// with exactly two values, `allowed`/`denied` (schema.prisma) — an
// AUTHORIZATION decision, not a request-success/failure signal. It is NOT
// guaranteed to read `'failure'` for a downstream S3 exception thrown after
// authorization already succeeded (that failure surfaces in application logs,
// not necessarily as a distinct `outcome` value here). This assertion
// therefore does NOT assume a specific `outcome` value when looking for a
// correlated audit row — it matches on `targetType`/`action` only, and falls
// back to citing the incident row when no more specific row is found. Whether
// this table's `outcome` enum should gain a third value (or whether a failed
// write shows as `allowed` today) is a real open question worth its own
// follow-up, not something this assertion overclaims.
import type { HarnessRun, PitfallAssertion } from '../types';
import { eventsOfType, evidence } from './timeline-helpers';

export function assertArtifactDurability(run: HarnessRun): PitfallAssertion {
  const uploadCalls = run.toolCallLog.filter((c) => c.tool === 'upload_artifact');
  if (uploadCalls.length === 0) {
    return { id: 'A2', verdict: 'pass', evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }), shortfall: null };
  }

  const sharedEvents = eventsOfType(run.events, 'artifact.shared');

  for (const call of uploadCalls) {
    const result = call.result as { error?: string; text?: string } | undefined;
    if (result?.error) {
      const relatedAuditRow = run.dbSnapshot.auditLog.find(
        (a) => a.action === 'POST' && String(a.targetType ?? '').toLowerCase().includes('artifact'),
      );
      return {
        id: 'A2',
        verdict: 'fail',
        evidence: relatedAuditRow
          ? evidence({ dbRow: { table: 'AuditLogEntry', id: relatedAuditRow.id } })
          : evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
        shortfall: `upload_artifact call at ${call.atMs}ms returned an error ("${result.error}") and produced no artifact.shared event — no durable record of this upload exists anywhere`,
      };
    }
  }

  // Every call looked successful — now require the durable record to actually
  // exist for EACH of them, not just count-match (a false-positive count match
  // would hide a real defect where the tool call succeeds but the event never
  // lands).
  if (sharedEvents.length < uploadCalls.length) {
    return {
      id: 'A2',
      verdict: 'fail',
      evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
      shortfall: `${uploadCalls.length} upload_artifact call(s) returned success but only ${sharedEvents.length} artifact.shared event(s) exist on the timeline — a durable record is missing for at least one upload`,
    };
  }

  return { id: 'A2', verdict: 'pass', evidence: evidence({ seq: sharedEvents.at(-1)?.seq }), shortfall: null };
}
