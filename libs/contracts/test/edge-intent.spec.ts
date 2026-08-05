// edge-intent.spec.ts — story #192 / task #231.
//
// These tests exist to hold ONE line: a raw command line must not be able to
// reach Landfall from an engineer's laptop. Task #231's acceptance criterion
// says "nothing unclassified is persisted", and the only way that is a property
// rather than a hope is if the schema refuses — so the adversarial cases here
// are the point of the file, not an afterthought.
import {
  DeclaredIntentSchema,
  SetEdgeAutoAttachSchema,
  IntentOutcomeSchema,
  INTENT_CATEGORIES,
  INTENT_DECISIONS,
  entityHintPattern,
} from '../src/dto/edge-intent';

const valid = {
  category: 'kubernetes' as const,
  entityHints: ['checkout-api', 'prod-us-east-1'],
  startedAt: '2026-08-04T10:00:00.000Z',
};

describe('DeclaredIntentSchema', () => {
  it('accepts a classified intent', () => {
    const parsed = DeclaredIntentSchema.parse(valid);
    expect(parsed).toEqual(valid);
  });

  it('accepts every category in the closed vocabulary', () => {
    for (const category of INTENT_CATEGORIES) {
      expect(DeclaredIntentSchema.safeParse({ ...valid, category }).success).toBe(true);
    }
  });

  it('refuses a category outside the vocabulary', () => {
    // The classification vocabulary is fixed server-side; a client cannot
    // invent a free-text one and have it recorded.
    for (const category of ['', 'Kubernetes', 'shell', 'kubernetes ', null, 7]) {
      expect(DeclaredIntentSchema.safeParse({ ...valid, category }).success).toBe(false);
    }
  });

  it('accepts an intent that recognized no entities', () => {
    // A matched command that named nothing recognizable is still a truthful
    // declaration — it just gives #235's ranking less to go on.
    expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: [] }).success).toBe(true);
  });

  describe('refuses anything that could carry a command line', () => {
    // Each of these is a real shape a careless (or hostile) local matcher could
    // produce. None may be accepted, in a hint OR as an extra key.
    const commandLines = [
      'kubectl -n prod exec pod -- sh',
      'aws s3 rm s3://bucket --recursive',
      'psql -h prod.db.internal -c "select * from users"',
      'echo $AWS_SECRET_ACCESS_KEY',
      'cat ~/.aws/credentials',
    ];

    it.each(commandLines)('as an entity hint: %s', (line) => {
      expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: [line] }).success).toBe(false);
    });

    it.each(commandLines)('as an unknown key: %s', (line) => {
      // `.strict()`, not `.strip()`. A stripped extra key means the caller got a
      // success response and believes the field was accepted; the refusal is
      // what keeps the local policy file the only thing deciding what leaves.
      const result = DeclaredIntentSchema.safeParse({ ...valid, command: line });
      expect(result.success).toBe(false);
    });

    it('rejects a hint containing any whitespace', () => {
      for (const hint of ['two words', 'tab\there', 'new\nline', ' leading', 'trailing ']) {
        expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: [hint] }).success).toBe(false);
      }
    });

    it('rejects a hint containing a shell metacharacter', () => {
      for (const ch of ['|', ';', '&', '$', '>', '<', '`', '(', ')', '*', '?', '!', '~', "'", '"', '\\', '#', '{', '}', '[', ']', '=', '%', '^', '+', ',']) {
        expect(
          DeclaredIntentSchema.safeParse({ ...valid, entityHints: [`svc${ch}x`] }).success,
        ).toBe(false);
      }
    });

    it('rejects a hint that starts with punctuation', () => {
      // Flags and redirections are the shapes that matter here.
      for (const hint of ['-rf', '--recursive', '/etc/passwd', '.env', ':80', '@host']) {
        expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: [hint] }).success).toBe(false);
      }
    });

    it('rejects an empty hint', () => {
      expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: [''] }).success).toBe(false);
    });

    it('bounds hint length at 128 characters', () => {
      const at = 'a'.repeat(128);
      const over = 'a'.repeat(129);
      expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: [at] }).success).toBe(true);
      expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: [over] }).success).toBe(false);
    });

    it('bounds the hint list at 10 — a longer one is a dump, not a classification', () => {
      const hints = (n: number) => Array.from({ length: n }, (_, i) => `svc-${i}`);
      expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: hints(10) }).success).toBe(true);
      expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: hints(11) }).success).toBe(false);
    });

    it('rejects a rejected hint even when valid hints accompany it', () => {
      // A partial accept would be the worst outcome: the bad element silently
      // dropped, the request succeeding, nobody the wiser.
      const result = DeclaredIntentSchema.safeParse({
        ...valid,
        entityHints: ['checkout-api', 'kubectl -n prod get pods'],
      });
      expect(result.success).toBe(false);
    });
  });

  it('accepts the identifier punctuation a real entity name needs', () => {
    for (const hint of [
      'checkout-api',
      'prod_us_east_1',
      'svc.internal.example.com',
      'ns/deployment',
      '10.0.0.1',
      'queue:orders',
      'user@host',
      'arn:aws:ecs:us-east-1:1234:cluster/prod',
    ]) {
      expect(entityHintPattern.test(hint)).toBe(true);
      expect(DeclaredIntentSchema.safeParse({ ...valid, entityHints: [hint] }).success).toBe(true);
    }
  });

  it('requires every field', () => {
    for (const key of ['category', 'entityHints', 'startedAt'] as const) {
      const body: Record<string, unknown> = { ...valid };
      delete body[key];
      expect(DeclaredIntentSchema.safeParse(body).success).toBe(false);
    }
  });

  it('requires startedAt to be an ISO-8601 timestamp', () => {
    for (const startedAt of ['', 'yesterday', '2026-08-04', 1_754_300_000_000, null]) {
      expect(DeclaredIntentSchema.safeParse({ ...valid, startedAt }).success).toBe(false);
    }
  });

  it('rejects a non-object body outright', () => {
    for (const body of [null, undefined, '', 'kubectl get pods', 42, []]) {
      expect(DeclaredIntentSchema.safeParse(body).success).toBe(false);
    }
  });
});

describe('IntentOutcomeSchema', () => {
  it('accepts each decision', () => {
    for (const decision of INTENT_DECISIONS) {
      expect(IntentOutcomeSchema.safeParse({ decision }).success).toBe(true);
    }
  });

  it('carries a room pointer when there is a room', () => {
    const outcome = {
      decision: 'attach' as const,
      incidentId: '0199a0f0-0000-7000-8000-000000000001',
      workspaceUrl: 'https://app.example.com/o/acme/incidents/0199a0f0-0000-7000-8000-000000000001',
    };
    expect(IntentOutcomeSchema.parse(outcome)).toEqual(outcome);
  });

  it('rejects a decision outside the three', () => {
    for (const decision of ['created', 'joined', '', null]) {
      expect(IntentOutcomeSchema.safeParse({ decision }).success).toBe(false);
    }
  });
});

describe('SetEdgeAutoAttachSchema', () => {
  it('accepts both booleans and nothing else', () => {
    expect(SetEdgeAutoAttachSchema.safeParse({ edgeAutoAttachEnabled: true }).success).toBe(true);
    expect(SetEdgeAutoAttachSchema.safeParse({ edgeAutoAttachEnabled: false }).success).toBe(true);
    for (const value of ['true', 1, null, undefined]) {
      expect(SetEdgeAutoAttachSchema.safeParse({ edgeAutoAttachEnabled: value }).success).toBe(false);
    }
  });

  it('is strict — an extra key cannot ride along with the toggle', () => {
    expect(
      SetEdgeAutoAttachSchema.safeParse({ edgeAutoAttachEnabled: true, tenantId: 'other' }).success,
    ).toBe(false);
  });
});
