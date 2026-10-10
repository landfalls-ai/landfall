// prices.ts: an ESTIMATE of what token usage costs, for the per-organization usage report.
//
// These are not billing data. Bedrock bills by token at the prices on the AWS Bedrock pricing page,
// which change; the numbers below were written from public list prices without checking them against
// the live page, and they omit cache, batch and regional differences. The report labels every figure
// an estimate. Override them without a deploy by setting AI_PRICE_TABLE_JSON (see parsePriceTable),
// and compare the report's total with the Cost Explorer figure before relying on either.

export interface ModelPrice {
  /** US dollars per million input tokens. */
  inputPerMTok: number;
  /** US dollars per million output tokens. */
  outputPerMTok: number;
}

/**
 * Keyed by a substring of the model id, so a cross-region inference profile such as
 * `us.anthropic.claude-haiku-4-5-20251001-v1:0` and the bare model id resolve to the same price. The
 * longest matching key wins.
 */
export const DEFAULT_PRICES: Readonly<Record<string, ModelPrice>> = Object.freeze({
  'claude-haiku-4-5': { inputPerMTok: 1, outputPerMTok: 5 },
  'nova-lite': { inputPerMTok: 0.06, outputPerMTok: 0.24 },
  'titan-embed-text-v2': { inputPerMTok: 0.02, outputPerMTok: 0 },
});

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/** Looks a price up for a model id. Undefined when the model is not in the table. */
export function priceFor(modelId: string, table: Readonly<Record<string, ModelPrice>> = DEFAULT_PRICES): ModelPrice | undefined {
  let best: string | undefined;
  for (const key of Object.keys(table)) {
    if (modelId.includes(key) && (best === undefined || key.length > best.length)) best = key;
  }
  return best === undefined ? undefined : table[best];
}

/** The estimated cost of one usage record, in US dollars. 0 for a model not in the table. */
export function estimateCostUsd(usage: Usage, modelId: string, table: Readonly<Record<string, ModelPrice>> = DEFAULT_PRICES): number {
  const price = priceFor(modelId, table);
  if (!price) return 0;
  return (usage.inputTokens * price.inputPerMTok + usage.outputTokens * price.outputPerMTok) / 1_000_000;
}

/**
 * Reads AI_PRICE_TABLE_JSON: `{"<model id substring>": {"inputPerMTok": 1, "outputPerMTok": 5}}`.
 * Entries that are not well formed are skipped, never thrown on, and the built-in table stays in
 * place for every key the override does not name. An unparseable value is the built-in table.
 */
export function parsePriceTable(raw: string | undefined): Record<string, ModelPrice> {
  const table: Record<string, ModelPrice> = { ...DEFAULT_PRICES };
  if (!raw || !raw.trim()) return table;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return table;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return table;
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (value === null || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    const input = v['inputPerMTok'];
    const output = v['outputPerMTok'];
    if (typeof input !== 'number' || typeof output !== 'number') continue;
    if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) continue;
    table[key] = { inputPerMTok: input, outputPerMTok: output };
  }
  return table;
}
