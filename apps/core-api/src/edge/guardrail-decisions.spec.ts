// guardrail-decisions.spec.ts — the guardrail-decision route and its two records
// (Landfall Edge T162/T163/T164/T165/T166/T167; `contracts/control-plane.md` §7,
// `data-model.md` §11, FR-038/FR-050).
//
// ⚠️ THE DECISION WAS ALREADY TAKEN, LOCALLY, BEFORE THIS ROUTE EXISTED. A6,
// SC-008 and FR-013 each forbid a network round-trip on a per-tool-call path, so
// what crosses the wire is the RECORD of an allow/deny, not a request for one.
// That is the recorded Principle-IV deviation, and it is why every write here has
// to be idempotent: an at-least-once flush after a partition arrives in bursts
// and retries.
//
// ⚠️ TWO RECORDS, ONE OF WHICH IS THE COPY OF RECORD (T165). This follows the
// shipped `SignalsService` pattern, which settled the same question in the same
// direction: the AUDIT ENTRY is the durable hash-chained copy, and the TIMELINE
// EVENT is a best-effort room-visible MIRROR. They are not redundant — the audit
// log is owner/admin-restricted (`audit-query.service.ts`), so the timeline event
// is the ONLY way the investigator whose agent was refused can see why.
//
// FAKES RATHER THAN A DATABASE, for `line-claims.spec.ts`'s stated reason: the
// contracts under test — an audit write's SHAPE, an optimistic-concurrency
// append, an ordering — are reproducible in a few lines, and reproducing them is
// what makes the assertions about ordering deterministic rather than a matter of
// timing luck.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ActionDecision } from '@landfall/contracts';
import type { AuditService } from '@landfall/observability';

import {
  EDGE_ACTION_DECIDED,
  EDGE_ACTION_REFUSED,
  GUARDRAIL_SYSTEM_ACTOR,
  GuardrailDecisionsService,
  type DecisionContext,
} from './guardrail-decisions.service';
import type { IncidentsService } from '../incidents/incidents.service';

const CONTEXT: DecisionContext = {
  tenantId: '0199a0f0-0000-7000-8000-0000000000a1',
  slug: 'acme',
  incidentId: '0199a0f0-0000-7000-8000-0000000000a2',
  humanActorId: '0199a0f0-0000-7000-8000-0000000000a3',
  agentInstanceId: '0199a0f0-0000-7000-8000-0000000000a4',
  targetId: 'Bash:infra-mutate',
  enforcement: 'blocking',
};

function decision(overrides: Partial<ActionDecision> = {}): ActionDecision {
  return {
    decisionId: '0199a0f0-0000-7000-8000-0000000000b1',
    outcome: 'denied',
    classification: 'infra-mutate',
    ruleId: 'prod-write-during-incident',
    reason: 'Incident INC-4821 is active; writes to production infrastructure are refused.',
    decidedAt: '2026-08-31T12:00:00.000Z',
    decidedOffline: false,
    idempotencyKey: 'decision-abcd1234',
    ...overrides,
  };
}

interface Recorded {
  audit: Parameters<AuditService['record']>[0][];
  timeline: Array<{ type: string; payload: Record<string, unknown>; actorId: string; expectedSeq: number }>;
}

function harness(options: { auditThrows?: boolean; timelineFailures?: number } = {}): {
  service: GuardrailDecisionsService;
  recorded: Recorded;
} {
  const recorded: Recorded = { audit: [], timeline: [] };
  let failuresLeft = options.timelineFailures ?? 0;

  const audit = {
    record: async (entry) => {
      if (options.auditThrows) throw new Error('audit chain unavailable');
      recorded.audit.push(entry);
    },
  } as AuditService;

  const incidents = {
    getTimeline: async () => recorded.timeline.map((event, index) => ({ seq: index, ...event })),
    appendSystemEvent: async (
      _slug: string,
      _incidentId: string,
      dto: { type: string; expectedSeq: number; payload: Record<string, unknown> },
      actorId: string,
    ) => {
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        throw new Error('seq taken');
      }
      recorded.timeline.push({
        type: dto.type,
        payload: dto.payload,
        actorId,
        expectedSeq: dto.expectedSeq,
      });
      return {} as never;
    },
  } as unknown as IncidentsService;

  return { service: new GuardrailDecisionsService(audit, incidents), recorded };
}

describe('T164 — the audit shape', () => {
  it('writes ONE action name for both outcomes, with the agent as the actor', async () => {
    const { service, recorded } = harness();
    await service.record(CONTEXT, decision());

    expect(recorded.audit).toHaveLength(1);
    const entry = recorded.audit[0]!;
    expect(entry.action).toBe(EDGE_ACTION_DECIDED);
    expect(entry.outcome).toBe('denied');
    // The ACTING entity is the agent — the human survives in metadata. Same
    // split `SignalsService.writeAuditEntry` makes for a proxied signal call.
    expect(entry.actorType).toBe('agent');
    expect(entry.actorId).toBe(CONTEXT.agentInstanceId);
    expect(entry.targetType).toBe('agent_action');
    expect(entry.targetId).toBe('Bash:infra-mutate');
    expect(entry.tenantId).toBe(CONTEXT.tenantId);
  });

  it('writes on ALLOWED too — that is what makes it "every permission decision"', async () => {
    // ⚠️ FR-038. An audit log holding only refusals cannot answer "did the
    // guardrail run at all", which is the question somebody asks after an
    // incident in which nothing was refused.
    const { service, recorded } = harness();
    await service.record(CONTEXT, decision({ outcome: 'allowed', ruleId: undefined, reason: undefined }));
    expect(recorded.audit).toHaveLength(1);
    expect(recorded.audit[0]!.outcome).toBe('allowed');
    // …and no room-visible mirror, because nothing was refused.
    expect(recorded.timeline).toHaveLength(0);
  });

  it('carries the metadata `data-model.md` §11 names, and NEVER a raw command', async () => {
    const { service, recorded } = harness();
    await service.record(CONTEXT, decision());
    const metadata = recorded.audit[0]!.metadata as Record<string, unknown>;

    expect(metadata.humanActorId).toBe(CONTEXT.humanActorId);
    expect(metadata.agentInstanceId).toBe(CONTEXT.agentInstanceId);
    expect(metadata.incidentId).toBe(CONTEXT.incidentId);
    expect(metadata.ruleId).toBe('prod-write-during-incident');
    expect(metadata.classification).toBe('infra-mutate');
    // ⚠️ VISIBLE IN THE LOG RATHER THAN HIDDEN IN IT: a `true` says this entry
    // was not tamper-evident between `decidedAt` and its arrival.
    expect(metadata.decidedOffline).toBe(false);
    // T174 (4): the enforcement mode, so "every permission decision" does not
    // silently mean "every Full-tier permission decision".
    expect(metadata.enforcement).toBe('blocking');

    // The whole serialized entry, not field by field — a future field cannot
    // reintroduce the command.
    expect(JSON.stringify(recorded.audit[0])).not.toMatch(/terraform|rm -rf|--auto-approve/);
  });

  it('records an ADVISORY Default-tier decision on the same path, marked as advisory', async () => {
    const { service, recorded } = harness();
    await service.record({ ...CONTEXT, enforcement: 'advisory' }, decision());
    expect((recorded.audit[0]!.metadata as Record<string, unknown>).enforcement).toBe('advisory');
    // Same action name, same room-visible mirror — one path, one vocabulary.
    expect(recorded.audit[0]!.action).toBe(EDGE_ACTION_DECIDED);
    expect(recorded.timeline).toHaveLength(1);
  });

  it('PROPAGATES a failed audit write rather than swallowing it', async () => {
    // ⚠️ DELIBERATELY UNLIKE `SignalsService`'S BEST-EFFORT AUDIT. That service
    // audits a read it has already performed, so a swallowed failure costs a log
    // line. This route's ONLY purpose is to durably record a decision that has
    // already taken effect on somebody's laptop — if it returns 202 on a failed
    // write, the daemon acks, drops the entry, and the refusal exists nowhere.
    const { service } = harness({ auditThrows: true });
    await expect(service.record(CONTEXT, decision())).rejects.toThrow('audit chain unavailable');
  });
});

describe('T165 — the room-visible mirror', () => {
  it('appends `edge.action.refused` under a SYSTEM actor on a denial', async () => {
    const { service, recorded } = harness();
    await service.record(CONTEXT, decision());

    expect(recorded.timeline).toHaveLength(1);
    expect(recorded.timeline[0]!.type).toBe(EDGE_ACTION_REFUSED);
    // ⚠️ SYSTEM, NOT THE AGENT AND NOT THE HUMAN. Attributing it to the agent
    // would put "the agent refused itself" on a shared timeline; attributing it
    // to the human would say a person made a decision a rule made.
    expect(recorded.timeline[0]!.actorId).toBe(GUARDRAIL_SYSTEM_ACTOR);
  });

  it('carries the same bounded fields as the audit entry, and no command', async () => {
    const { service, recorded } = harness();
    await service.record(CONTEXT, decision());
    const payload = recorded.timeline[0]!.payload;

    expect(payload.classification).toBe('infra-mutate');
    expect(payload.ruleId).toBe('prod-write-during-incident');
    expect(payload.humanActorId).toBe(CONTEXT.humanActorId);
    // A timeline payload is readable by every participant in the room, guests
    // included — the LAST place a raw command should appear.
    expect(JSON.stringify(payload)).not.toMatch(/terraform|rm -rf/);
  });

  it('retries the optimistic append when somebody else took the seq', async () => {
    const { service, recorded } = harness({ timelineFailures: 2 });
    await service.record(CONTEXT, decision());
    expect(recorded.timeline).toHaveLength(1);
  });

  it('is BEST-EFFORT: a mirror that cannot be appended does not fail the record', async () => {
    // The durable copy is already written by the time this runs, so a failure
    // here loses a convenience, not a record.
    const { service, recorded } = harness({ timelineFailures: 99 });
    await expect(service.record(CONTEXT, decision())).resolves.toBeUndefined();
    expect(recorded.audit).toHaveLength(1);
    expect(recorded.timeline).toHaveLength(0);
  });

  it('appends the audit entry BEFORE the mirror', async () => {
    // ⚠️ THE ORDERING IS THE POINT, NOT AN ARTIFACT. `contracts/control-plane.md`
    // §7 states it: record → append the timeline event → return. A mirror
    // written first would be a room-visible refusal with no durable copy behind
    // it, which is exactly the direction the audit log exists to prevent.
    const order: string[] = [];
    const audit = {
      record: async () => {
        order.push('audit');
      },
    } as unknown as AuditService;
    const incidents = {
      getTimeline: async () => [],
      appendSystemEvent: async () => {
        order.push('timeline');
        return {} as never;
      },
    } as unknown as IncidentsService;

    await new GuardrailDecisionsService(audit, incidents).record(CONTEXT, decision());
    expect(order).toEqual(['audit', 'timeline']);
  });
});

describe('T162/T163/T166 — the route\'s structure, asserted from source', () => {
  const source = readFileSync(join(__dirname, 'guardrail-decisions.controller.ts'), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('checks a LIVE grant on every request, not an un-revoked row read once', () => {
    // ⚠️ `PoliciesGuard` HAS AN EDGE-SESSION SHORT-CIRCUIT (feature 024,
    // `policies.guard.ts`) that matches this route's `:incidentId` and
    // grants access without an OpenFGA member check — which is why
    // `SignalsController` needed its own explicit grant check, and why this
    // route needs the same one for the same reason.
    expect(code).toContain('this.grants.isLive(');
  });

  it('re-checks the incident status for EVERY caller, and revokes on discovery', () => {
    expect(code).toContain('isIncidentOpen(');
    // The race `SignalsController` documents: a reopen that gets ahead of the
    // NATS resolve-listener would otherwise find the OLD grant still live.
    expect(code).toContain('revokeAllForIncident');
  });

  it('does the four steps in the order the contract states', () => {
    // Step 1 reads the tenant PoliciesGuard resolved (`@OrgTenantId()`'s
    // source), never a second slug lookup.
    const order = ['req.orgTenant?.tenantId', 'isLive(', 'isIncidentOpen(', 'this.decisions.record('];
    let cursor = -1;
    for (const step of order) {
      const at = code.indexOf(step);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
  });

  it('applies `SessionThrottlerGuard` to the DECISION route and not to the rule-set read', () => {
    // ⚠️ T163. The guard's own header names the failure: "one laptop's
    // misconfigured local matcher — the realistic failure for #233, where a bad
    // allow-list entry fires on every command." A per-tool-call decision stream
    // is a higher-volume version of exactly that.
    //
    // And it is NOT on the controller: rationing the rule-set read out of the
    // same bucket would mean a laptop that hit the ceiling could no longer
    // refresh the rules it is enforcing — the guardrail throttled into staleness
    // by its own traffic.
    expect(code).toContain('@UseGuards(SessionThrottlerGuard)');
    expect(code).not.toMatch(/@UseGuards\(SessionAuthGuard, PoliciesGuard, SessionThrottlerGuard\)/);
    expect(code).toContain('ACTION_DECISION_RATE_LIMIT');
  });

  it('dedupes an at-least-once retry rather than double-recording', () => {
    expect(code).toContain('alreadyRecorded');
    expect(code).toContain("path: ['decisionId']");
  });

  it('T166 — it records a RULE\'S decision and has no endpoint for a human\'s', () => {
    // `data-model.md` §11: "If they share one endpoint or one action name,
    // FR-050 cannot separate 'a rule refused this' from 'a named human refused
    // this.'" The daemon's PDP produces no record for `held-for-human`, and
    // `ActionDecisionSchema` has no outcome that could express one — so the
    // separation holds structurally on BOTH ends of this wire.
    expect(code).not.toMatch(/held-for-human|approvedBy|humanDecision/);
  });

  it('sanitizes the audit target id server-side even though the daemon already did', () => {
    // It arrives from a laptop and lands in an append-only hash-chained log
    // nobody can edit afterwards: a `targetId` able to hold a newline could hold
    // a second log line.
    expect(code).toContain('sanitizeTargetId');
    expect(code).toMatch(/replace\(\/\[\^A-Za-z0-9\._:-\]\/g, ''\)/);
  });
});

describe('T167 — the hash-chain fork exposure is RESOLVED, not inherited', () => {
  const source = readFileSync(
    join(__dirname, '..', '..', '..', '..', 'libs', 'observability', 'src', 'audit', 'postgres-audit-sink.ts'),
    'utf8',
  );

  it('serializes per chain with an advisory lock, taken BEFORE the tail read', () => {
    // ⚠️ THE RIDER ON THE RECORDED PRINCIPLE-IV DEVIATION. `postgres-audit-sink.ts (the Postgres AuditSink the AuditService delegates to since pluggable-core Phase 3)`
    // already recorded that two concurrent same-tenant writes under READ
    // COMMITTED can both read the same tail and fork the chain — a note written
    // for SPARSE writers. A per-tool-call decision stream flushed in bursts after
    // a partition is a far higher-rate writer of exactly that shape, so the note
    // could not be inherited unexamined. plan.md allowed two resolutions;
    // this is the first.
    expect(source).toContain('pg_advisory_xact_lock');
    const lockAt = source.indexOf('pg_advisory_xact_lock');
    const readAt = source.indexOf('tx.auditLogEntry.findFirst');
    // A lock taken AFTER the read would serialize the insert while leaving the
    // read that decides `prevHash` unprotected — the fork, untouched, with a
    // lock in front of it.
    expect(lockAt).toBeGreaterThan(-1);
    expect(lockAt).toBeLessThan(readAt);
  });

  it('gives the platform chain its own key — it is a real second chain', () => {
    expect(source).toContain("audit-chain:${tenantId ?? 'platform'}");
  });

  it('no longer carries the note that said the exposure was acceptable', () => {
    expect(source).not.toContain('This best-effort behaviour is acceptable for now');
  });
});
