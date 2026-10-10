import { isAgentBudgetStopped } from './agent-budget-stopped';

function stoppedError(): Error {
  const e = new Error('Stopped: this run reached its limit of 40 model calls.');
  e.name = 'AgentBudgetStoppedError';
  (e as unknown as { stopped: unknown }).stopped = { code: 'max_model_calls', message: e.message };
  return e;
}

describe('isAgentBudgetStopped', () => {
  it('recognises the typed error by name, with its stop reason', () => {
    const e = stoppedError();
    expect(isAgentBudgetStopped(e)).toBe(true);
    if (isAgentBudgetStopped(e)) expect(e.stopped.code).toBe('max_model_calls');
  });

  it.each([new Error('boom'), 'Stopped: x', null, undefined, { name: 'AgentBudgetStoppedError' }])('is false for %j', (v) => {
    expect(isAgentBudgetStopped(v)).toBe(false);
  });

  it('is false for an error with the right name but no stop reason, so a lookalike cannot spoof it', () => {
    const e = new Error('x');
    e.name = 'AgentBudgetStoppedError';
    expect(isAgentBudgetStopped(e)).toBe(false);
  });
});
