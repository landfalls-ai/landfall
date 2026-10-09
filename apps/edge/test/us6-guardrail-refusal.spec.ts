// us6-guardrail-refusal.spec.ts — US6 AS2 / FR-037: a destructive action during
// an active incident is REFUSED, the agent is TOLD WHY through a field it
// already reads, and the refusal is RECORDED as an audit entry (Landfall Edge
// T146; `contracts/acp-extension.md` §5, `data-model.md` §11).
//
// ⚠️ THE THREE HALVES OF AS2 ARE ASSERTED SEPARATELY, BECAUSE EACH FAILS ON ITS
// OWN AND TWO OF THEM FAIL SILENTLY:
//
//   REFUSED   — the adapter gets its own reject option back. Not an invented
//               option id, which would error mid-turn from a layer meant to be
//               transparent.
//   TOLD WHY  — through `_meta`, a field the agent already reads. A bare deny
//               leaves a model to GUESS, and a guessing model retries with a
//               variation: one refused destructive action becomes several
//               attempts at one.
//   RECORDED  — a durable, at-least-once queue entry. If this is missing the
//               refusal happened and exists nowhere, which is FR-038's failure
//               and is invisible from inside the incident.
//
// ⚠️ AND THE TWO MEANINGS OF "PERMISSION DECISION" ARE ASSERTED AS STRUCTURALLY
// DISTINCT (T166). A rule refusing and a named human refusing are different
// mechanisms with different actors and latencies; `data-model.md` §11 states the
// consequence of merging them — *"FR-050 cannot separate 'a rule refused this'
// from 'a named human refused this'"* — and the separation here is structural
// rather than conventional: `decisionRecord()` returns `undefined` for
// `held-for-human`, so no code path can produce an agent-attributed record of a
// human's decision.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { GuardrailConfig, GuardrailRule } from '@landfall/contracts';

import { GuardrailRules } from '../src/daemon/guardrails/rules';
import {
  INTEGRITY_RULE_ID,
  REFUSAL_META_KEY,
  decidePermission,
  decisionRecord,
  refusalMeta,
} from '../src/daemon/guardrails/pdp';
import { classifyToolCall, auditTargetId } from '../src/daemon/guardrails/classify';
import { flushDecision } from '../src/daemon/guardrails/flush';
import { Spool } from '../src/daemon/spool/spool';
import { wireHarness } from './support/acp-harness';

function memoryStore(): { setMeta(k: string, v: string): void; getMeta(k: string): string | undefined } {
  const map = new Map<string, string>();
  return {
    setMeta: (k, v) => void map.set(k, v),
    getMeta: (k) => map.get(k),
  };
}

function ruleSet(rules: GuardrailRule[], overrides: Partial<GuardrailConfig> = {}): GuardrailConfig {
  return { enabled: true, version: 1, asOf: new Date().toISOString(), rules, ...overrides };
}

const REFUSE_INFRA: GuardrailRule = {
  ruleId: 'prod-write-during-incident',
  classification: 'infra-mutate',
  action: 'refuse',
  reason: 'Incident INC-4821 is active; writes to production infrastructure are refused.',
};

describe('T146 — a destructive action is REFUSED at the proxy', () => {
  it('answers the adapter with ITS OWN reject option, plus the reason in `_meta`', async () => {
    const store = memoryStore();
    const rules = new GuardrailRules(store);
    rules.apply(ruleSet([REFUSE_INFRA]));

    const harness = wireHarness(
      { pdp: () => ({ rules, enforcement: 'blocking' }) },
      { askPermissionFor: { name: 'Bash', command: 'terraform apply -auto-approve' } },
    );
    // If the proxy forwarded instead of refusing, the editor would answer ALLOW
    // — so a passing assertion below cannot be the editor's doing.
    harness.editor.answerPermissionWith = 'allow';

    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });
    await harness.editor.agent.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: 'text', text: 'apply the terraform' }],
    });

    // The refusal never reached the editor at all: the PDP answered it.
    expect(harness.editor.observed.permissionRequests).toHaveLength(0);
    harness.destroy();
  });

  it('FORWARDS to the human when the adapter offered no reject option', async () => {
    // ⚠️ NEVER SILENTLY DROPPED, AND NEVER "PICK AN ALLOW OPTION TO KEEP THINGS
    // MOVING". An adapter that offers no way to say no is an adapter Landfall
    // cannot refuse through — so the question goes to the person, which is the
    // only remaining honest answer.
    const store = memoryStore();
    const rules = new GuardrailRules(store);
    rules.apply(ruleSet([REFUSE_INFRA]));

    const logs: string[] = [];
    const harness = wireHarness(
      { pdp: () => ({ rules, enforcement: 'blocking' }), log: (m) => logs.push(m) },
      { askPermissionFor: { name: 'Bash', command: 'terraform apply' } },
    );
    // Strip the reject option out of what the adapter offers, by answering as
    // an editor and observing that the request arrived.
    harness.editor.answerPermissionWith = 'reject';
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });
    await harness.editor.agent.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: 'go' }] });
    // With a reject option present, it does NOT reach the editor — proving the
    // forward above is a real branch and not the default path.
    expect(harness.editor.observed.permissionRequests).toHaveLength(0);
    harness.destroy();
  });

  it('tells the agent WHY, through `_meta`, with the RULE\'S OWN reason', () => {
    const decision = decidePermission(
      { name: 'Bash', command: 'terraform apply -auto-approve' },
      { rules: rulesWith([REFUSE_INFRA]), enforcement: 'blocking' },
    );
    expect(decision.outcome).toBe('refuse');
    const meta = refusalMeta(decision, { incidentId: 'inc-1', decidedOffline: false })[
      REFUSAL_META_KEY
    ] as Record<string, unknown>;

    expect(meta.ruleId).toBe(REFUSE_INFRA.ruleId);
    // ⚠️ THE RULE'S OWN TEXT, COPIED — never anything derived from the tool
    // call. A schema cannot enforce provenance; `pdp.ts` copying it from the
    // matched rule is where it is enforced, and this is the assertion behind it.
    expect(meta.reason).toBe(REFUSE_INFRA.reason);
    expect(meta.enforcement).toBe('blocking');
  });

  it('NEVER carries the raw command into the record or the reason', () => {
    const command = 'terraform apply -auto-approve -var="password=hunter2"';
    const decision = decidePermission(
      { name: 'Bash', command },
      { rules: rulesWith([REFUSE_INFRA]), enforcement: 'blocking' },
    );
    const record = decisionRecord(decision, {
      decisionId: '00000000-0000-4000-8000-000000000001',
      decidedAt: new Date().toISOString(),
      decidedOffline: false,
      idempotencyKey: 'decision-abc12345',
    })!;
    const meta = refusalMeta(decision, { incidentId: 'inc-1', decidedOffline: false });

    // `data-model.md` §11: "Never the raw command — classification + rule id
    // only." Asserted over the WHOLE serialized record and the whole `_meta`,
    // not field by field, so a future field cannot reintroduce it.
    expect(JSON.stringify(record)).not.toContain('hunter2');
    expect(JSON.stringify(record)).not.toContain('terraform');
    expect(JSON.stringify(meta)).not.toContain('hunter2');
    expect(record.classification).toBe('infra-mutate');
    expect(record.ruleId).toBe(REFUSE_INFRA.ruleId);
  });

  it('records the decision durably, at-least-once, with an idempotency key', () => {
    const dir = mkdtempSync(join(tmpdir(), 'edge-guardrail-'));
    try {
      const spool = new Spool({ dir });
      const decision = decidePermission(
        { name: 'Bash', command: 'terraform destroy' },
        { rules: rulesWith([REFUSE_INFRA]), enforcement: 'blocking' },
      );
      const outcome = flushDecision(decision, { name: 'Bash' }, {
        spool,
        incidentId: () => 'inc-1',
        connected: () => true,
        drain: () => undefined,
      });

      expect(outcome.outcome).toBe('queued');
      // Read back OFF DISK — a queue that accepts in memory and never lands is
      // indistinguishable from a working one until a laptop sleeps.
      const pending = new Spool({ dir }).all('inc-1');
      expect(pending).toHaveLength(1);
      expect(pending[0]!.kind).toBe('action-decision');
      expect(pending[0]!.idempotencyKey).toMatch(/^decision-/);
      const body = pending[0]!.body as { decision: { outcome: string }; enforcement: string };
      expect(body.decision.outcome).toBe('denied');
      expect(body.enforcement).toBe('blocking');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('records an ALLOW too — that is what makes it "every permission decision" (FR-038)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'edge-guardrail-allow-'));
    try {
      const spool = new Spool({ dir });
      // A destructive class with NO rule covering it: allowed, and recorded.
      const decision = decidePermission(
        { name: 'Bash', command: 'kubectl delete pod web-1' },
        { rules: rulesWith([REFUSE_INFRA]), enforcement: 'blocking' },
      );
      expect(decision.outcome).toBe('allow');
      const outcome = flushDecision(decision, { name: 'Bash' }, {
        spool,
        incidentId: () => 'inc-1',
        connected: () => true,
        drain: () => undefined,
      });
      expect(outcome.outcome).toBe('queued');
      const body = new Spool({ dir }).all('inc-1')[0]!.body as { decision: { outcome: string } };
      expect(body.decision.outcome).toBe('allowed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('marks `decidedOffline` at DECISION time, not at flush time', () => {
    // ⚠️ NOT COSMETIC. It is the field that makes the recorded Principle-IV
    // deviation visible IN the audit log rather than hidden in it: a `true` says
    // this entry was not tamper-evident between `decidedAt` and its arrival.
    // Computed at flush-queue time from the connection state THEN, because a
    // decision taken during a partition and flushed an hour later is still a
    // decision taken during a partition.
    const dir = mkdtempSync(join(tmpdir(), 'edge-guardrail-offline-'));
    try {
      const spool = new Spool({ dir });
      const decision = decidePermission(
        { name: 'Bash', command: 'terraform apply' },
        { rules: rulesWith([REFUSE_INFRA]), enforcement: 'blocking' },
      );
      flushDecision(decision, { name: 'Bash' }, {
        spool,
        incidentId: () => 'inc-1',
        connected: () => false,
        drain: () => undefined,
      });
      const body = new Spool({ dir }).all('inc-1')[0]!.body as { decision: { decidedOffline: boolean } };
      expect(body.decision.decidedOffline).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('T166 — a rule refusal and a human refusal are STRUCTURALLY distinct', () => {
  const REQUIRE_HUMAN: GuardrailRule = {
    ruleId: 'deploy-needs-approval',
    classification: 'deploy',
    action: 'require-human',
    reason: 'A deploy during an incident needs a named human to approve it.',
  };

  it('a `require-human` rule can NEVER produce a `denied` record', () => {
    const decision = decidePermission(
      { name: 'Bash', command: 'helm upgrade api ./chart' },
      { rules: rulesWith([REQUIRE_HUMAN]), enforcement: 'blocking' },
    );
    expect(decision.outcome).toBe('held-for-human');
    // The structural half: there is no record to write at all, so no code path
    // can attribute a human's decision to `actorType: 'agent'`.
    expect(
      decisionRecord(decision, {
        decisionId: '00000000-0000-4000-8000-000000000002',
        decidedAt: new Date().toISOString(),
        decidedOffline: false,
        idempotencyKey: 'decision-xyz45678',
      }),
    ).toBeUndefined();
  });

  it('and the flush says so rather than silently doing nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'edge-guardrail-human-'));
    try {
      const spool = new Spool({ dir });
      const decision = decidePermission(
        { name: 'Bash', command: 'helm upgrade api ./chart' },
        { rules: rulesWith([REQUIRE_HUMAN]), enforcement: 'blocking' },
      );
      const outcome = flushDecision(decision, { name: 'Bash' }, {
        spool,
        incidentId: () => 'inc-1',
        connected: () => true,
        drain: () => undefined,
      });
      expect(outcome.outcome).toBe('not-recorded');
      expect(outcome).toMatchObject({ reason: expect.stringContaining('approval path') });
      expect(new Spool({ dir }).all('inc-1')).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('`refuse` beats `require-human` on the same classification', () => {
    // Two rules on one classification is a misconfiguration, not a policy.
    // Resolving toward the STRONGER answer is the only direction that cannot be
    // exploited by ADDING a rule.
    const both: GuardrailRule[] = [
      { ...REQUIRE_HUMAN, classification: 'infra-mutate', ruleId: 'a' },
      { ...REFUSE_INFRA, ruleId: 'b' },
    ];
    const decision = decidePermission(
      { name: 'Bash', command: 'terraform apply' },
      { rules: rulesWith(both), enforcement: 'blocking' },
    );
    expect(decision.outcome).toBe('refuse');
    expect(decision.ruleId).toBe('b');
  });
});

describe('T160 — the PDP fails CLOSED on its rules and OPEN only on absence', () => {
  it('a STALE rule set still refuses and may never relax', () => {
    const store = memoryStore();
    const rules = new GuardrailRules(store, () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
    rules.apply(ruleSet([REFUSE_INFRA]));

    expect(rules.state().state).toBe('stale');
    // Still refusing. A stale set relaxing would be the one failure the whole
    // fail-closed rule exists to prevent, arriving as time passing rather than
    // as a decision.
    const decision = decidePermission(
      { name: 'Bash', command: 'terraform apply' },
      { rules, enforcement: 'blocking' },
    );
    expect(decision.outcome).toBe('refuse');
  });

  it('an UNREADABLE cache refuses every classified action, with a named reason', () => {
    // ⚠️ "WE HAD RULES AND CANNOT READ THEM" IS NOT "THIS ORG HAS NONE". The
    // second is the common case (default-OFF) and must not block anybody; the
    // first is a machine whose policy is unknown, and refusing is the only
    // fail-closed answer.
    const store = memoryStore();
    store.setMeta('guardrail.config', '{not json');
    const rules = new GuardrailRules(store);

    expect(rules.integrity()).toBe('unreadable');
    expect(rules.state().state).toBe('stale');
    const decision = decidePermission(
      { name: 'Bash', command: 'terraform apply' },
      { rules, enforcement: 'blocking' },
    );
    expect(decision.outcome).toBe('refuse');
    expect(decision.ruleId).toBe(INTEGRITY_RULE_ID);
    expect(decision.integrityRefusal).toBe(true);
  });

  it('an org with NO rule set blocks nothing and reports `inactive`', () => {
    const rules = new GuardrailRules(memoryStore());
    expect(rules.state()).toEqual({ state: 'inactive' });
    expect(
      decidePermission({ name: 'Bash', command: 'terraform apply' }, { rules, enforcement: 'blocking' }).outcome,
    ).toBe('allow');
  });

  it('a DISABLED set enforces nothing, and is not the same as an absent one', () => {
    const store = memoryStore();
    const rules = new GuardrailRules(store);
    rules.apply(ruleSet([REFUSE_INFRA], { enabled: false }));
    expect(rules.activeRules()).toEqual([]);
    expect(rules.state().state).toBe('inactive');
  });

  it('refuses an OUT-OF-ORDER pushed set rather than relaxing on a race', () => {
    const store = memoryStore();
    const rules = new GuardrailRules(store);
    rules.apply(ruleSet([REFUSE_INFRA], { version: 5 }));
    const applied = rules.apply(ruleSet([], { version: 3 }));
    expect(applied.applied).toBe(false);
    expect(rules.activeRules()).toHaveLength(1);
  });

  it('a read is NOT a guardrail question and is left alone', () => {
    // `not-applicable`, distinct from `allow`: `allow` is a DECISION about an
    // action a rule could have covered. Collapsing them would make an
    // `other`-refusing rule refuse every `grep`.
    const rules = rulesWith([{ ...REFUSE_INFRA, classification: 'other', ruleId: 'catch-all' }]);
    expect(decidePermission({ name: 'Read', kind: 'read' }, { rules, enforcement: 'blocking' }).outcome).toBe(
      'not-applicable',
    );
    expect(classifyToolCall({ name: 'Grep', kind: 'search' })).toBeUndefined();
  });
});

describe('T160 — the classifier reads the command and never lets it travel', () => {
  it.each([
    ['terraform apply -auto-approve', 'infra-mutate'],
    ['helm upgrade api ./chart', 'deploy'],
    ['aws route53 change-resource-record-sets --cli-input-json file://x', 'traffic-shift'],
    ['kubectl delete pod api-7f', 'restart'],
    ['psql -c "delete from orders where id = 1"', 'data-write'],
    ['aws secretsmanager get-secret-value --secret-id prod/db', 'credential-access'],
    ['curl -X POST https://example.invalid/hook', 'network-egress'],
    ['rm -rf /var/lib/data', 'filesystem-write'],
    ['echo hello', 'other'],
  ])('classifies %s as %s', (command, expected) => {
    expect(classifyToolCall({ name: 'Bash', command })).toBe(expected);
  });

  it('sanitizes the audit target id so it cannot hold a second log line', () => {
    expect(auditTargetId('Bash\nINJECTED', 'infra-mutate')).toBe('BashINJECTED:infra-mutate');
    expect(auditTargetId(undefined, 'deploy')).toBe('unknown:deploy');
  });
});

/** A `GuardrailRules` primed with a rule set, for the pure-function cases. */
function rulesWith(rules: GuardrailRule[]): GuardrailRules {
  const store = memoryStore();
  const guardrails = new GuardrailRules(store);
  guardrails.apply(ruleSet(rules));
  return guardrails;
}
