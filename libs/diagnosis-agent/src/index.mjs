// ESM entry for @landfall/diagnosis-agent. core-api (CommonJS) loads this via a
// runtime dynamic import (Strands is ESM-only).
export { buildModel, MODEL_PROVIDER_NAMES } from './model.mjs';
export { runInvestigation } from './runner.mjs';
export { buildTools } from './tools.mjs';
export { buildWidgetSpec } from './codegen.mjs';
export { SCENARIO, runScenario } from './scenario.mjs';
export { SYSTEM_PROMPT, BASE_INSTRUCTIONS, HARD_RULES, composeSystemPrompt } from './system-prompt.mjs';
// Feature 20260818-202035 (T004): a bounded, single-turn Q&A entry point,
// distinct from runInvestigation's full multi-phase run — see answer.mjs.
export { answerDirectedMessage, DIRECTED_ANSWER_SYSTEM_PROMPT } from './answer.mjs';
