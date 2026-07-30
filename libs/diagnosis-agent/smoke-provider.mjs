// Live smoke test for buildModel() itself — exercises both providers via the
// exact function the real diagnosis agent calls (unlike smoke.mjs, which
// hand-rolls its own OpenAIModel instance).
// Run:
//   LANDFALL_AGENT_PROVIDER=ollama  node libs/diagnosis-agent/smoke-provider.mjs
//   LANDFALL_AGENT_PROVIDER=bedrock AWS_REGION=us-east-1 node libs/diagnosis-agent/smoke-provider.mjs
import { Agent } from '@strands-agents/sdk';
import { buildModel } from './src/model.mjs';

const provider = process.env.LANDFALL_AGENT_PROVIDER ?? 'ollama';
console.log(`[smoke] provider=${provider}`);
const model = buildModel();
const agent = new Agent({ model, systemPrompt: 'You are terse. Reply with exactly one short sentence.' });
let text = '';
for await (const ev of agent.stream('Say hello and confirm you are working.')) {
  const delta = ev?.delta?.text ?? ev?.text ?? ev?.content;
  if (typeof delta === 'string') text += delta;
}
console.log('[smoke] OK — agent responded:', JSON.stringify(text.trim() || '(no text captured from stream events)'));
