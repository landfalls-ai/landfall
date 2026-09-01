// edge-guardrail.spec.ts — Landfall Edge T012.
//
// `data-model.md` §11's rule is one sentence: "Never the raw command —
// classification + rule id only." That is a claim about a payload built from a
// tool call the agent was about to execute, which makes this the shortest path
// in the whole feature from a shell line to the server, and the reason these
// tests walk the schema's key set rather than trusting the file's own comment.
import {
  ActionDecisionSchema,
  ACTION_CLASSIFICATIONS,
  ACTION_OUTCOMES,
  DECISION_REASON_MAX,
  DecisionReasonSchema,
  GuardrailConfigSchema,
  GuardrailRuleSchema,
  GUARDRAIL_ACTIONS,
  RuleIdSchema,
} from '../src/dto/edge-guardrail';

const valid = {
  decisionId: '0199a0f0-0000-7000-8000-000000000010',
  outcome: 'denied' as const,
  classification: 'data-write' as const,
  ruleId: 'no-prod-writes-during-incident',
  reason: 'production database writes are refused while an incident is open',
  decidedAt: '2026-08-31T10:00:00.000Z',
  decidedOffline: false,
  idempotencyKey: '0199a0f0-0000-7000-8000-000000000011',
};

const commandLines = [
  'kubectl -n prod delete deploy checkout-api',
  'aws s3 rm s3://prod-backups --recursive',
  'psql -h prod.db.internal -c "delete from orders"',
  'rm -rf /var/lib/postgresql/data',
];

describe('ActionDecisionSchema', () => {
  it('accepts a recorded decision', () => {
    expect(ActionDecisionSchema.parse(valid)).toEqual(valid);
  });

  it('records an allowed decision too — that is what makes it "every decision" (FR-038)', () => {
    const allowed = { ...valid, outcome: 'allowed' as const };
    delete (allowed as Record<string, unknown>).ruleId;
    delete (allowed as Record<string, unknown>).reason;
    expect(ActionDecisionSchema.safeParse(allowed).success).toBe(true);
  });

  it('accepts every classification in the closed vocabulary and nothing else', () => {
    for (const classification of ACTION_CLASSIFICATIONS) {
      expect(ActionDecisionSchema.safeParse({ ...valid, classification }).success).toBe(true);
    }
    // A client that could invent a classification could invent one no rule
    // covers, and walk straight past the PDP.
    for (const classification of ['', 'DataWrite', 'anything', 'data-write ', null, 3]) {
      expect(ActionDecisionSchema.safeParse({ ...valid, classification }).success).toBe(false);
    }
  });

  it('accepts exactly the two outcomes', () => {
    for (const outcome of ACTION_OUTCOMES) {
      expect(ActionDecisionSchema.safeParse({ ...valid, outcome }).success).toBe(true);
    }
    for (const outcome of ['refused', 'pending', '', null]) {
      expect(ActionDecisionSchema.safeParse({ ...valid, outcome }).success).toBe(false);
    }
  });

  it('requires every non-optional field', () => {
    for (const key of ['decisionId', 'outcome', 'classification', 'decidedAt', 'decidedOffline', 'idempotencyKey']) {
      const body: Record<string, unknown> = { ...valid };
      delete body[key];
      expect(ActionDecisionSchema.safeParse(body).success).toBe(false);
    }
  });

  describe('no field is wide enough to hold a command line', () => {
    it.each(commandLines)('not as an unknown key: %s', (line) => {
      expect(ActionDecisionSchema.safeParse({ ...valid, command: line }).success).toBe(false);
      expect(ActionDecisionSchema.safeParse({ ...valid, tool: line }).success).toBe(false);
    });

    it.each(commandLines)('not as a ruleId: %s', (line) => {
      expect(ActionDecisionSchema.safeParse({ ...valid, ruleId: line }).success).toBe(false);
    });

    it('bounds the one prose field short of a realistic destructive command', () => {
      // The bound is a bound, not a proof — the proof is that the PDP puts the
      // matched rule's own text here and never anything derived from the call.
      // What the schema CAN guarantee is that the field is short and one line.
      expect(DECISION_REASON_MAX).toBeLessThan(200);
      expect(DecisionReasonSchema.safeParse('a'.repeat(DECISION_REASON_MAX)).success).toBe(true);
      expect(DecisionReasonSchema.safeParse('a'.repeat(DECISION_REASON_MAX + 1)).success).toBe(false);
    });

    it('rejects a multi-line reason', () => {
      for (const reason of ['one\ntwo', 'a\r\nb', 'tab\there']) {
        expect(DecisionReasonSchema.safeParse(reason).success).toBe(false);
      }
    });

    it('leaves no unpatterned string field other than reason', () => {
      const freeText: string[] = [];
      for (const key of Object.keys(valid)) {
        const probe = 'this has spaces, punctuation; and length';
        if (ActionDecisionSchema.safeParse({ ...valid, [key]: probe }).success) freeText.push(key);
      }
      expect(freeText).toEqual(['reason']);
    });
  });

  it('carries no actor — identity is the session subject, never the body', () => {
    // #249 is what happens when a surface lets a caller assert its own actor.
    for (const key of ['humanActorId', 'agentInstanceId', 'kind', 'sub', 'incidentId']) {
      expect(
        ActionDecisionSchema.safeParse({ ...valid, [key]: '0199a0f0-0000-7000-8000-000000000099' })
          .success,
      ).toBe(false);
    }
  });

  it('keeps decidedOffline a required boolean', () => {
    // It is the field that makes the recorded Principle IV deviation visible in
    // the audit log rather than hidden in it. Optional would mean "usually
    // known", and an absent value would read as `false`.
    for (const decidedOffline of ['true', 1, null, undefined]) {
      expect(ActionDecisionSchema.safeParse({ ...valid, decidedOffline }).success).toBe(false);
    }
    expect(ActionDecisionSchema.safeParse({ ...valid, decidedOffline: true }).success).toBe(true);
  });
});

describe('GuardrailRuleSchema / GuardrailConfigSchema', () => {
  const rule = {
    ruleId: 'no-prod-writes-during-incident',
    classification: 'data-write' as const,
    action: 'refuse' as const,
    reason: 'production database writes are refused while an incident is open',
  };

  it('accepts a rule and every action in the closed set', () => {
    for (const action of GUARDRAIL_ACTIONS) {
      expect(GuardrailRuleSchema.safeParse({ ...rule, action }).success).toBe(true);
    }
    for (const action of ['allow', 'warn', '', null]) {
      expect(GuardrailRuleSchema.safeParse({ ...rule, action }).success).toBe(false);
    }
  });

  it('validates a rule target against the same closed enum a decision uses', () => {
    // This is what makes "a client cannot invent vocabulary" true on BOTH ends
    // of one wire: the enum that a decision reports is the enum a rule targets.
    for (const classification of ACTION_CLASSIFICATIONS) {
      expect(GuardrailRuleSchema.safeParse({ ...rule, classification }).success).toBe(true);
    }
    expect(GuardrailRuleSchema.safeParse({ ...rule, classification: 'invented' }).success).toBe(false);
  });

  it('accepts a bare-identifier ruleId and nothing looser', () => {
    expect(RuleIdSchema.safeParse('no-prod-writes').success).toBe(true);
    for (const id of ['', 'has space', '-leading', 'semi;colon', 'a'.repeat(65)]) {
      expect(RuleIdSchema.safeParse(id).success).toBe(false);
    }
  });

  it('carries the staleness fields the panel has to render', () => {
    // `contracts/panel-daemon-ipc.md`: a stale rule set keeps enforcing, may
    // never relax, and its staleness MUST be visible rather than inferred. That
    // is only possible if the distributed set says when it was current.
    const config = { enabled: true, version: 7, asOf: '2026-08-31T10:00:00.000Z', rules: [rule] };
    expect(GuardrailConfigSchema.parse(config)).toEqual(config);
    for (const key of ['enabled', 'version', 'asOf', 'rules']) {
      const body: Record<string, unknown> = { ...config };
      delete body[key];
      expect(GuardrailConfigSchema.safeParse(body).success).toBe(false);
    }
  });

  it('is strict — an extra key cannot ride along with the rule set', () => {
    expect(
      GuardrailConfigSchema.safeParse({
        enabled: true,
        version: 1,
        asOf: '2026-08-31T10:00:00.000Z',
        rules: [],
        bypass: true,
      }).success,
    ).toBe(false);
  });
});
