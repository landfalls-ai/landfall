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
  });
});
