// reaction-events.spec.ts — feature 026 US2 gate: the question→resource map is
// deterministic and fixed (the model can never steer to an arbitrary query), and
// the shared status-widget lines reflect state (T016).
import { resourceForQuestion } from './reaction-events';
import { statusWidgetLines, STATUS_WIDGET_ID } from './status-widget';

describe('resourceForQuestion — fixed, check-only read routing (US2)', () => {
  it('routes a "check X now" question to the ONE matching read-only resource', () => {
    expect(resourceForQuestion('@agent check the ALB now')).toBe('alb/HealthyHostCount');
    expect(resourceForQuestion('is the 5xx error rate recovered?')).toBe('cloudfront/5xxErrorRate');
    expect(resourceForQuestion('what is origin p99 latency right now?')).toBe('origin/p99');
    expect(resourceForQuestion('check the deploy log status')).toBe('deploy/changes');
  });

  it('returns null when the message does not ask to check current state', () => {
    expect(resourceForQuestion('what happened here')).toBeNull(); // no check/now/current verb
    expect(resourceForQuestion('this looks bad')).toBeNull();
    expect(resourceForQuestion('')).toBeNull();
  });
});

describe('statusWidgetLines (T016)', () => {
  it('is a stable single-widget summary reflecting state', () => {
    const lines = statusWidgetLines({ phase: 'awaiting approval', findings: 4, hypothesis: 'web-edge regression', proposal: 'rollback v2.3.1' }).map((l) => l.message);
    expect(STATUS_WIDGET_ID).toBe('w-status');
    expect(lines[0]).toBe('Phase: awaiting approval');
    expect(lines).toContain('Findings so far: 4');
    expect(lines.some((m) => m.includes('web-edge regression'))).toBe(true);
    expect(lines.some((m) => m.startsWith('Suggested fix'))).toBe(true);
  });
  it('omits hypothesis/proposal lines when empty (no churn noise)', () => {
    const lines = statusWidgetLines({ phase: 'investigating', findings: 0, hypothesis: '', proposal: '' }).map((l) => l.message);
    expect(lines.some((m) => m.startsWith('Current hypothesis'))).toBe(false);
    expect(lines.some((m) => m.startsWith('Suggested fix'))).toBe(false);
  });
});
