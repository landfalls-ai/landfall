// resolve-model-provider.ts — pluggable-core T020 (research.md R3/R5). The
// SINGLE table of per-provider defaults for the investigator's model, keyed on
// `AppConfigService.modelProvider` (MODEL_PROVIDER, or its LANDFALL_AGENT_PROVIDER
// alias). Replaces the default table diagnosis.service.ts used to duplicate
// (its `DEFAULT_OLLAMA_MODEL`/`DEFAULT_BEDROCK_MODEL`) and the env reads in
// libs/diagnosis-agent/src/model.mjs. The label format is unchanged:
// `${modelId} (${provider})`, so timeline output is byte-identical.
//
// Companion settings are validated here, not in the schema, because the
// requirement is conditional on the selected provider (the CXI_ENDPOINT rule,
// research.md R3): a missing key fails at boot with a message naming the
// variable rather than at the first investigation.
import { AppConfigService, assertNotProduction } from '@landfall/config';
import { type ModelProviderCapabilities, type ModelProviderConfig, type ModelProviderPort } from './model-provider.token';

/** The default output budget model.mjs's bedrock branch has always used. */
const DEFAULT_MAX_TOKENS = 8192;
const MEMORY_MAX_TOKENS = 256;

function label(config: Omit<ModelProviderConfig, 'label'>): ModelProviderConfig {
  return { ...config, label: `${config.modelId} (${config.name})` };
}

export function resolveModelProviderConfig(config: AppConfigService): ModelProviderConfig {
  const mp = config.modelProvider;
  switch (mp.name) {
    case 'ollama':
      return label({
        name: 'ollama',
        modelId: mp.ollama.modelId,
        baseUrl: mp.ollama.baseUrl,
        apiKey: 'ollama', // Ollama ignores the key
        maxTokens: DEFAULT_MAX_TOKENS,
      });
    case 'bedrock':
      return label({
        name: 'bedrock',
        modelId: mp.bedrock.modelId,
        region: config.aws.region,
        maxTokens: DEFAULT_MAX_TOKENS,
      });
    case 'anthropic':
      if (!mp.anthropic.apiKey) {
        throw new Error('MODEL_PROVIDER=anthropic requires ANTHROPIC_API_KEY');
      }
      return label({
        name: 'anthropic',
        modelId: mp.anthropic.modelId,
        apiKey: mp.anthropic.apiKey,
        maxTokens: DEFAULT_MAX_TOKENS,
      });
    case 'openai-compatible':
      if (!mp.openaiCompatible.baseUrl || !mp.openaiCompatible.modelId) {
        throw new Error('MODEL_PROVIDER=openai-compatible requires OPENAI_COMPAT_BASE_URL and OPENAI_COMPAT_MODEL');
      }
      return label({
        name: 'openai-compatible',
        modelId: mp.openaiCompatible.modelId,
        baseUrl: mp.openaiCompatible.baseUrl,
        // Some endpoints (a local vLLM, say) take no key; the OpenAI client still needs a string.
        apiKey: mp.openaiCompatible.apiKey || 'none',
        maxTokens: DEFAULT_MAX_TOKENS,
      });
    case 'memory':
      assertNotProduction('MODEL_PROVIDER=memory', config.nodeEnv);
      return label({ name: 'memory', modelId: 'scripted', maxTokens: MEMORY_MAX_TOKENS });
    default: {
      const never: never = mp.name;
      throw new Error(`model provider "${String(never)}" is not a known provider`);
    }
  }
}

/** Nest factory for the MODEL_PROVIDER token (`inject: [AppConfigService]`). */
export function resolveModelProvider(config: AppConfigService): ModelProviderPort {
  const resolved = resolveModelProviderConfig(config);
  const capabilities: ModelProviderCapabilities = {
    // The scripted memory model never asks for a tool; every real provider does.
    toolCalling: resolved.name !== 'memory',
    streaming: true,
    maxTokens: resolved.maxTokens,
  };
  return {
    name: resolved.name,
    config: resolved,
    modelLabel: () => resolved.label,
    capabilities: () => capabilities,
  };
}
