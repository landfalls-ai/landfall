// usage.ts: turn what a model run reports into the two numbers the ledger stores.
//
// The Strands SDK (1.10.0, @strands-agents/sdk) puts token usage on `AgentResult.metrics` as
// `accumulatedUsage: { inputTokens, outputTokens, totalTokens }`, summed across every model call of the
// run. That is read here defensively: a provider that reports nothing (some local models) yields zeros,
// never a throw, because failing to record usage must not fail the run.

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  /** Model calls the agent loop made, when the SDK reports it. */
  cycleCount: number;
}

export const NO_USAGE: Readonly<TokenUsage> = Object.freeze({ inputTokens: 0, outputTokens: 0, cycleCount: 0 });

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Reads token usage from a Strands `AgentResult`, or from anything shaped like one. */
export function usageFromResult(result: unknown): TokenUsage {
  if (result === null || typeof result !== 'object') return { ...NO_USAGE };
  const metrics = (result as { metrics?: unknown }).metrics;
  if (metrics === null || typeof metrics !== 'object') return { ...NO_USAGE };
  const m = metrics as { accumulatedUsage?: unknown; cycleCount?: unknown };
  const u = m.accumulatedUsage;
  if (u === null || typeof u !== 'object') return { ...NO_USAGE, cycleCount: count(m.cycleCount) };
  const usage = u as { inputTokens?: unknown; outputTokens?: unknown };
  return {
    inputTokens: count(usage.inputTokens),
    outputTokens: count(usage.outputTokens),
    cycleCount: count(m.cycleCount),
  };
}

/** A rough token count for text when the provider reports none: about four characters a token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
