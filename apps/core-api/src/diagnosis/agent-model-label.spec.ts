// agent-model-label.spec.ts — the timeline must name the model that actually ran.
//
// `agent.run.started` once carried the hardcoded string 'qwen (ollama)'. That is
// true on a laptop and false everywhere else: every deployed environment sets the
// provider to bedrock, so findings on dev were produced by Bedrock while the
// timeline asserted Ollama (observed live 2026-08-14 on an instance configured for
// `us.anthropic.claude-haiku-4-5-20251001-v1:0`). The timeline is the product's
// source of truth and what the postmortem is compiled from, so "which model
// produced this finding?" has to be answered honestly.
//
// pluggable-core (research.md R5) rewrote the guard. The label used to be derived
// from a default table duplicated in diagnosis.service.ts and checked against
// libs/diagnosis-agent/src/model.mjs by reading that file as text. Now there is
// ONE source: resolve-model-provider.ts builds a ModelProviderConfig (label
// included) from AppConfigService and the ESM `buildModel(config)` reads nothing
// from the environment. This spec asserts that split holds — the same
// shape-of-the-code approach as `no-bare-slug-org-reads.spec.ts` and
// `signals/sc010-no-bespoke-wiring.spec.ts`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppConfigService } from '@landfall/config';
import { NotProductionError } from '@landfall/config';
import { resolveModelProvider } from './resolve-model-provider';
import type { ModelProviderName } from './model-provider.token';

const LIB = join(__dirname, '../../../../libs/diagnosis-agent/src');
const MODEL_MJS = join(LIB, 'model.mjs');
const MODEL_PROVIDER_DMTS = join(LIB, 'model-provider.d.mts');
const DIAGNOSIS_SERVICE = join(__dirname, 'diagnosis.service.ts');
const CHAT_REACTION_SERVICE = join(__dirname, 'chat-reaction.service.ts');

const ALL_NAMES: ModelProviderName[] = ['ollama', 'bedrock', 'anthropic', 'openai-compatible', 'memory'];

type ModelProviderView = AppConfigService['modelProvider'];

function fakeConfig(name: ModelProviderName, overrides: Partial<ModelProviderView> = {}, nodeEnv = 'test'): AppConfigService {
  const modelProvider: ModelProviderView = {
    name,
    ollama: { baseUrl: 'http://localhost:11434/v1', modelId: 'qwen3-coder:30b' },
    bedrock: { modelId: 'amazon.nova-lite-v1:0' },
    anthropic: { apiKey: 'sk-ant-test', modelId: 'claude-sonnet-5' },
    openaiCompatible: { baseUrl: 'http://localhost:8000/v1', apiKey: '', modelId: 'llama' },
    ...overrides,
  };
  return { modelProvider, aws: { region: 'us-east-1' }, nodeEnv } as unknown as AppConfigService;
}

describe('resolveModelProvider — the one source of the model label', () => {
  it('reports Bedrock, with the configured model id, on a deployed environment', () => {
    const port = resolveModelProvider(fakeConfig('bedrock', { bedrock: { modelId: 'us.anthropic.claude-haiku-4-5-20251001-v1:0' } }));
    expect(port.modelLabel()).toBe('us.anthropic.claude-haiku-4-5-20251001-v1:0 (bedrock)');
    expect(port.config.region).toBe('us-east-1');
  });

  it('never reports Ollama when the provider is Bedrock — the actual regression', () => {
    const label = resolveModelProvider(fakeConfig('bedrock')).modelLabel();
    expect(label).not.toContain('ollama');
    expect(label).toBe('amazon.nova-lite-v1:0 (bedrock)');
  });

  it('reports Ollama locally with the schema default model', () => {
    expect(resolveModelProvider(fakeConfig('ollama')).modelLabel()).toBe('qwen3-coder:30b (ollama)');
  });

  it('honours an overridden local model', () => {
    const port = resolveModelProvider(fakeConfig('ollama', { ollama: { baseUrl: 'http://ollama:11434/v1', modelId: 'llama3:70b' } }));
    expect(port.modelLabel()).toBe('llama3:70b (ollama)');
    expect(port.config.baseUrl).toBe('http://ollama:11434/v1');
  });

  it.each(ALL_NAMES)('produces a non-empty `${modelId} (${name})` label for %s', (name) => {
    const port = resolveModelProvider(fakeConfig(name));
    expect(port.name).toBe(name);
    expect(port.modelLabel()).toBe(`${port.config.modelId} (${name})`);
    expect(port.config.label).toBe(port.modelLabel());
    expect(port.config.modelId.length).toBeGreaterThan(0);
    expect(port.capabilities().maxTokens).toBe(port.config.maxTokens);
    expect(port.capabilities().streaming).toBe(true);
  });

  it('fails at boot when anthropic has no ANTHROPIC_API_KEY', () => {
    expect(() => resolveModelProvider(fakeConfig('anthropic', { anthropic: { apiKey: '', modelId: 'claude-sonnet-5' } }))).toThrow(
      /ANTHROPIC_API_KEY/,
    );
  });

  it('fails at boot when openai-compatible lacks its base URL or model', () => {
    expect(() =>
      resolveModelProvider(fakeConfig('openai-compatible', { openaiCompatible: { baseUrl: '', apiKey: '', modelId: 'llama' } })),
    ).toThrow(/OPENAI_COMPAT_BASE_URL/);
    expect(() =>
      resolveModelProvider(fakeConfig('openai-compatible', { openaiCompatible: { baseUrl: 'http://x/v1', apiKey: '', modelId: '' } })),
    ).toThrow(/OPENAI_COMPAT_MODEL/);
  });

  it('gives an openai-compatible endpoint with no key a placeholder key, since the client requires a string', () => {
    expect(resolveModelProvider(fakeConfig('openai-compatible')).config.apiKey).toBe('none');
  });

  it('refuses the memory provider in production', () => {
    expect(() => resolveModelProvider(fakeConfig('memory', {}, 'production'))).toThrow(NotProductionError);
    expect(resolveModelProvider(fakeConfig('memory')).capabilities().toolCalling).toBe(false);
  });
});

describe('drift guard — the label has one source and the ESM side reads no env', () => {
  const modelSource = readFileSync(MODEL_MJS, 'utf8');
  const serviceSource = readFileSync(DIAGNOSIS_SERVICE, 'utf8');

  it('model.mjs contains no process.env read', () => {
    expect(modelSource).not.toContain('process.env');
  });

  it('model.mjs takes the config object and branches on every provider name', () => {
    expect(modelSource).toContain('export function buildModel(config)');
    for (const name of ALL_NAMES) expect(modelSource).toContain(`'${name}'`);
  });

  it('diagnosis.service.ts no longer carries its own default table', () => {
    expect(serviceSource).not.toContain('DEFAULT_OLLAMA_MODEL');
    expect(serviceSource).not.toContain('DEFAULT_BEDROCK_MODEL');
    expect(serviceSource).not.toContain('process.env.LANDFALL_AGENT_PROVIDER');
    expect(serviceSource).toContain('this.modelProvider.modelLabel()');
    expect(serviceSource).toContain('buildModel(this.modelProvider.config)');
  });

  it('chat-reaction.service.ts hands the same config to the engine', () => {
    expect(readFileSync(CHAT_REACTION_SERVICE, 'utf8')).toContain('engine.buildModel(this.modelProvider.config)');
  });

  it('the CJS re-declaration of ModelProviderConfig names only fields the lib declares', () => {
    const dmts = readFileSync(MODEL_PROVIDER_DMTS, 'utf8');
    for (const field of ['name', 'modelId', 'label', 'baseUrl', 'apiKey', 'region', 'maxTokens']) {
      expect(dmts).toMatch(new RegExp(`readonly ${field}\\??:`));
    }
    for (const name of ALL_NAMES) expect(dmts).toContain(`'${name}'`);
  });
});
