// Pluggable model provider (Strands). Local Ollama+Qwen by default (dev/live);
// Bedrock/Claude in production; selected by env.
import { OpenAIModel } from '@strands-agents/sdk/models/openai';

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
  throw new Error(`model provider "${provider}" not wired for local live sessions (use ollama)`);
}
