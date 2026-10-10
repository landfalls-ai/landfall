// budget.mjs: a ceiling on what one agent run may spend, enforced from inside the run.
//
// An agent loop spends money by calling the model, once per cycle, with a context that grows each
// time. The only bound it had was a wall clock (DIAGNOSIS_RUN_TIMEOUT_MS): a fast model inside a
// two minute window can still make dozens of calls. This attaches hooks to a Strands Agent that
// count the run's model calls and tool calls and look at the size of each call's input, and that stop
// the run when a ceiling is crossed.
//
// How a stop works, verified against @strands-agents/sdk 1.10.0 (agent/agent.js):
//   - BeforeModelCallEvent.cancel set to a string ends the turn with that string as the assistant's
//     final message and stopReason 'endTurn'. The loop returns; no further model call is made.
//   - BeforeToolCallEvent.cancel set to a string makes the tool's result that string, and the loop
//     goes on. A model that keeps asking for tools would keep being refused, so once any ceiling has
//     been crossed `stopped` is set and the NEXT model call is cancelled too.
//   - Hook callbacks may be async, which is what lets the fair-share limiter wait for a free slot.
//
// Nothing here knows about organizations, ledgers or HTTP. The host passes numbers and callbacks.
import { BeforeModelCallEvent, BeforeToolCallEvent } from '@strands-agents/sdk';

/** The tool name the Strands SDK uses to carry a structured-output answer (verified in SDK 1.10.0). */
export const STRUCTURED_OUTPUT_TOOL_NAME = 'strands_structured_output';

/**
 * Thrown by every agent entry point (runInvestigation, answerDirectedMessage, synthesizeLearningReview,
 * extractArchitecture) when its budget stopped the run (finding 10). A stopped run's final assistant text
 * is the stop message, which is NOT the model's output: it used to come back as an ordinary result and
 * only a caller that remembered to read `stats().stopped` kept it from being posted, stored or parsed as
 * if the model had said it. Throwing makes that impossible by construction: there is no result to misuse.
 * The ledger has already been settled as `stopped` by the time this is thrown.
 *
 * Callers recognise it by `name`, because core-api loads this package through a dynamic import and cannot
 * hold the class for `instanceof`.
 */
export class AgentBudgetStoppedError extends Error {
  /** @param {{ code: string, message: string }} stopped @param {AgentBudgetStats} stats */
  constructor(stopped, stats) {
    super(stopped.message);
    this.name = 'AgentBudgetStoppedError';
    this.stopped = stopped;
    this.stats = stats;
  }
}

/**
 * @typedef {object} AgentBudget
 * @property {number} [maxModelCalls] Model calls this run may make (retries count). Undefined: no ceiling.
 * @property {number} [maxToolCalls] Tool calls this run may make. Undefined: no ceiling.
 * @property {number} [maxInputTokens] The most input tokens one model call may carry. A call projected
 *   above it is cancelled. Undefined: no ceiling.
 * @property {() => Promise<string | null | undefined>} [beforeModelCall] Awaited before every model call.
 *   Return a string to refuse the call with that text (the fair-share limiter does), or nothing to allow.
 * @property {(stats: AgentBudgetStats) => void | Promise<void>} [onFinish] Called once when the run ends, by
 *   success or failure, with what the run used. The host settles its ledger here.
 */

/**
 * @typedef {object} AgentBudgetStats
 * @property {number} modelCalls
 * @property {number} toolCalls
 * @property {number} inputTokens
 * @property {number} outputTokens
 * @property {number} cycleCount
 * @property {{ code: string, message: string } | null} stopped Why the budget stopped the run, or null.
 */

/**
 * A ceiling is a whole number of at least 0. Anything else (undefined, NaN, negative) is "none".
 * @param {unknown} n
 * @returns {n is number}
 */
function isCeiling(n) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

/**
 * Reads the SDK's accumulated usage, tolerating a build or provider that reports none.
 * @param {import('@strands-agents/sdk').Agent} agent
 */
function readUsage(agent) {
  try {
    const m = agent.metrics;
    const u = m && m.accumulatedUsage;
    return {
      inputTokens: u && Number.isFinite(u.inputTokens) ? u.inputTokens : 0,
      outputTokens: u && Number.isFinite(u.outputTokens) ? u.outputTokens : 0,
      cycleCount: m && Number.isFinite(m.cycleCount) ? m.cycleCount : 0,
    };
  } catch {
    return { inputTokens: 0, outputTokens: 0, cycleCount: 0 };
  }
}

/**
 * Attaches the budget to `agent`. Returns `stats()` for reading what the run has used so far, and
 * `finish()`, which the caller awaits in a `finally` so the host's `onFinish` runs on every exit.
 *
 * @param {import('@strands-agents/sdk').Agent} agent
 * @param {AgentBudget} budget
 */
export function attachAgentBudget(agent, budget) {
  const state = { modelCalls: 0, toolCalls: 0, stopped: /** @type {{ code: string, message: string } | null} */ (null) };

  /** @param {string} code @param {string} message */
  const stop = (code, message) => {
    if (!state.stopped) state.stopped = { code, message };
    return state.stopped.message;
  };

  agent.addHook(BeforeModelCallEvent, async (event) => {
    if (state.stopped) {
      event.cancel = state.stopped.message;
      return;
    }
    // `modelCalls` counts calls that were ALLOWED, so it equals what actually reached the model.
    if (isCeiling(budget.maxModelCalls) && state.modelCalls + 1 > budget.maxModelCalls) {
      event.cancel = stop('max_model_calls', `Stopped: this run reached its limit of ${budget.maxModelCalls} model calls.`);
      return;
    }
    const projected = event.projectedInputTokens;
    if (isCeiling(budget.maxInputTokens) && typeof projected === 'number' && projected > budget.maxInputTokens) {
      event.cancel = stop('max_input_tokens', `Stopped: the conversation grew past ${budget.maxInputTokens} tokens for one model call.`);
      return;
    }
    if (budget.beforeModelCall) {
      const refusal = await budget.beforeModelCall();
      if (refusal) {
        event.cancel = stop('rate_limited', refusal);
        return;
      }
    }
    state.modelCalls += 1;
  });

  agent.addHook(BeforeToolCallEvent, (event) => {
    if (state.stopped) {
      event.cancel = state.stopped.message;
      return;
    }
    // The SDK delivers a structured-output call's ANSWER as a tool call, named `strands_structured_output`
    // (tools/structured-output-tool.js). It is the whole point of a no-tool call such as the learning pass or
    // an architecture read, so counting it against `maxToolCalls` cancelled the only call of every such run
    // (review M1 of PR #2354). It is not one of the agent's own tools and is exempt from the tool ceiling.
    if (event.toolUse && event.toolUse.name === STRUCTURED_OUTPUT_TOOL_NAME) return;
    if (isCeiling(budget.maxToolCalls) && state.toolCalls + 1 > budget.maxToolCalls) {
      event.cancel = stop('max_tool_calls', `Stopped: this run reached its limit of ${budget.maxToolCalls} tool calls.`);
      return;
    }
    state.toolCalls += 1;
  });

  /** @returns {AgentBudgetStats} */
  const stats = () => ({ modelCalls: state.modelCalls, toolCalls: state.toolCalls, ...readUsage(agent), stopped: state.stopped });

  /** Throws AgentBudgetStoppedError if the budget stopped the run. Call after the invoke returned. */
  const assertNotStopped = () => {
    if (state.stopped) throw new AgentBudgetStoppedError(state.stopped, stats());
  };

  let finished = false;
  const finish = async () => {
    if (finished) return;
    finished = true;
    if (!budget.onFinish) return;
    try {
      await budget.onFinish(stats());
    } catch {
      // Settling the ledger must never turn a finished run into a failed one. The host logs its own
      // failures; the reservation row already records that the call happened.
    }
  };

  return { stats, finish, assertNotStopped };
}
