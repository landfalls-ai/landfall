// model-provider.d.mts — pluggable-core (T017, research.md R5). The ONE
// declaration of the model-provider config that crosses the CJS/ESM boundary.
//
// The CJS side (apps/core-api/src/diagnosis/resolve-model-provider.ts) builds a
// ModelProviderConfig from AppConfigService and owns the label; the ESM side
// (src/model.mjs) turns that object into a Strands Model. Neither side reads
// process.env for this: the resolver is the single source of the per-provider
// defaults, and `buildModel` is a pure function of its argument.
//
// core-api compiles under `moduleResolution: node`, which cannot resolve a
// `.d.mts` from a CommonJS file, so `model-provider.token.ts` re-declares this
// shape verbatim; `agent-model-label.spec.ts` keeps the two in step.

export type ModelProviderName = 'ollama' | 'bedrock' | 'anthropic' | 'openai-compatible' | 'memory';

export interface ModelProviderConfig {
  readonly name: ModelProviderName;
  /** The provider's model identifier (Ollama tag, Bedrock model id, Anthropic model name, ...). */
  readonly modelId: string;
  /** Human-readable label recorded on `agent.run.started`: exactly `${modelId} (${name})`. */
  readonly label: string;
  /** OpenAI-compatible endpoint (ollama, openai-compatible). */
  readonly baseUrl?: string;
  /** API key for hosted providers; ollama carries its dummy key here. */
  readonly apiKey?: string;
  /** AWS region for bedrock. */
  readonly region?: string;
  readonly maxTokens: number;
}

/** Turns a resolved config into a Strands `Model` (`stream`/`streamAggregated`). Throws on an unknown name. */
export declare function buildModel(config: ModelProviderConfig): unknown;

/** Every accepted `ModelProviderName`, in the order the error messages list them. */
export declare const MODEL_PROVIDER_NAMES: readonly ModelProviderName[];
