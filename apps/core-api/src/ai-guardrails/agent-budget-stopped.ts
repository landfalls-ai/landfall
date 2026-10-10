// agent-budget-stopped.ts: recognise the error `@landfall/diagnosis-agent` throws when an agent run's budget
// stopped it (libs/diagnosis-agent/src/budget.mjs, finding 10 of the review of PR #2354).
//
// A stopped run is not a result: its final assistant text is the stop message, not the model's output, so
// every agent entry point throws instead of returning it. core-api loads the package with a native dynamic
// import and cannot hold the class for `instanceof`, so the error is recognised by its `name`.

export interface AgentBudgetStopped extends Error {
  stopped: { code: string; message: string };
}

export function isAgentBudgetStopped(error: unknown): error is AgentBudgetStopped {
  if (!(error instanceof Error) || error.name !== 'AgentBudgetStoppedError') return false;
  const stopped = (error as { stopped?: { code?: unknown; message?: unknown } }).stopped;
  return typeof stopped?.code === 'string' && typeof stopped.message === 'string';
}
