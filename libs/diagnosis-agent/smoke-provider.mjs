// Live smoke test for buildModel() itself — exercises any provider via the
// exact function the real diagnosis agent calls (unlike smoke.mjs, which adds a
// tool to the loop). The config is built from env by model-config-from-env.mjs,
// the scripts' one env-reading seam; core-api builds it from AppConfigService.
// Run:
//   MODEL_PROVIDER=ollama  node libs/diagnosis-agent/smoke-provider.mjs
//   MODEL_PROVIDER=bedrock AWS_REGION=us-east-1 node libs/diagnosis-agent/smoke-provider.mjs
//   MODEL_PROVIDER=anthropic ANTHROPIC_API_KEY=... node libs/diagnosis-agent/smoke-provider.mjs
//   MODEL_PROVIDER=memory node libs/diagnosis-agent/smoke-provider.mjs
// (LANDFALL_AGENT_PROVIDER is still accepted as an alias for one release.)
import { Agent } from '@strands-agents/sdk';
import { buildModel } from './src/model.mjs';
import { modelConfigFromEnv } from './src/model-config-from-env.mjs';

const config = modelConfigFromEnv();
console.log(`[smoke] provider=${config.name} model=${config.label}`);
const model = buildModel(config);
const agent = new Agent({ model, systemPrompt: 'You are terse. Reply with exactly one short sentence.' });
let text = '';
for await (const ev of agent.stream('Say hello and confirm you are working.')) {
  const delta = ev?.delta?.text ?? ev?.text ?? ev?.content;
  if (typeof delta === 'string') text += delta;
}
console.log('[smoke] OK — agent responded:', JSON.stringify(text.trim() || '(no text captured from stream events)'));
