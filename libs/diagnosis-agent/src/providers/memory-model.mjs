// memory-model.mjs — the `memory` model provider (pluggable-core T018, R5): a
// scripted Strands Model for tests and offline runs. It never calls a network
// and never asks for a tool; it replays one short, fixed final answer as the
// exact event sequence Model.streamAggregated() reconstructs a text block from
// (messageStart → contentBlockStart → textDelta → contentBlockStop →
// messageStop(endTurn)), so the agentic loop ends after a single turn.
import { Model } from '@strands-agents/sdk';

export const MEMORY_MODEL_ANSWER = 'No further action needed: scripted memory model, nothing was investigated.';

/** @typedef {import('@strands-agents/sdk').BaseModelConfig & { answer?: string }} MemoryModelConfig */

/** @extends {Model<MemoryModelConfig>} */
export class MemoryModel extends Model {
  /** @type {MemoryModelConfig} */
  #config;

  /** @param {MemoryModelConfig} [config] */
  constructor(config = {}) {
    super();
    this.#config = { modelId: 'scripted', maxTokens: 256, ...config };
  }

  /** @param {MemoryModelConfig} modelConfig */
  updateConfig(modelConfig) {
    this.#config = { ...this.#config, ...modelConfig };
  }

  getConfig() {
    return { ...this.#config };
  }

  /** @returns {AsyncGenerator<import('@strands-agents/sdk').ModelStreamEvent>} */
  // eslint-disable-next-line require-await
  async *stream() {
    const text = this.#config.answer ?? MEMORY_MODEL_ANSWER;
    yield { type: 'modelMessageStartEvent', role: 'assistant' };
    yield { type: 'modelContentBlockStartEvent' };
    yield { type: 'modelContentBlockDeltaEvent', delta: { type: 'textDelta', text } };
    yield { type: 'modelContentBlockStopEvent' };
    yield { type: 'modelMessageStopEvent', stopReason: 'endTurn' };
    yield {
      type: 'modelMetadataEvent',
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      metrics: { latencyMs: 0 },
    };
  }
}
