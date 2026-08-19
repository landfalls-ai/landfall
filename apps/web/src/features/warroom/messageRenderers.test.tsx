// messageRenderers.test.tsx — feature 20260818 (incident-lifecycle-workflows,
// senior review M4/T024): the two new render cases (stage.changed,
// workflow.finding). No prior direct unit test existed for this file
// (exercised indirectly via ChatStream) — these are narrowly scoped to the
// two new cases this feature adds, not a full-file test pass.
import { renderToStaticMarkup } from 'react-dom/server';
import { renderMessage } from './messageRenderers';
import type { IncidentEvent } from '../../api';

const CTX = {
  onApprove: () => undefined,
  onExecute: () => undefined,
  approvePendingId: null,
  remediationStatus: new Map(),
  onFlashWidget: () => undefined,
};

function render(e: IncidentEvent): string {
  const el = renderMessage(e, 0, CTX);
  return el ? renderToStaticMarkup(el) : '';
}

describe('renderMessage — stage.changed / workflow.finding (feature 20260818)', () => {
  it('renders a stage advance as a system line', () => {
    const html = render({ type: 'stage.changed', payload: { stage: 'converging' } });
    expect(html).toContain('Advanced to');
    expect(html).toContain('Converging');
  });

  it('reaching landfall points at the Postmortem tab', () => {
    const html = render({ type: 'stage.changed', payload: { stage: 'landfall' } });
    expect(html).toContain('Landfall');
    expect(html).toContain('Postmortem tab');
  });

  it('a missing stage payload renders nothing', () => {
    expect(render({ type: 'stage.changed', payload: {} })).toBe('');
  });

  it('renders a successful workflow.finding', () => {
    const html = render({ type: 'workflow.finding', payload: { stage: 'converging', integrationId: 'datadog', operation: 'query_metrics' } });
    expect(html).toContain('Workflow step');
    expect(html).toContain('datadog');
  });

  it('renders an unavailable workflow.finding distinctly', () => {
    const html = render({ type: 'workflow.finding', payload: { stage: 'converging', integrationId: 'pagerduty', operation: 'x', unavailable: true } });
    expect(html).toContain('skipped — not connected');
  });

  it('renders a failed workflow.finding distinctly', () => {
    const html = render({ type: 'workflow.finding', payload: { stage: 'converging', integrationId: 'datadog', operation: 'x', error: 'timeout' } });
    expect(html).toContain('failed');
    expect(html).toContain('timeout');
  });
});
