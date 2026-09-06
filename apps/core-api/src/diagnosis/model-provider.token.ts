// model-provider.token.ts — pluggable-core T020 (research.md R5, contracts/
// phase-0-ports.md ModelProvider). The Nest DI token for the CJS half of the
// model-provider port, mirroring org-memory/embedding-provider.token.ts: an
// interface has no runtime value Nest can key a provider on.
//
// The port is split across the CJS/ESM boundary on purpose. This side (the
// resolver in resolve-model-provider.ts) owns `name`, `config` and the label,
// so `agent.run.started` can carry the model BEFORE the ESM engine is loaded
// and a run stays visible on the timeline even when the engine cannot load.
// The ESM side (libs/diagnosis-agent/src/model.mjs) turns `config` into a
// Strands Model and never reads the environment.
export const MODEL_PROVIDER = Symbol('MODEL_PROVIDER');

export type ModelProviderName = 'ollama' | 'bedrock' | 'anthropic' | 'openai-compatible' | 'memory';

/**
 * Re-declared from `libs/diagnosis-agent/src/model-provider.d.mts` rather than
 * imported: core-api compiles under `moduleResolution: node`, which cannot
 * resolve a `.d.mts` (or the ESM package entry) from a CommonJS file. The two
 * declarations must stay identical; `agent-model-label.spec.ts` reads the
 * `.d.mts` as text and asserts every field named here is declared there.
 */
export interface ModelProviderConfig {
  readonly name: ModelProviderName;
  readonly modelId: string;
  /** Exactly `${modelId} (${name})` — the string recorded on `agent.run.started`. */
  readonly label: string;
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly region?: string;
  readonly maxTokens: number;
}

export interface ModelProviderCapabilities {
  toolCalling: boolean;
  streaming: boolean;
  maxTokens: number;
}

export interface ModelProviderPort {
  readonly name: ModelProviderName;
  readonly config: ModelProviderConfig;
  /** Non-empty; what the timeline records as the model that ran. */
  modelLabel(): string;
  capabilities(): ModelProviderCapabilities;
}
