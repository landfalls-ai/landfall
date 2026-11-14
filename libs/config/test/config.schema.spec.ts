import { validate } from '../src/config.schema';

// Minimal base env — every other key already has a schema default, so tests
// only need to set the keys they're specifically exercising.
const BASE_ENV: Record<string, string> = {};

describe('config.schema — hardening pass (issue #166)', () => {
  describe('PORT', () => {
    it('accepts a valid positive integer', () => {
      const cfg = validate({ ...BASE_ENV, PORT: '3001' });
      expect(cfg.PORT).toBe(3001);
    });

    it('is absent (undefined) when unset — no schema default', () => {
      const cfg = validate({ ...BASE_ENV });
      expect(cfg.PORT).toBeUndefined();
    });

    it('rejects a non-numeric value', () => {
      expect(() => validate({ ...BASE_ENV, PORT: 'not-a-number' })).toThrow(/PORT/);
    });

    it('rejects an empty string rather than silently coercing to 0', () => {
      expect(() => validate({ ...BASE_ENV, PORT: '' })).toThrow(/PORT/);
    });

    it('rejects zero and negative values', () => {
      expect(() => validate({ ...BASE_ENV, PORT: '0' })).toThrow(/PORT/);
      expect(() => validate({ ...BASE_ENV, PORT: '-1' })).toThrow(/PORT/);
    });
  });

  describe('OTEL_SDK_DISABLED', () => {
    it('defaults to false', () => {
      const cfg = validate({ ...BASE_ENV });
      expect(cfg.OTEL_SDK_DISABLED).toBe('false');
    });

    it('accepts true/false string values', () => {
      expect(validate({ ...BASE_ENV, OTEL_SDK_DISABLED: 'true' }).OTEL_SDK_DISABLED).toBe('true');
      expect(validate({ ...BASE_ENV, OTEL_SDK_DISABLED: 'false' }).OTEL_SDK_DISABLED).toBe('false');
    });
  });

  describe('OTEL_TRACES_EXPORTER', () => {
    it("defaults to 'otlp'", () => {
      const cfg = validate({ ...BASE_ENV });
      expect(cfg.OTEL_TRACES_EXPORTER).toBe('otlp');
    });

    it("accepts 'none' — the value every AWS environment sets today", () => {
      const cfg = validate({ ...BASE_ENV, OTEL_TRACES_EXPORTER: 'none' });
      expect(cfg.OTEL_TRACES_EXPORTER).toBe('none');
    });

    it('accepts otlp explicitly', () => {
      const cfg = validate({ ...BASE_ENV, OTEL_TRACES_EXPORTER: 'otlp' });
      expect(cfg.OTEL_TRACES_EXPORTER).toBe('otlp');
    });

    it('rejects an unsupported exporter name rather than silently falling through', () => {
      expect(() => validate({ ...BASE_ENV, OTEL_TRACES_EXPORTER: 'zipkin' })).toThrow(
        /OTEL_TRACES_EXPORTER/,
      );
      expect(() => validate({ ...BASE_ENV, OTEL_TRACES_EXPORTER: 'console' })).toThrow(
        /OTEL_TRACES_EXPORTER/,
      );
    });
  });

  describe('OTEL_LOGS_EXPORTER', () => {
    // Unlike the SDK's own env default (otlp), an unset value means no log export: every
    // deployed environment keeps exactly the stdout lines it had before the log bridge.
    it("defaults to 'none'", () => {
      expect(validate({ ...BASE_ENV }).OTEL_LOGS_EXPORTER).toBe('none');
    });

    it("accepts 'otlp'", () => {
      expect(validate({ ...BASE_ENV, OTEL_LOGS_EXPORTER: 'otlp' }).OTEL_LOGS_EXPORTER).toBe('otlp');
    });

    it('rejects an unsupported value rather than silently exporting nothing', () => {
      expect(() => validate({ ...BASE_ENV, OTEL_LOGS_EXPORTER: 'console' })).toThrow(/OTEL_LOGS_EXPORTER/);
    });
  });

  describe('OTEL_METRICS_EXPORTER', () => {
    it("defaults to 'none'", () => {
      const cfg = validate({ ...BASE_ENV });
      expect(cfg.OTEL_METRICS_EXPORTER).toBe('none');
    });

    it('rejects an unsupported value', () => {
      expect(() => validate({ ...BASE_ENV, OTEL_METRICS_EXPORTER: 'zipkin' })).toThrow(
        /OTEL_METRICS_EXPORTER/,
      );
    });

    // 20260824-otel-collector (T013, FR-003a). This is the schema-crash-prevention test the
    // whole feature hinges on: `initTelemetry` calls `validate()` OUTSIDE its own try/catch, so
    // an unwidened enum here turns FR-002/FR-003's env change into a core-api boot crash rather
    // than a no-op — this must pass BEFORE the env var is ever set in a real environment.
    it("accepts 'otlp,prometheus' — the value this feature's docker-compose.yml.tftpl sets", () => {
      const cfg = validate({ ...BASE_ENV, OTEL_METRICS_EXPORTER: 'otlp,prometheus' });
      expect(cfg.OTEL_METRICS_EXPORTER).toBe('otlp,prometheus');
    });

    it('still accepts otlp alone', () => {
      const cfg = validate({ ...BASE_ENV, OTEL_METRICS_EXPORTER: 'otlp' });
      expect(cfg.OTEL_METRICS_EXPORTER).toBe('otlp');
    });

    it('rejects a value this feature does not need, even one OTel itself would accept (console)', () => {
      // `getMetricReadersFromEnv()` (research.md R7) also accepts `console` — deliberately not
      // admitted here, since nothing in this codebase asks for it and widening the schema is a
      // decision to make on demand, not preemptively.
      expect(() => validate({ ...BASE_ENV, OTEL_METRICS_EXPORTER: 'console' })).toThrow(
        /OTEL_METRICS_EXPORTER/,
      );
    });
  });
});

// specs/20260921-101054-war-room-chat-context (T033, FR-021, research R7): the
// addressing-policy knobs. The `CHAT_REACTION_ALWAYS_REPLY` default is the
// RECORDED REVERSAL of the 2026-09-13 directive — asserted here so a future
// reader sees it was deliberate, not drift.
describe('config.schema — chat addressing policy (20260921-101054, FR-021)', () => {
  it('CHAT_REACTION_ALWAYS_REPLY defaults to "false" (2026-09-21 reversal of the 2026-09-13 answer-everything directive)', () => {
    expect(validate({ ...BASE_ENV }).CHAT_REACTION_ALWAYS_REPLY).toBe('false');
    expect(validate({ ...BASE_ENV, CHAT_REACTION_ALWAYS_REPLY: 'true' }).CHAT_REACTION_ALWAYS_REPLY).toBe('true');
  });

  it('CHAT_REACTION_QUESTION_GRACE_MS defaults to 20000 and parses a non-negative integer', () => {
    expect(validate({ ...BASE_ENV }).CHAT_REACTION_QUESTION_GRACE_MS).toBe(20_000);
    expect(validate({ ...BASE_ENV, CHAT_REACTION_QUESTION_GRACE_MS: '0' }).CHAT_REACTION_QUESTION_GRACE_MS).toBe(0);
    expect(validate({ ...BASE_ENV, CHAT_REACTION_QUESTION_GRACE_MS: '5000' }).CHAT_REACTION_QUESTION_GRACE_MS).toBe(5000);
  });

  it('CHAT_REACTION_QUESTION_GRACE_MS rejects a negative, fractional or non-numeric value', () => {
    expect(() => validate({ ...BASE_ENV, CHAT_REACTION_QUESTION_GRACE_MS: '-1' })).toThrow(/CHAT_REACTION_QUESTION_GRACE_MS/);
    expect(() => validate({ ...BASE_ENV, CHAT_REACTION_QUESTION_GRACE_MS: '1.5' })).toThrow(/CHAT_REACTION_QUESTION_GRACE_MS/);
    expect(() => validate({ ...BASE_ENV, CHAT_REACTION_QUESTION_GRACE_MS: 'soon' })).toThrow(/CHAT_REACTION_QUESTION_GRACE_MS/);
  });
});

describe('config.schema — session secret on a deployed environment', () => {
  const DEFAULT = 'dev-only-session-secret-change-me';

  it('keeps the development default for local dev and tests', () => {
    expect(validate({}).AUTH_SESSION_SECRET).toBe(DEFAULT);
  });

  it('fails boot on the default when DEPLOY_ENV is set', () => {
    const env = { DEPLOY_ENV: 'dev' };
    expect(() => validate(env)).toThrow(/AUTH_SESSION_SECRET/);
    expect(() => validate({ ...env, AUTH_SESSION_SECRET: DEFAULT })).toThrow(/AUTH_SESSION_SECRET/);
    expect(() => validate({ ...env, AUTH_SESSION_SECRET: '   ' })).toThrow(/AUTH_SESSION_SECRET/);
  });

  it('still boots with NODE_ENV=production alone (refused at use instead)', () => {
    expect(() => validate({ NODE_ENV: 'production' })).not.toThrow();
  });

  it('accepts a real secret on a deployed environment', () => {
    const cfg = validate({ DEPLOY_ENV: 'prod', AUTH_SESSION_SECRET: 's'.repeat(48) });
    expect(cfg.AUTH_SESSION_SECRET).toBe('s'.repeat(48));
  });
});

// specs/20261002-second-brain-learning-cycle (FR-027). Learning is on by
// default and has no accept step: a deliberate reversal of the 2026-09-21
// propose-then-accept rule, asserted here so a future reader sees it was a
// decision, not drift.
describe('config.schema: the learning pass (20261002, FR-027)', () => {
  it('ORG_LEARNING_ENABLED and ORG_LEARNING_USE_MODEL default to "true" and can each be switched off', () => {
    const defaults = validate({ ...BASE_ENV });
    expect(defaults.ORG_LEARNING_ENABLED).toBe('true');
    expect(defaults.ORG_LEARNING_USE_MODEL).toBe('true');
    const off = validate({ ...BASE_ENV, ORG_LEARNING_ENABLED: 'false', ORG_LEARNING_USE_MODEL: 'false' });
    expect(off.ORG_LEARNING_ENABLED).toBe('false');
    expect(off.ORG_LEARNING_USE_MODEL).toBe('false');
  });

  it('ORG_LEARNING_MODEL_TIMEOUT_MS defaults to 120000 and parses a positive integer', () => {
    expect(validate({ ...BASE_ENV }).ORG_LEARNING_MODEL_TIMEOUT_MS).toBe(120_000);
    expect(validate({ ...BASE_ENV, ORG_LEARNING_MODEL_TIMEOUT_MS: '30000' }).ORG_LEARNING_MODEL_TIMEOUT_MS).toBe(30_000);
  });

  it('ORG_LEARNING_MERGE_DISTANCE defaults to 0.25 and accepts a number in (0, 1]', () => {
    expect(validate({ ...BASE_ENV }).ORG_LEARNING_MERGE_DISTANCE).toBe(0.25);
    expect(validate({ ...BASE_ENV, ORG_LEARNING_MERGE_DISTANCE: '0.1' }).ORG_LEARNING_MERGE_DISTANCE).toBe(0.1);
    expect(validate({ ...BASE_ENV, ORG_LEARNING_MERGE_DISTANCE: '1' }).ORG_LEARNING_MERGE_DISTANCE).toBe(1);
    for (const bad of ['0', '-0.2', '1.5', 'near', '']) {
      expect(() => validate({ ...BASE_ENV, ORG_LEARNING_MERGE_DISTANCE: bad })).toThrow(/ORG_LEARNING_MERGE_DISTANCE/);
    }
  });

  it('ORG_LEARNING_MODEL_TIMEOUT_MS rejects zero, a negative, a fractional or a non-numeric value', () => {
    for (const bad of ['0', '-1', '1.5', 'soon']) {
      expect(() => validate({ ...BASE_ENV, ORG_LEARNING_MODEL_TIMEOUT_MS: bad })).toThrow(/ORG_LEARNING_MODEL_TIMEOUT_MS/);
    }
  });
});
