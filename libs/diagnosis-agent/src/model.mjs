// Pluggable model provider (Strands). Local Ollama+Qwen for local dev/testing;
// real AWS Bedrock/Claude for deployed environments (dev, prod); selected by env.
import { OpenAIModel } from '@strands-agents/sdk/models/openai';
import { BedrockModel } from '@strands-agents/sdk/models/bedrock';

// The model id the app instance's IAM policy scopes bedrock:InvokeModel* to
// (deploy/aws/modules/app_instance/variables.tf's bedrock_model_arns, research.md
// Decision 13 — never a wildcard). Nova Lite, deliberately: this runs on every
// demo-org creation and every manual re-diagnose in a budget-capped evaluation
// environment (035's $200 cap) — ~17-30x cheaper than Claude Haiku 4.5 with its
// own separate Bedrock quota bucket, and extended thinking isn't a requirement
// for this workload. Supports ON_DEMAND directly (no cross-region inference
// profile needed, unlike the Claude models this project used before — confirmed
// via `aws bedrock list-foundation-models`).
const DEFAULT_BEDROCK_MODEL_ID = 'amazon.nova-lite-v1:0';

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
    // Root-caused ECONNREFUSED 127.0.0.1:4566 bug: feature 002's LocalStack-targeting
    // config (AWS_ENDPOINT_URL/AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY — read explicitly
    // by CloudWatchPlugin (and, until suggest-only remediation, the AWS write adapter) via config.aws, and populated in THIS
    // container's real env by feature 002's own SSM secrets) shares its names with the
    // GENERIC environment variables the AWS SDK v3 default credential/endpoint chain
    // recognizes for EVERY client. BedrockModel takes no explicit endpoint/credentials
    // override, so it silently inherited these — landing on LocalStack's port with
    // LocalStack's dummy creds instead of real Bedrock + the EC2 instance's IAM role.
    // Clearing them here is safe: CloudWatchPlugin (and, until suggest-only remediation, the AWS write adapter) already
    // captured config.aws's values in their own closures at NestJS bootstrap (long
    // before any diagnosis run), so they never re-read process.env afterward.
    delete process.env.AWS_ENDPOINT_URL;
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;

    // No thinking/reasoning config here — that's an Anthropic-specific Converse
    // field (additionalModelRequestFields.thinking); Nova doesn't support it and
    // would reject the request if it were sent.
    return new BedrockModel({
      region: process.env.AWS_REGION ?? 'us-east-1',
      modelId: process.env.BEDROCK_MODEL_ID ?? DEFAULT_BEDROCK_MODEL_ID,
      maxTokens: 8192,
    });
  }
  throw new Error(`model provider "${provider}" not wired for local live sessions (use ollama or bedrock)`);
}
