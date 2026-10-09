// edge-capture.spec.ts — Landfall Edge T011.
//
// Same purpose as `edge-intent.spec.ts`, one tier further in: FR-009 says
// secrets and customer data are removed BEFORE anything leaves the
// investigator's machine, and SC-007 says the count across a full corpus is
// zero. "Zero" is only provable if the schema refuses the shapes that could
// carry it — so the adversarial cases here ARE the deliverable, not decoration.
//
// The file also holds the one honest limit `edge-capture.ts` states in prose:
// exactly one field is free text, and these tests assert that it is exactly one
// by walking the schema's own key set rather than by trusting the comment.
import {
  CapturedActivitySchema,
  CaptureSummarySchema,
  CAPTURE_KINDS,
  CAPTURE_SUMMARY_MAX,
  IdempotencyKeySchema,
  idempotencyKeyPattern,
} from '../src/dto/edge-capture';

const valid = {
  captureId: '0199a0f0-0000-7000-8000-000000000001',
  kind: 'command' as const,
  summary: 'checked the CloudFront 5xx rate for the eu-west-1 distribution; flat',
  entityHints: ['checkout-api', 'prod-us-east-1'],
  observedAt: '2026-08-31T10:00:00.000Z',
  redactionCount: 0,
  redacted: false,
  idempotencyKey: '0199a0f0-0000-7000-8000-000000000002',
};

describe('CapturedActivitySchema', () => {
  it('accepts a summarized capture', () => {
    expect(CapturedActivitySchema.parse(valid)).toEqual(valid);
  });

  it('accepts every kind in the closed vocabulary and nothing else', () => {
    for (const kind of CAPTURE_KINDS) {
      expect(CapturedActivitySchema.safeParse({ ...valid, kind }).success).toBe(true);
    }
    for (const kind of ['', 'Command', 'shell', 'command ', null, 7, 'exec']) {
      expect(CapturedActivitySchema.safeParse({ ...valid, kind }).success).toBe(false);
    }
  });

  it('requires every field — none of them is optional', () => {
    for (const key of Object.keys(valid)) {
      const body: Record<string, unknown> = { ...valid };
      delete body[key];
      expect(CapturedActivitySchema.safeParse(body).success).toBe(false);
    }
  });

  describe('a raw command line cannot ride along', () => {
    const commandLines = [
      'kubectl -n prod exec pod -- sh',
      'aws s3 rm s3://bucket --recursive',
      'psql -h prod.db.internal -c "select * from users"',
      'echo $AWS_SECRET_ACCESS_KEY',
      'cat ~/.aws/credentials',
    ];

    it.each(commandLines)('not as an unknown key: %s', (line) => {
      // `.strict()`, not `.strip()`. A stripped key means the daemon got a 202
      // and believed the field was accepted.
      expect(CapturedActivitySchema.safeParse({ ...valid, command: line }).success).toBe(false);
    });

    it.each(commandLines)('not as an entity hint: %s', (line) => {
      expect(CapturedActivitySchema.safeParse({ ...valid, entityHints: [line] }).success).toBe(false);
    });

    it('rejects a rejected hint even when valid hints accompany it', () => {
      // A partial accept is the worst outcome: the bad element silently
      // dropped, the request succeeding, nobody the wiser.
      expect(
        CapturedActivitySchema.safeParse({
          ...valid,
          entityHints: ['checkout-api', 'kubectl -n prod get pods'],
        }).success,
      ).toBe(false);
    });

    it('reuses edge-intent.ts hint pattern rather than a second copy of it', () => {
      // The same identifier punctuation a declared intent accepts, and the same
      // refusals. If these two files ever grow separate patterns, this fails.
      for (const hint of ['svc.internal.example.com', 'ns/deployment', 'queue:orders', 'user@host']) {
        expect(CapturedActivitySchema.safeParse({ ...valid, entityHints: [hint] }).success).toBe(true);
      }
      for (const hint of ['two words', '-rf', '/etc/passwd', 'svc|x', '']) {
        expect(CapturedActivitySchema.safeParse({ ...valid, entityHints: [hint] }).success).toBe(false);
      }
    });

    it('bounds the hint list at 10, exactly as a declared intent does', () => {
      const hints = (n: number) => Array.from({ length: n }, (_, i) => `svc-${i}`);
      expect(CapturedActivitySchema.safeParse({ ...valid, entityHints: hints(10) }).success).toBe(true);
      expect(CapturedActivitySchema.safeParse({ ...valid, entityHints: hints(11) }).success).toBe(false);
    });
  });

  describe('the one free-text field', () => {
    it('is exactly one, asserted from the schema and not from the comment', () => {
      // Walk the schema's own shape. Every key must be a closed enum, a
      // patterned string, a number, a boolean, or an ISO timestamp — and
      // `summary` must be the only unpatterned string. A future field that
      // widens the free-text surface fails here rather than in review.
      const freeText: string[] = [];
      for (const key of Object.keys(valid)) {
        // Probe with a string that no pattern in this schema accepts but that
        // a plain `z.string()` would: spaces, punctuation, and length.
        const probe = 'this has spaces, punctuation; and length';
        const ok = CapturedActivitySchema.safeParse({ ...valid, [key]: probe }).success;
        if (ok) freeText.push(key);
      }
      expect(freeText).toEqual(['summary']);
    });

    it('rejects a newline — that is how multi-line raw output becomes a "summary"', () => {
      for (const summary of ['line one\nline two', 'a\r\nb', 'tab\there', 'nul\u0000here', 'bell\u0007']) {
        expect(CaptureSummarySchema.safeParse(summary).success).toBe(false);
      }
    });

    it('is bounded, and the bound is enforced not merely documented', () => {
      expect(CaptureSummarySchema.safeParse('a'.repeat(CAPTURE_SUMMARY_MAX)).success).toBe(true);
      expect(CaptureSummarySchema.safeParse('a'.repeat(CAPTURE_SUMMARY_MAX + 1)).success).toBe(false);
      expect(CaptureSummarySchema.safeParse('').success).toBe(false);
    });
  });

  describe('the redaction marker', () => {
    it('carries the count as well as the flag', () => {
      // `redacted` is implied by `redactionCount > 0` and stated anyway, so a
      // reader never has to infer a safety property from a counter. Both are
      // required; the schema deliberately does NOT cross-validate them, because
      // the daemon is the only thing that knows what happened and a server-side
      // "correction" would be a second, wrong opinion.
      const redacted = { ...valid, redactionCount: 3, redacted: true };
      expect(CapturedActivitySchema.parse(redacted)).toEqual(redacted);
    });

    it('refuses a negative or fractional count', () => {
      for (const redactionCount of [-1, 0.5, Number.NaN, '2', null]) {
        expect(CapturedActivitySchema.safeParse({ ...valid, redactionCount }).success).toBe(false);
      }
    });
  });

  it('requires observedAt to be an ISO-8601 timestamp', () => {
    for (const observedAt of ['', 'just now', '2026-08-31', 1_754_300_000_000, null]) {
      expect(CapturedActivitySchema.safeParse({ ...valid, observedAt }).success).toBe(false);
    }
  });

  it('rejects a non-object body outright', () => {
    for (const body of [null, undefined, '', 'kubectl get pods', 42, []]) {
      expect(CapturedActivitySchema.safeParse(body).success).toBe(false);
    }
  });
});

describe('IdempotencyKeySchema', () => {
  it('accepts a uuid and any other bare-identifier key scheme', () => {
    for (const key of [
      '0199a0f0-0000-7000-8000-000000000002',
      'spool.0001:0042',
      'edge_capture_00000001',
    ]) {
      expect(idempotencyKeyPattern.test(key)).toBe(true);
      expect(IdempotencyKeySchema.safeParse(key).success).toBe(true);
    }
  });

  it('refuses whitespace, metacharacters, and anything too short to be unique', () => {
    for (const key of ['', 'short', 'has space', 'semi;colon', '$(whoami)', '-leading', 'a'.repeat(129)]) {
      expect(IdempotencyKeySchema.safeParse(key).success).toBe(false);
    }
  });
});
