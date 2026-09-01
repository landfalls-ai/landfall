// flush.ts — getting a local guardrail decision onto the durable queue
// (Landfall Edge T160/T164; plan.md's recorded Principle-IV deviation).
//
// ⚠️ THE DEVIATION IN ONE PARAGRAPH, SO THIS FILE IS NOT READ AS AN OPTIMIZATION.
// The Full-tier guardrail's audit entry is written ASYNCHRONOUSLY, AT-LEAST-ONCE,
// rather than synchronously into the tamper-evident hash chain at decision time.
// A refusal decided during a partition is therefore NOT TAMPER-EVIDENT UNTIL IT
// FLUSHES, and a laptop wiped before it reconnects loses it entirely (bounded by
// FR-014's 7-day window). That is a real, recorded cost. It is accepted because
// every alternative is worse: a remote PDP violates A6 outright and blows SC-008
// on any real network; skipping the audit log and using the timeline only gives
// up hash-chaining, which `SignalsService` already settled in the opposite
// direction; and blocking the tool call until the audit write confirms makes a
// Landfall outage stop the investigator's work, contradicting FR-040 and SC-012.
//
// ⚠️ `decidedOffline` IS COMPUTED HERE AND IS NOT COSMETIC. It is the field that
// makes the deviation VISIBLE in the audit log rather than hidden in it: a `true`
// says this entry was not tamper-evident between `decidedAt` and its arrival, and
// a reader of the record is entitled to know that. Computed at DECISION time,
// never at flush time — a decision taken during a partition and flushed an hour
// later is still a decision taken during a partition.
import { randomUUID } from 'node:crypto';

import type { ActionDecision } from '@landfall/contracts';

import type { Spool } from '../spool/spool';
import { SpoolFullError } from '../spool/spool';
import { auditTargetId, decisionRecord, type PdpDecision } from './pdp';

export interface FlushDeps {
  spool: Spool;
  incidentId: () => string | undefined;
  /** Is the control plane reachable right now? Read at DECISION time — see the
   * header. */
  connected: () => boolean;
  /** Wake the outbound drain. Fire-and-forget. */
  drain: () => void;
  now?: () => Date;
  log?: (message: string, error?: unknown) => void;
}

export type FlushOutcome =
  /** Queued and durable (`accept` fsyncs before it returns). */
  | { outcome: 'queued'; decision: ActionDecision }
  /** Nothing to record: `not-applicable`, or `held-for-human` (T166 — a human's
   * answer is recorded against THEIR identity by the approval path, never here
   * under `actorType: 'agent'`). */
  | { outcome: 'not-recorded'; reason: string }
  /** The spool refused. REFUSED, not dropped, and surfaced — SC-011's rule. */
  | { outcome: 'refused'; reason: string };

/**
 * Queue one decision.
 *
 * ⚠️ SYNCHRONOUS AND NEVER THROWS. It is called from inside the
 * `session/request_permission` handler, which is holding an ACP request open on
 * the investigator's agent's path. An exception here would surface as a tool
 * call that never gets an answer — the exact failure A6 exists to prevent,
 * arrived at from the audit side instead of the decision side.
 */
export function flushDecision(
  decision: PdpDecision,
  call: { name?: string },
  deps: FlushDeps,
): FlushOutcome {
  const now = deps.now ?? ((): Date => new Date());

  const incidentId = deps.incidentId();
  if (!incidentId) {
    // A decision taken with no room joined. The PDP still refused correctly —
    // guardrails are the tenant's, not the incident's — but there is no incident
    // to record it against, and inventing one would put a refusal on somebody
    // else's timeline.
    return { outcome: 'not-recorded', reason: 'not attached to an incident' };
  }

  const record = decisionRecord(decision, {
    decisionId: randomUUID(),
    decidedAt: now().toISOString(),
    decidedOffline: !deps.connected(),
    // The spool's own dedupe key. Distinct from `decisionId` on purpose:
    // `decisionId` identifies the DECISION (and is what the server dedupes on),
    // while this identifies the QUEUE ENTRY. They are 1:1 today and a future
    // batching change would break that, at which point one of them has to be
    // the one the server trusts.
    idempotencyKey: `decision-${randomUUID()}`,
  });

  if (!record) {
    return {
      outcome: 'not-recorded',
      reason:
        decision.outcome === 'held-for-human'
          ? 'a human decision is recorded against that human, by the approval path (T166)'
          : 'no guardrail rule applies to this action',
    };
  }

  try {
    deps.spool.accept({
      incidentId,
      kind: 'action-decision',
      body: {
        targetId: auditTargetId(call.name, record.classification),
        enforcement: decision.enforcement,
        decision: record,
      },
      idempotencyKey: record.idempotencyKey,
    });
    deps.drain();
    return { outcome: 'queued', decision: record };
  } catch (error) {
    if (error instanceof SpoolFullError) {
      // ⚠️ REFUSED, NEVER SILENTLY DROPPED. The tool call was already refused —
      // the investigator's agent is not harmed — but the RECORD of it would
      // vanish, and FR-038's "every permission decision" would quietly become
      // "every permission decision we had room for".
      deps.log?.(`guardrail: could not queue a decision record — ${error.message}`);
      return { outcome: 'refused', reason: error.message };
    }
    deps.log?.('guardrail: could not queue a decision record', error);
    return { outcome: 'refused', reason: error instanceof Error ? error.message : String(error) };
  }
}
