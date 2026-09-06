// model-config-from-env.mjs — the ONLY place this lib's own scripts (smoke*,
// live-session, eval, capture) read the environment to build a
// ModelProviderConfig. Production never uses it: core-api builds the config in
// apps/core-api/src/diagnosis/resolve-model-provider.ts from AppConfigService,
// which is the single source of the per-provider defaults. The defaults below
// mirror libs/config/src/config.schema.ts so a script and the app pick the same
// model for the same environment.
//
// The name rule (MODEL_PROVIDER, else the legacy LANDFALL_AGENT_PROVIDER alias,
// else ollama; both set and different is an error) is the same one
// libs/config/src/model-provider-name.ts implements for TypeScript callers —
// duplicated here because an .mjs script cannot import that TS module without
// ts-node.
import { MODEL_PROVIDER_NAMES } from './model.mjs';

const DEFAULTS = Object.freeze({
  OLLAMA_BASE_URL: 'http://localhost:11434/v1',
  OLLAMA_MODEL: 'qwen3-coder:30b',
  BEDROCK_MODEL_ID: 'amazon.nova-lite-v1:0',
  ANTHROPIC_MODEL: 'claude-sonnet-5',
  AWS_REGION: 'us-east-1',
});

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {import('./model-provider.d.mts').ModelProviderName}
 */
export function resolveModelProviderName(env = process.env) {
  const explicit = env.MODEL_PROVIDER?.trim() || undefined;
  const legacy = env.LANDFALL_AGENT_PROVIDER?.trim() || undefined;
  if (explicit && legacy && explicit !== legacy) {
    throw new Error(
      `MODEL_PROVIDER=${explicit} and LANDFALL_AGENT_PROVIDER=${legacy} disagree; set only MODEL_PROVIDER (accepted: ${MODEL_PROVIDER_NAMES.join(', ')})`,
    );
  }
  const name = explicit ?? legacy ?? 'ollama';
  if (!MODEL_PROVIDER_NAMES.includes(name)) {
    throw new Error(`model provider "${name}" is not a known provider (accepted: ${MODEL_PROVIDER_NAMES.join(', ')})`);
  }
  // Narrowed by the membership check just above, which is the whole validation.
  return /** @type {import('./model-provider.d.mts').ModelProviderName} */ (name);
}

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {import('./model-provider.d.mts').ModelProviderConfig}
 */
export function modelConfigFromEnv(env = process.env) {
  const name = resolveModelProviderName(env);
  /** @param {keyof typeof DEFAULTS} key */
  const pick = (key) => env[key]?.trim() || DEFAULTS[key];
  /**
   * @param {string} modelId
   * @param {Omit<Partial<import('./model-provider.d.mts').ModelProviderConfig>, 'name' | 'modelId' | 'label'>} rest
   */
  const labelled = (modelId, rest) => ({ name, modelId, label: `${modelId} (${name})`, maxTokens: 8192, ...rest });
  switch (name) {
    case 'ollama':
      return labelled(pick('OLLAMA_MODEL'), { baseUrl: pick('OLLAMA_BASE_URL'), apiKey: 'ollama' });
    case 'bedrock':
      return labelled(pick('BEDROCK_MODEL_ID'), { region: pick('AWS_REGION') });
    case 'anthropic':
      if (!env.ANTHROPIC_API_KEY) throw new Error('MODEL_PROVIDER=anthropic needs ANTHROPIC_API_KEY');
      return labelled(pick('ANTHROPIC_MODEL'), { apiKey: env.ANTHROPIC_API_KEY });
    case 'openai-compatible':
      if (!env.OPENAI_COMPAT_BASE_URL || !env.OPENAI_COMPAT_MODEL) {
        throw new Error('MODEL_PROVIDER=openai-compatible needs OPENAI_COMPAT_BASE_URL and OPENAI_COMPAT_MODEL');
      }
      return labelled(env.OPENAI_COMPAT_MODEL, { baseUrl: env.OPENAI_COMPAT_BASE_URL, apiKey: env.OPENAI_COMPAT_API_KEY || 'none' });
    case 'memory':
      return labelled('scripted', { maxTokens: 256 });
    default:
      throw new Error(`unreachable: ${name}`);
  }
}
