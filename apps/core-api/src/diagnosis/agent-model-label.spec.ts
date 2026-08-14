// agent-model-label.spec.ts — the timeline must name the model that actually ran.
//
// `agent.run.started` carried the hardcoded string 'qwen (ollama)'. That is true on
// a laptop and false everywhere else: every deployed environment renders
// `LANDFALL_AGENT_PROVIDER=bedrock` into the container env, so findings on dev were
// produced by Bedrock while the timeline asserted Ollama. Observed live on
// 2026-08-14 — a real incident's `agent.run.started` read `qwen (ollama)` on an
// instance configured for `us.anthropic.claude-haiku-4-5-20251001-v1:0`.
//
// That matters more here than a wrong label usually would: this timeline is the
// product's source of truth, it is what the scribe compiles the postmortem from, and
// "which model produced this finding?" is exactly the sort of question a postmortem
// is read to answer.
//
// The second describe block is a DRIFT GUARD. The label is derived from the same
// environment variables as `libs/diagnosis-agent/src/model.mjs`, but the defaults are
// necessarily duplicated (that module imports the Strands SDK at module scope, and
// the label is emitted before the ESM engine is loaded on purpose). Duplicated
// constants that must agree are a silent-drift risk, so this reads the other file and
// asserts they still match — the same shape-of-the-code approach as
// `no-bare-slug-org-reads.spec.ts` and `signals/sc010-no-bespoke-wiring.spec.ts`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentModelLabel } from './diagnosis.service';

const MODEL_MJS = join(
  __dirname,
  '../../../../libs/diagnosis-agent/src/model.mjs',
);

describe('agentModelLabel — names the model that actually ran', () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env = { ...saved };
  });

  it('reports Bedrock, with the configured model id, on a deployed environment', () => {
    process.env.LANDFALL_AGENT_PROVIDER = 'bedrock';
    process.env.BEDROCK_MODEL_ID = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';

    expect(agentModelLabel()).toBe(
      'us.anthropic.claude-haiku-4-5-20251001-v1:0 (bedrock)',
    );
  });

  it('never reports Ollama when the provider is Bedrock — the actual regression', () => {
    process.env.LANDFALL_AGENT_PROVIDER = 'bedrock';
    delete process.env.BEDROCK_MODEL_ID;

    const label = agentModelLabel();
    expect(label).not.toContain('ollama');
    expect(label).toContain('bedrock');
  });

  it('falls back to the same Bedrock default buildModel() uses', () => {
    process.env.LANDFALL_AGENT_PROVIDER = 'bedrock';
    delete process.env.BEDROCK_MODEL_ID;

    expect(agentModelLabel()).toBe('amazon.nova-lite-v1:0 (bedrock)');
  });

  it('reports Ollama locally, where no provider is set at all', () => {
    delete process.env.LANDFALL_AGENT_PROVIDER;
    delete process.env.OLLAMA_MODEL;

    expect(agentModelLabel()).toBe('qwen3-coder:30b (ollama)');
  });

  it('honours an overridden local model', () => {
    process.env.LANDFALL_AGENT_PROVIDER = 'ollama';
    process.env.OLLAMA_MODEL = 'llama3:70b';

    expect(agentModelLabel()).toBe('llama3:70b (ollama)');
  });

  it('reports an unwired provider as itself rather than inventing a model', () => {
    process.env.LANDFALL_AGENT_PROVIDER = 'anthropic-direct';

    // buildModel() throws for this; the label must not claim some other model ran.
    expect(agentModelLabel()).toBe('anthropic-direct');
  });
});

describe('drift guard — the duplicated defaults still match model.mjs', () => {
  const source = readFileSync(MODEL_MJS, 'utf8');

  it('uses the same Ollama default', () => {
    expect(source).toContain("'qwen3-coder:30b'");
  });

  it('uses the same Bedrock default', () => {
    expect(source).toContain("'amazon.nova-lite-v1:0'");
  });

  it('still reads the same environment variables', () => {
    for (const key of [
      'LANDFALL_AGENT_PROVIDER',
      'BEDROCK_MODEL_ID',
      'OLLAMA_MODEL',
    ]) {
      expect(source).toContain(key);
    }
  });
});
