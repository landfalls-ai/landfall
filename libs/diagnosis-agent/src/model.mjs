// Pluggable model provider (Strands). Local Ollama+Qwen for local dev/testing;
// real AWS Bedrock/Claude for deployed environments (dev, prod); selected by env.
import { OpenAIModel } from '@strands-agents/sdk/models/openai';
import { BedrockModel } from '@strands-agents/sdk/models/bedrock';

// The model id/inference-profile the app instance's IAM policy scopes
// bedrock:InvokeModel* to (deploy/aws/modules/app_instance/variables.tf's
// bedrock_model_arns, research.md Decision 13 — never a wildcard). Newer Claude
// models on Bedrock require invoking via an inference profile ARN/id rather
// than a bare on-demand model id ("on-demand throughput isn't supported").
// Haiku, deliberately — this runs on every demo-org creation and every manual
// re-diagnose in a budget-capped evaluation environment (035's $200 cap); a
// cheap, fast model is the right default for that traffic pattern, not Sonnet.
const DEFAULT_BEDROCK_MODEL_ID = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';

export function buildModel() {
  const provider = process.env.LANDFALL_AGENT_PROVIDER ?? 'ollama';
  if (provider === 'ollama') {
    return new OpenAIModel({
      api: 'chat',
      modelId: process.env.OLLAMA_MODEL ?? 'qwen3-coder:30b',
      apiKey: 'ollama', // Ollama ignores the key
      clientConfig: { baseURL: process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434/v1' },
    });
  }
  if (provider === 'bedrock') {
    return new BedrockModel({
      region: process.env.AWS_REGION ?? 'us-east-1',
      modelId: process.env.BEDROCK_MODEL_ID ?? DEFAULT_BEDROCK_MODEL_ID,
    });
  }
  throw new Error(`model provider "${provider}" not wired for local live sessions (use ollama or bedrock)`);
}
