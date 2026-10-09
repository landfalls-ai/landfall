// guardrail-decisions.service.ts — recording a Full-tier (or Default-tier)
// guardrail permission decision (Landfall Edge T164/T165/T166/T167;
// `contracts/control-plane.md` §7, `data-model.md` §11, FR-038).
//
// ⚠️ THE DECISION ITSELF WAS ALREADY TAKEN, LOCALLY, ON THE INVESTIGATOR'S
// MACHINE. This service does not decide anything: Appendix A6, SC-008 and FR-013
// each forbid a network round-trip on a per-tool-call path, so what crosses the
// wire is the RECORD of an allow/deny, not a request for one. That is the
// recorded Principle-IV deviation (plan.md Complexity Tracking) and it is why
// every write here is idempotent — an at-least-once flush after a partition
// arrives in bursts and retries.
//
// ── TWO RECORDS, AND ONLY ONE OF THEM IS THE COPY OF RECORD (T165) ─────────
//
// This follows the shipped `SignalsService` pattern exactly, which settled the
// same question in the same direction: the AUDIT ENTRY is the durable,
// hash-chained copy of record, and the TIMELINE EVENT is a best-effort
// room-visible MIRROR. They are not redundant.
//
//   • the audit log is tamper-evident and complete, and it is
//     owner/admin-restricted (`apps/core-api/src/audit/audit-query.service.ts`);
//   • the timeline event is the ONLY way an ordinary investigator sees why THEIR
//     OWN agent was refused. Without it, the person the refusal happened to is
//     the one person who cannot read it.
//
// ── T164: ONE ACTION NAME, BOTH OUTCOMES ──────────────────────────────────
//
// `edge.action.decided` with `outcome: 'allowed' | 'denied'`. **Writing on
// `allowed` too is what makes it "every permission decision"** — an audit log
// holding only refusals cannot answer "did the guardrail run at all", which is
// the question somebody asks after an incident where nothing was refused.
//
// ⚠️ AND NEVER THE RAW COMMAND. `targetId` is `'<tool>:<classification>'` and
// the metadata carries a rule id and the RULE'S OWN reason. `data-model.md` §11:
// *"Never the raw command — classification + rule id only."* The schema makes
// that structurally true on the wire (`ActionDecisionSchema` has no field wide
// enough); this file keeps it true on the way into a log that cannot be edited
// afterwards.
import { Injectable, Logger } from '@nestjs/common';
import { AuditService, setActiveSpanAttribute } from '@landfall/observability';
import type { ActionDecision } from '@landfall/contracts';

import { IncidentsService } from '../incidents/incidents.service';
import { edgeSpan } from './edge-telemetry';
import { errorMessage } from '../common/error-message';

/** The room-visible mirror's event type (`data-model.md` §2). */
export const EDGE_ACTION_REFUSED = 'edge.action.refused';

/** The audit action name (`data-model.md` §11). ONE name for both outcomes. */
export const EDGE_ACTION_DECIDED = 'edge.action.decided';

/**
 * The SYSTEM actor the room-visible mirror is appended under.
 *
 * ⚠️ SYSTEM, NOT THE AGENT AND NOT THE HUMAN. The refusal is Landfall's act, not
 * the agent's — attributing it to the agent would put "the agent refused itself"
 * on a shared timeline, and attributing it to the human would say a person made
 * a decision a rule made. `SignalsService` uses the same shape for the same
 * reason (`'signals-proxy'`).
 */
export const GUARDRAIL_SYSTEM_ACTOR = 'edge-guardrail';

export interface DecisionContext {
  tenantId: string;
  slug: string;
  incidentId: string;
  /** The verified session subject. NEVER from the body. */
  humanActorId: string;
  /** The server-issued instance id from `edge/join`, checked against a live
   * grant before this service is reached. */
  agentInstanceId: string;
  /** `'<tool>:<classification>'` — computed on the daemon, bounded by
   * `auditTargetId`'s sanitizer, and re-bounded here. */
  targetId: string;
  /** T174 (4): which enforcement the session actually had, so FR-038's "every
   * permission decision" does not silently mean "every Full-tier one". */
  enforcement: 'blocking' | 'advisory';
}

@Injectable()
export class GuardrailDecisionsService {
  private readonly logger = new Logger(GuardrailDecisionsService.name);

  constructor(
    private readonly audit: AuditService,
    private readonly incidents: IncidentsService,
  ) {}

  /**
   * Record one decision.
   *
   * ⚠️ THE AUDIT WRITE IS *NOT* BEST-EFFORT HERE, UNLIKE `SignalsService`'S.
   * That service audits a read it has already performed, so swallowing a failed
   * audit costs a log line. This route's ONLY purpose is to durably record a
   * decision that has already taken effect on somebody's laptop — if the write
   * fails and the route returns 202, the daemon acks and drops the entry, and
   * the refusal exists nowhere. So a failed audit write PROPAGATES, the route
   * answers 5xx, and the spool retries under the same idempotency key.
   *
   * The timeline mirror is the opposite: best-effort by design (T165), because
   * it is a convenience copy of something already durable.
   */
  async record(context: DecisionContext, decision: ActionDecision): Promise<void> {
    // T218 — THE allow/deny/require-human COUNTER. `decision.outcome` and
    // `decision.classification` are both closed server-side enums
    // (`edge-guardrail.ts`), which is exactly why they are safe here and
    // `targetId` — `'<tool>:<classification>'`, half of it a tool NAME the
    // daemon computed — is not. `enforcement` rides along because T174 (4)'s
    // whole point is that "denied" on an advisory session and "denied" on a
    // blocking one are different facts.
    return edgeSpan(
      'edge.guardrail.decide',
      {
        incidentId: context.incidentId,
        humanActorId: context.humanActorId,
        agentInstanceId: context.agentInstanceId,
        enforcement: context.enforcement,
        classification: decision.classification,
        ...(decision.ruleId ? { ruleId: decision.ruleId } : {}),
      },
      async () => {
        setActiveSpanAttribute('edge.outcome', decision.outcome);
        await this.recordImpl(context, decision);
      },
    );
  }

  private async recordImpl(context: DecisionContext, decision: ActionDecision): Promise<void> {
    await this.audit.record({
      tenantId: context.tenantId,
      // The ACTING entity is the agent — the human survives in metadata. Same
      // split `SignalsService.writeAuditEntry` makes for a proxied signal call,
      // and `ActorType` already has `agent`.
      actorType: 'agent',
      actorId: context.agentInstanceId,
      action: EDGE_ACTION_DECIDED,
      targetType: 'agent_action',
      targetId: context.targetId,
      outcome: decision.outcome,
      metadata: {
        humanActorId: context.humanActorId,
        agentInstanceId: context.agentInstanceId,
        incidentId: context.incidentId,
        classification: decision.classification,
        ...(decision.ruleId ? { ruleId: decision.ruleId } : {}),
        ...(decision.reason ? { reason: decision.reason } : {}),
        // ⚠️ NOT COSMETIC. A `true` here says this entry was NOT tamper-evident
        // between `decidedAt` and its arrival — the recorded Principle-IV
        // deviation, made visible in the log rather than hidden in it.
        decidedOffline: decision.decidedOffline,
        decidedAt: decision.decidedAt,
        decisionId: decision.decisionId,
        // T174 (4): an advisory session recorded a decision it did not enforce,
        // and the record says so.
        enforcement: context.enforcement,
      },
    });

    if (decision.outcome === 'denied') {
      await this.appendRefusedTimelineEvent(context, decision);
    }
  }

  /**
   * The room-visible mirror (T165).
   *
   * ⚠️ BEST-EFFORT AND OPTIMISTICALLY CONCURRENT, copied in shape from
   * `SignalsService.appendDeniedTimelineEvent`: read the head, append at
   * `MAX(seq)+1`, retry a bounded number of times when somebody else won the
   * race. Five attempts, then a warning — never a throw. The durable copy is
   * already written by the time this runs, so a failure here loses a
   * convenience, not a record.
   *
   * ⚠️ AND IT CARRIES THE SAME BOUNDED FIELDS AS THE AUDIT ENTRY. A timeline
   * payload is readable by every participant in the room, including guests; it
   * is the LAST place a raw command should appear, and nothing here can put one
   * there because nothing upstream ever had one.
   */
  private async appendRefusedTimelineEvent(
    context: DecisionContext,
    decision: ActionDecision,
  ): Promise<void> {
    const payload = {
      humanActorId: context.humanActorId,
      agentInstanceId: context.agentInstanceId,
      classification: decision.classification,
      ...(decision.ruleId ? { ruleId: decision.ruleId } : {}),
      ...(decision.reason ? { reason: decision.reason } : {}),
      decidedOffline: decision.decidedOffline,
      enforcement: context.enforcement,
    };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const timeline = await this.incidents.getTimeline(context.slug, context.incidentId);
        const expectedSeq = timeline.length
          ? Math.max(...timeline.map((event) => event.seq ?? 0)) + 1
          : 0;
        await this.incidents.appendSystemEvent(
          context.slug,
          context.incidentId,
          { type: EDGE_ACTION_REFUSED, expectedSeq, payload },
          GUARDRAIL_SYSTEM_ACTOR,
        );
        return;
      } catch (error) {
        if (attempt === 4) {
          this.logger.warn(
            `Failed to append ${EDGE_ACTION_REFUSED} timeline event: ${
              errorMessage(error)
            }`,
          );
        }
      }
    }
  }
}
