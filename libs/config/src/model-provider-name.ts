// model-provider-name.ts — pluggable-core T010 (research.md R3). The one
// TypeScript home of the selector rule for the investigator's model provider:
// `MODEL_PROVIDER`, else the legacy `LANDFALL_AGENT_PROVIDER` alias (accepted for
// one release), else `ollama`; both set to different values is an error.
//
// `AppConfigService.modelProvider` applies the same rule for the app; this
// standalone function exists for the scripts that run without the Nest config
// module (libs/org-memory/scripts/backfill-embeddings.ts, the diagnosis-agent
// local harness). `libs/diagnosis-agent/src/model-config-from-env.mjs` carries
// an ESM copy for the lib's own .mjs scripts.

export const MODEL_PROVIDER_NAMES = ['ollama', 'bedrock', 'anthropic', 'openai-compatible', 'memory'] as const;
export type ModelProviderName = (typeof MODEL_PROVIDER_NAMES)[number];

export function resolveModelProviderName(env: Record<string, string | undefined> = process.env): ModelProviderName {
  const explicit = env.MODEL_PROVIDER?.trim() || undefined;
  const legacy = env.LANDFALL_AGENT_PROVIDER?.trim() || undefined;
  if (explicit && legacy && explicit !== legacy) {
    throw new Error(
      `MODEL_PROVIDER=${explicit} and LANDFALL_AGENT_PROVIDER=${legacy} disagree; set only MODEL_PROVIDER (accepted: ${MODEL_PROVIDER_NAMES.join(', ')})`,
    );
  }
  const name = explicit ?? legacy ?? 'ollama';
  if (!(MODEL_PROVIDER_NAMES as readonly string[]).includes(name)) {
    throw new Error(`model provider "${name}" is not a known provider (accepted: ${MODEL_PROVIDER_NAMES.join(', ')})`);
  }
  return name as ModelProviderName;
}
