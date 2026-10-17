// ESM entry for @landfall/diagnosis-agent. core-api (CommonJS) loads this via a
// runtime dynamic import (Strands is ESM-only).
export { buildModel, MODEL_PROVIDER_NAMES } from './model.mjs';
export { runInvestigation } from './runner.mjs';
// specs/20261010-cost-guardrails: the ceiling on one run's model calls, tool calls and input size.
export { attachAgentBudget, AgentBudgetStoppedError } from './budget.mjs';
export { buildTools } from './tools.mjs';
export { buildWidgetSpec } from './codegen.mjs';
export { SCENARIO, runScenario } from './scenario.mjs';
export { SYSTEM_PROMPT, BASE_INSTRUCTIONS, HARD_RULES, composeSystemPrompt } from './system-prompt.mjs';
// Feature 20260818-202035 (T004): a bounded, single-turn Q&A entry point,
// distinct from runInvestigation's full multi-phase run — see answer.mjs.
export { answerDirectedMessage, DIRECTED_ANSWER_SYSTEM_PROMPT } from './answer.mjs';
// specs/20260825-architecture-map (senior design review M7): a bounded,
// single-turn, NO-TOOLS, structured-output document-understanding call —
// distinct from both runInvestigation and answerDirectedMessage. See
// extraction.mjs.
export { extractArchitecture, ArchitectureExtractionSchema } from './extraction.mjs';
export { extractBusinessProcesses, BusinessProcessExtractionSchema } from './extraction-business.mjs';
// specs/20261002-second-brain-learning-cycle: the learning pass's one model
// call. Single turn, no tools, structured output; the host validates the
// draft afterwards. See learning.mjs.
export { synthesizeLearningReview, LearningDraftSchema, LEARNING_SYSTEM_PROMPT } from './learning.mjs';
