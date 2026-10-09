// model-provider.conformance.test.mjs — pluggable-core T024 (contracts/phase-0-ports.md,
// ModelProvider). Every provider name builds a Strands Model from a
// ModelProviderConfig without touching the environment; `memory` replays a final
// text; an unknown name throws naming the accepted values; model.mjs reads no env.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildModel, MODEL_PROVIDER_NAMES } from '../src/model.mjs';
import { modelConfigFromEnv, resolveModelProviderName } from '../src/model-config-from-env.mjs';
import { MEMORY_MODEL_ANSWER } from '../src/providers/memory-model.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

const CONFIGS = {
  ollama: { name: 'ollama', modelId: 'qwen3-coder:30b', label: 'qwen3-coder:30b (ollama)', baseUrl: 'http://localhost:11434/v1', apiKey: 'ollama', maxTokens: 8192 },
  bedrock: { name: 'bedrock', modelId: 'amazon.nova-lite-v1:0', label: 'amazon.nova-lite-v1:0 (bedrock)', region: 'us-east-1', maxTokens: 8192 },
  anthropic: { name: 'anthropic', modelId: 'claude-sonnet-5', label: 'claude-sonnet-5 (anthropic)', apiKey: 'sk-test', maxTokens: 8192 },
  'openai-compatible': { name: 'openai-compatible', modelId: 'llama', label: 'llama (openai-compatible)', baseUrl: 'http://localhost:8000/v1', apiKey: 'x', maxTokens: 8192 },
  memory: { name: 'memory', modelId: 'scripted', label: 'scripted (memory)', maxTokens: 256 },
};

// Found on production 2026-10-04: a request Bedrock refuses outright ended the investigation on the
// first busy minute (the account's quota was 10 requests a minute), because the SDK client gave up
// after its default three attempts. The client now waits throttling out.
test('the bedrock model\'s client retries throttling adaptively, long enough to span a minute', async () => {
  const saved = { ...process.env };
  try {
    const client = buildModel(CONFIGS.bedrock)._client;
    const strategy = await client.config.retryStrategy();
    assert.equal(strategy.mode, 'adaptive');
    assert.equal(await client.config.maxAttempts(), 10);
  } finally {
    process.env = saved;
  }
});

test('the config table covers every accepted provider name', () => {
  assert.deepEqual(Object.keys(CONFIGS).sort(), [...MODEL_PROVIDER_NAMES].sort());
});

for (const name of MODEL_PROVIDER_NAMES) {
  test(`buildModel({ name: '${name}' }) returns a Model with stream() and streamAggregated()`, () => {
    // Bedrock's branch deliberately deletes three AWS_* env vars; restore them so
    // the conformance suite leaves the process as it found it.
    const saved = { ...process.env };
    try {
      const model = buildModel(CONFIGS[name]);
      assert.equal(typeof model.stream, 'function');
      assert.equal(typeof model.streamAggregated, 'function');
      assert.equal(model.getConfig().modelId, CONFIGS[name].modelId);
    } finally {
      process.env = saved;
    }
  });
}

test('memory: streamAggregated yields a final assistant text and stops with endTurn', async () => {
  const model = buildModel(CONFIGS.memory);
  const gen = model.streamAggregated([{ role: 'user', content: [{ type: 'textBlock', text: 'hello' }] }]);
  let next = await gen.next();
  while (!next.done) next = await gen.next();
  const { message, stopReason } = next.value;
  assert.equal(stopReason, 'endTurn');
  assert.equal(message.role, 'assistant');
  const text = message.content.map((b) => b.text ?? '').join('');
  assert.equal(text, MEMORY_MODEL_ANSWER);
});

test('an unknown provider name throws naming the accepted values', () => {
  assert.throws(() => buildModel({ name: 'anthropic-direct', modelId: 'x', label: 'x', maxTokens: 1 }), (e) => {
    for (const n of MODEL_PROVIDER_NAMES) assert.ok(e.message.includes(n), `error should name ${n}`);
    return true;
  });
  assert.throws(() => buildModel(undefined));
});

test('model.mjs reads no environment (the config object is the only input)', () => {
  const source = readFileSync(join(HERE, '../src/model.mjs'), 'utf8');
  assert.ok(!source.includes('process.env'), 'model.mjs must not mention process.env');
});

test('resolveModelProviderName: MODEL_PROVIDER wins, the legacy alias is accepted, disagreement throws', () => {
  assert.equal(resolveModelProviderName({}), 'ollama');
  assert.equal(resolveModelProviderName({ LANDFALL_AGENT_PROVIDER: 'bedrock' }), 'bedrock');
  assert.equal(resolveModelProviderName({ MODEL_PROVIDER: 'memory' }), 'memory');
  assert.equal(resolveModelProviderName({ MODEL_PROVIDER: 'bedrock', LANDFALL_AGENT_PROVIDER: 'bedrock' }), 'bedrock');
  assert.throws(() => resolveModelProviderName({ MODEL_PROVIDER: 'ollama', LANDFALL_AGENT_PROVIDER: 'bedrock' }), /disagree/);
  assert.throws(() => resolveModelProviderName({ MODEL_PROVIDER: 'nope' }), /not a known provider/);
});

test('modelConfigFromEnv: the scripts default to ollama with the same defaults as config.schema.ts', () => {
  const cfg = modelConfigFromEnv({});
  assert.deepEqual(cfg, CONFIGS.ollama);
  const bedrock = modelConfigFromEnv({ LANDFALL_AGENT_PROVIDER: 'bedrock', BEDROCK_MODEL_ID: 'us.anthropic.claude-haiku-4-5-20251001-v1:0' });
  assert.equal(bedrock.label, 'us.anthropic.claude-haiku-4-5-20251001-v1:0 (bedrock)');
  assert.throws(() => modelConfigFromEnv({ MODEL_PROVIDER: 'anthropic' }), /ANTHROPIC_API_KEY/);
  assert.throws(() => modelConfigFromEnv({ MODEL_PROVIDER: 'openai-compatible' }), /OPENAI_COMPAT_BASE_URL/);
});
