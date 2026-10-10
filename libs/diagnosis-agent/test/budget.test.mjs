// budget.test.mjs: specs/20261010-cost-guardrails. The ceilings are proven against a REAL Strands Agent
// driven by a scripted model that never stops asking for a tool, so what is tested is the SDK's actual
// cancel behaviour (agent/agent.js), not a guess about it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Agent, Model, tool } from '@strands-agents/sdk';
import { z } from 'zod';
import { attachAgentBudget, AgentBudgetStoppedError } from '../src/budget.mjs';
import { answerDirectedMessage } from '../src/answer.mjs';
import { runInvestigation } from '../src/runner.mjs';
import { extractArchitecture } from '../src/extraction.mjs';
import { synthesizeLearningReview } from '../src/learning.mjs';
import { MemoryModel } from '../src/providers/memory-model.mjs';

/** A model that asks for the `ping` tool on every turn, forever, and reports 100 in / 10 out each call. */
class LoopingModel extends Model {
  calls = 0;
  #config = { modelId: 'looping', maxTokens: 64 };
  updateConfig(c) {
    this.#config = { ...this.#config, ...c };
  }
  getConfig() {
    return { ...this.#config };
  }
  async *stream() {
    this.calls += 1;
    yield { type: 'modelMessageStartEvent', role: 'assistant' };
    yield { type: 'modelContentBlockStartEvent', start: { type: 'toolUseStart', name: 'ping', toolUseId: `t${this.calls}` } };
    yield { type: 'modelContentBlockDeltaEvent', delta: { type: 'toolUseInputDelta', input: '{}' } };
    yield { type: 'modelContentBlockStopEvent' };
    yield { type: 'modelMessageStopEvent', stopReason: 'toolUse' };
    yield { type: 'modelMetadataEvent', usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 }, metrics: { latencyMs: 1 } };
  }
}

function makeAgent() {
  const model = new LoopingModel();
  let pings = 0;
  const ping = tool({ name: 'ping', description: 'pings', inputSchema: z.object({}), callback: () => { pings += 1; return 'pong'; } });
  const agent = new Agent({ model, systemPrompt: 'loop', tools: [ping], printer: false });
  return { agent, model, pings: () => pings };
}

test('without a budget the scripted model really would loop (the control: the ceiling is what stops it)', async () => {
  const { agent, model } = makeAgent();
  const ctl = new AbortController();
  // Stop the control run ourselves after a handful of calls.
  agent.addHook((await import('@strands-agents/sdk')).BeforeModelCallEvent, () => {
    if (model.calls >= 6) ctl.abort();
  });
  await agent.invoke('go', { cancelSignal: ctl.signal }).catch(() => undefined);
  assert.ok(model.calls >= 6, `expected the unbudgeted loop to reach 6 calls, got ${model.calls}`);
});

test('maxModelCalls stops a looping agent after exactly that many calls, and says why', async () => {
  const { agent, model } = makeAgent();
  const guard = attachAgentBudget(agent, { maxModelCalls: 3 });
  const result = await agent.invoke('go');
  const stats = guard.stats();
  assert.equal(model.calls, 3, 'the model is never called a fourth time');
  assert.equal(stats.stopped?.code, 'max_model_calls');
  assert.match(stats.stopped?.message ?? '', /limit of 3 model calls/);
  assert.equal(result.stopReason, 'endTurn');
});

test('maxToolCalls refuses the tool past the limit and then stops the run', async () => {
  const { agent, model, pings } = makeAgent();
  const guard = attachAgentBudget(agent, { maxToolCalls: 2, maxModelCalls: 50 });
  await agent.invoke('go');
  const stats = guard.stats();
  assert.equal(pings(), 2, 'the tool body runs at most twice');
  assert.equal(stats.stopped?.code, 'max_tool_calls');
  assert.ok(model.calls <= 4, `the run ends soon after the tool ceiling, not at the model ceiling (calls ${model.calls})`);
});

test('maxInputTokens cancels a call whose projected input is too large', async () => {
  const { agent, model } = makeAgent();
  // Every turn adds messages, so a tiny ceiling is crossed as soon as the SDK projects the input.
  const guard = attachAgentBudget(agent, { maxInputTokens: 1, maxModelCalls: 50 });
  await agent.invoke('go this is a long enough prompt to project more than one token');
  const stats = guard.stats();
  assert.equal(stats.stopped?.code, 'max_input_tokens');
  assert.ok(model.calls <= 1);
});

test('the fair-share callback can refuse a call, and the refusal text becomes the stop message', async () => {
  const { agent, model } = makeAgent();
  let asked = 0;
  const guard = attachAgentBudget(agent, {
    beforeModelCall: async () => {
      asked += 1;
      return asked >= 2 ? 'This organization is sending too many requests to the model. Try again in a minute.' : null;
    },
  });
  await agent.invoke('go');
  const stats = guard.stats();
  assert.equal(stats.stopped?.code, 'rate_limited');
  assert.match(stats.stopped?.message ?? '', /too many requests/);
  assert.equal(model.calls, 1, 'the second call was refused before it reached the model');
});

test('usage is read from the SDK, and onFinish runs once with it even though the run was stopped', async () => {
  const { agent } = makeAgent();
  const seen = [];
  const guard = attachAgentBudget(agent, { maxModelCalls: 3, onFinish: (s) => seen.push(s) });
  await agent.invoke('go');
  await guard.finish();
  await guard.finish();
  assert.equal(seen.length, 1, 'onFinish is called exactly once');
  assert.equal(seen[0].inputTokens, 300);
  assert.equal(seen[0].outputTokens, 30);
  assert.equal(seen[0].modelCalls, 3);
  assert.equal(seen[0].stopped?.code, 'max_model_calls');
});

test('a throwing onFinish never fails the run', async () => {
  const { agent } = makeAgent();
  const guard = attachAgentBudget(agent, {
    maxModelCalls: 1,
    onFinish: () => {
      throw new Error('ledger down');
    },
  });
  await agent.invoke('go');
  await assert.doesNotReject(guard.finish());
});

test('a budget with no ceilings changes nothing', async () => {
  const { agent, model } = makeAgent();
  const guard = attachAgentBudget(agent, {});
  const ctl = new AbortController();
  agent.addHook((await import('@strands-agents/sdk')).BeforeModelCallEvent, () => {
    if (model.calls >= 5) ctl.abort();
  });
  await agent.invoke('go', { cancelSignal: ctl.signal }).catch(() => undefined);
  assert.equal(guard.stats().stopped, null);
});

test('ceilings that are not whole numbers are ignored, never treated as 0', async () => {
  const { agent, model } = makeAgent();
  const guard = attachAgentBudget(agent, { maxModelCalls: Number.NaN, maxToolCalls: -1, maxInputTokens: undefined });
  const ctl = new AbortController();
  agent.addHook((await import('@strands-agents/sdk')).BeforeModelCallEvent, () => {
    if (model.calls >= 4) ctl.abort();
  });
  await agent.invoke('go', { cancelSignal: ctl.signal }).catch(() => undefined);
  assert.equal(guard.stats().stopped, null);
});

const CTX = { incidentId: 'inc-1', entityHint: 'svc', scope: { capabilities: [], resources: [] } };
// A stand-in ports object is enough: the budget stops the run before any real tool is asked for.
const PORTS = new Proxy({}, { get: () => () => undefined });
const isStopped = (code) => (e) =>
  e instanceof AgentBudgetStoppedError && e.name === 'AgentBudgetStoppedError' && e.stopped.code === code && e.message === e.stopped.message;

// Finding 10: a stopped run is NOT a result. Every entry point throws, so the stop message (which is the
// agent's final assistant text) can never be posted, stored or parsed as if the model had said it.

test('runInvestigation throws a typed error when the budget stops it, and the ledger hook still ran once', async () => {
  const seen = [];
  await assert.rejects(
    runInvestigation(CTX, PORTS, { model: new LoopingModel(), budget: { maxModelCalls: 1, onFinish: (s) => seen.push(s) } }),
    isStopped('max_model_calls'),
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0].stopped?.code, 'max_model_calls');
  assert.equal(seen[0].modelCalls, 1);
});

test('runInvestigation without a budget is untouched: it still returns a result', async () => {
  const out = await runInvestigation(CTX, PORTS, { model: new MemoryModel() });
  assert.ok(out.result && typeof out.wallMs === 'number');
  assert.equal(out.budget, undefined);
});

test('answerDirectedMessage throws a typed error instead of returning the stop message as text', async () => {
  await assert.rejects(
    answerDirectedMessage(CTX, PORTS, { model: new LoopingModel(), question: 'what is wrong?', budget: { maxModelCalls: 1 } }),
    isStopped('max_model_calls'),
  );
});

test('extractArchitecture and synthesizeLearningReview throw the typed error, never an empty result that reads as "nothing found"', async () => {
  await assert.rejects(extractArchitecture(new LoopingModel(), { text: 'x', budget: { maxModelCalls: 1 } }), isStopped('max_model_calls'));
  await assert.rejects(synthesizeLearningReview(new LoopingModel(), {}, { budget: { maxModelCalls: 1 } }), isStopped('max_model_calls'));
});

/** A model that answers a structured-output request the way a real one does: by calling the SDK's
 * `strands_structured_output` tool once with a valid object (review M1 of PR #2354). */
class StructuredAnswerModel extends Model {
  calls = 0;
  #config = { modelId: 'structured', maxTokens: 64 };
  constructor(answer) {
    super();
    this.answer = answer;
  }
  updateConfig(c) {
    this.#config = { ...this.#config, ...c };
  }
  getConfig() {
    return { ...this.#config };
  }
  async *stream() {
    this.calls += 1;
    yield { type: 'modelMessageStartEvent', role: 'assistant' };
    yield { type: 'modelContentBlockStartEvent', start: { type: 'toolUseStart', name: 'strands_structured_output', toolUseId: `s${this.calls}` } };
    yield { type: 'modelContentBlockDeltaEvent', delta: { type: 'toolUseInputDelta', input: JSON.stringify(this.answer) } };
    yield { type: 'modelContentBlockStopEvent' };
    yield { type: 'modelMessageStopEvent', stopReason: 'toolUse' };
    yield { type: 'modelMetadataEvent', usage: { inputTokens: 40, outputTokens: 8, totalTokens: 48 }, metrics: { latencyMs: 1 } };
  }
}

// The budget the host really builds for a no-tool, structured call: a small model-call ceiling and NO tool
// ceiling (AiGuardrailsService.buildBudget). `maxToolCalls: 0` is also passed in one case below, because the
// old code set exactly that and it cancelled the only call of every learning pass and architecture read.
const STRUCTURED_BUDGET = { maxModelCalls: 6, maxInputTokens: 60_000 };

test('M1: an architecture read that answers through the structured-output tool completes under the real budget', async () => {
  const answer = { elements: [{ elementType: 'service', elementKey: 'checkout', title: 'checkout', summary: 'takes orders' }], relationships: [] };
  const seen = [];
  const out = await extractArchitecture(new StructuredAnswerModel(answer), { text: 'checkout service', budget: { ...STRUCTURED_BUDGET, onFinish: (s) => seen.push(s) } });
  assert.equal(out.elements.length, 1);
  assert.equal(out.elements[0].elementKey, 'checkout');
  assert.equal(seen[0].stopped, null);
  assert.equal(seen[0].toolCalls, 0, 'the structured-output call is not counted as one of the agent\'s tool calls');
});

test('M1: a learning pass that answers through the structured-output tool completes under the real budget', async () => {
  const answer = { narrative: [], contributingFactors: [], wentWell: [], lessons: [], architecture: { elements: [], relationships: [] }, recommendations: [] };
  const seen = [];
  const out = await synthesizeLearningReview(new StructuredAnswerModel(answer), { incident: { title: 'x' } }, { budget: { ...STRUCTURED_BUDGET, onFinish: (s) => seen.push(s) } });
  assert.deepEqual(out.lessons, []);
  assert.equal(seen[0].stopped, null);
  assert.equal(seen[0].modelCalls, 1);
});

test('M1: the structured-output tool is exempt from the tool ceiling even when the ceiling is 0 (the pre-fix value)', async () => {
  const answer = { elements: [], relationships: [] };
  const out = await extractArchitecture(new StructuredAnswerModel(answer), { text: 'x', budget: { ...STRUCTURED_BUDGET, maxToolCalls: 0 } });
  assert.deepEqual(out, { elements: [], relationships: [] });
});

test('M1: the exemption is only for that one tool: an agent\'s own tool still counts and still stops at the ceiling', async () => {
  const { agent, pings } = makeAgent();
  const guard = attachAgentBudget(agent, { maxToolCalls: 1, maxModelCalls: 50 });
  await agent.invoke('go');
  assert.equal(pings(), 1);
  assert.equal(guard.stats().stopped?.code, 'max_tool_calls');
});

test('an answer that was NOT stopped is unchanged: its text comes back', async () => {
  const out = await answerDirectedMessage(CTX, PORTS, { model: new MemoryModel({ answer: 'all good' }), question: 'q', budget: { maxModelCalls: 5 } });
  assert.equal(out.text, 'all good');
  assert.equal(out.budget.stopped, null);
});
