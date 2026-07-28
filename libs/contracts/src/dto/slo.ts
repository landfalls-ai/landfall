import { z } from 'zod';

/**
 * Create an SLO Definition (feature 032, Slice A of GitHub issue #107).
 * `source`/`operation`/`params` are passed straight through to the existing
 * `libs/signals` PluginRegistry read proxy — no new signal abstraction.
 * `totalCountPath`/`badCountPath` are a caller-supplied good/bad field mapping
 * into that operation's RAW response shape (the platform does not normalize
 * provider payloads — feature 002 US2 / spec.md Clarifications).
 */
export const CreateSloDefinitionSchema = z.object({
  name: z.string().min(1),
  source: z.string().min(1),
  operation: z.string().min(1),
  params: z.record(z.unknown()).default({}),
  totalCountPath: z.string().min(1),
  badCountPath: z.string().min(1),
  /** Objective in basis points, e.g. 9990 = 99.90%. */
  objectiveBps: z.number().int().min(1).max(10_000),
  /** Rolling SLO window, in days. */
  windowDays: z.number().int().min(1),
  /**
   * Optional caller-declared time-range param keys (feature 032 follow-up
   * fix, PR #114 review): when both are set, the evaluator overrides these
   * two keys in a copy of `params` with a fresh [now-lookback, now] range for
   * each fast/slow/full-window read it issues per tick, instead of replaying
   * one static read for all three. Mirrors totalCountPath/badCountPath's
   * caller-supplied, no-normalization design — the platform never guesses a
   * provider's param naming. Omit for a non-windowed operation (e.g.
   * describeTargetHealth) or to keep the single-static-read behavior.
   */
  startParamKey: z.string().min(1).optional(),
  endParamKey: z.string().min(1).optional(),
  /** How to encode the computed bounds into startParamKey/endParamKey.
   * Defaults to ISO 8601 (CloudWatch StartTime/EndTime, Datadog logs
   * from/to); operations using epoch units (Datadog metrics from/to,
   * CloudWatch Logs startTime/endTime) must say so explicitly. */
  timeParamEncoding: z.enum(['iso', 'epoch_ms', 'epoch_s']).default('iso'),
});
export type CreateSloDefinition = z.infer<typeof CreateSloDefinitionSchema>;

export const SloDefinitionViewSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  source: z.string(),
  operation: z.string(),
  params: z.record(z.unknown()),
  totalCountPath: z.string(),
  badCountPath: z.string(),
  objectiveBps: z.number(),
  windowDays: z.number(),
  startParamKey: z.string().nullable(),
  endParamKey: z.string().nullable(),
  timeParamEncoding: z.enum(['iso', 'epoch_ms', 'epoch_s']),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SloDefinitionView = z.infer<typeof SloDefinitionViewSchema>;

/** One window's burn-rate outcome (see `libs/slo` for the pure computation). */
export const BurnRateWindowResultSchema = z.object({
  window: z.object({ label: z.string(), longMs: z.number(), shortMs: z.number() }),
  burnMultiple: z.number().nullable(),
  indeterminate: z.boolean(),
});

/** The evaluator's latest, ephemeral result for one SLO (never persisted as a
 * new event — see spec.md Clarifications; recomputed fresh each evaluation tick). */
export const BurnRateResultViewSchema = z.object({
  sloId: z.string().uuid(),
  evaluatedAt: z.string(),
  remainingBudgetFraction: z.number().nullable(),
  windows: z.array(BurnRateWindowResultSchema),
  burnMultiple: z.number().nullable(),
  projectedBreachMs: z.number().nullable(),
  stale: z.boolean(),
  provenance: z.array(
    z.object({ source: z.string(), operation: z.string(), fetchedAt: z.string() }),
  ),
});
export type BurnRateResultView = z.infer<typeof BurnRateResultViewSchema>;
