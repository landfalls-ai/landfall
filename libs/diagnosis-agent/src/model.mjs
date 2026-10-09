// Pluggable model provider (Strands). `buildModel(config)` is a pure function
// of a ModelProviderConfig (src/model-provider.d.mts): it reads NO environment.
// The CJS resolver in core-api (resolve-model-provider.ts) owns the per-provider
// defaults and the timeline label; the lib's own scripts build their config
// through src/model-config-from-env.mjs. Selected by `config.name`:
//   ollama            local Ollama through its OpenAI-compatible endpoint (dev default)
//   bedrock           AWS Bedrock Converse (deployed environments)
//   anthropic         Anthropic Messages API directly
//   openai-compatible any OpenAI-compatible endpoint (vLLM, LiteLLM, LM Studio, OpenRouter)
//   memory            a scripted model for tests (never production)
import { OpenAIModel } from '@strands-agents/sdk/models/openai';
import { BedrockModel } from '@strands-agents/sdk/models/bedrock';
import { AnthropicModel } from '@strands-agents/sdk/models/anthropic';
import { MemoryModel } from './providers/memory-model.mjs';
import { scrubLocalStackAwsEnv } from './providers/bedrock-env-scrub.mjs';

/** The Bedrock runtime client's retry policy (see the bedrock branch below). */
export const BEDROCK_CLIENT_RETRY = Object.freeze({ retryMode: 'adaptive', maxAttempts: 10 });

export const MODEL_PROVIDER_NAMES = Object.freeze(['ollama', 'bedrock', 'anthropic', 'openai-compatible', 'memory']);

/**
 * @param {import('./model-provider.d.mts').ModelProviderConfig} config
 * @returns {import('@strands-agents/sdk').Model}
 */
export function buildModel(config) {
  if (!config || typeof config !== 'object') {
    throw new Error(`buildModel() needs a ModelProviderConfig (accepted providers: ${MODEL_PROVIDER_NAMES.join(', ')})`);
  }
  switch (config.name) {
    case 'ollama':
    case 'openai-compatible':
      if (!config.baseUrl) throw new Error(`model provider "${config.name}" needs baseUrl`);
      // Pre-feature behaviour passed NO maxTokens on this branch (the SDK default
      // applied); only Bedrock pinned 8192. Keep that byte-identical (FR-002):
      // an explicit cap is honoured only when the resolver sets one for a
      // non-default provider.
      return new OpenAIModel({
        api: 'chat',
        modelId: config.modelId,
        ...(config.name === 'openai-compatible' && config.maxTokens ? { maxTokens: config.maxTokens } : {}),
        // Ollama ignores the key; the resolver passes its dummy 'ollama' value.
        apiKey: config.apiKey ?? 'ollama',
        clientConfig: { baseURL: config.baseUrl },
      });
    case 'bedrock':
      // See providers/bedrock-env-scrub.mjs — a deliberate process-level side
      // effect (the AWS SDK's default chain would otherwise pick up LocalStack).
      scrubLocalStackAwsEnv();
      // No thinking/reasoning config here — that's an Anthropic-specific Converse
      // field (additionalModelRequestFields.thinking); Nova doesn't support it and
      // would reject the request if it were sent.
      return new BedrockModel({
        region: config.region ?? 'us-east-1',
        modelId: config.modelId,
        maxTokens: config.maxTokens,
        // A request Bedrock refuses outright (HTTP 429, ThrottlingException) reaches the Strands
        // agent as a plain error, not its ModelThrottledError, so the agent's own retry never runs
        // and the investigation gives up on the first busy minute. Production's per-minute request
        // quota is small (10 for Haiku 4.5 on 2026-10-04), so the SDK client waits it out instead:
        // adaptive mode slows the client down on throttling, with enough attempts to span a minute.
        clientConfig: BEDROCK_CLIENT_RETRY,
      });
    case 'anthropic':
      if (!config.apiKey) throw new Error('model provider "anthropic" needs apiKey (ANTHROPIC_API_KEY)');
      return new AnthropicModel({
        apiKey: config.apiKey,
        modelId: config.modelId,
        maxTokens: config.maxTokens,
      });
    case 'memory':
      return new MemoryModel({ modelId: config.modelId, maxTokens: config.maxTokens });
    default:
      throw new Error(
        `model provider "${String(config.name)}" is not a known provider (accepted: ${MODEL_PROVIDER_NAMES.join(', ')})`,
      );
  }
}
