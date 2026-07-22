// ESM entry for @landfall/diagnosis-agent. core-api (CommonJS) loads this via a
// runtime dynamic import (Strands is ESM-only).
export { buildModel } from './model.mjs';
export { runInvestigation } from './runner.mjs';
export { buildTools } from './tools.mjs';
export { buildWidgetSpec } from './codegen.mjs';
export { SCENARIO, runScenario } from './scenario.mjs';
export { SYSTEM_PROMPT } from './system-prompt.mjs';
