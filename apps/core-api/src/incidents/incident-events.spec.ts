// incident-events.spec.ts — offline unit coverage of SC-003 ("the demo incident
// is distinguishable from a real one by an automated check over the event
// stream alone") and the synthetic tag's projection (FR-002, feature 036
// data-model.md Decision 6). Pure — no Nest, no DB.
import { applyEvent, emptyState, projectState } from './incident-events';

describe('incident projection — synthetic tag (SC-003 / FR-002)', () => {
  it('a real incident (no demo.marked event) projects synthetic=false', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'Real outage', severity: 'sev1', number: 1 } },
      { type: 'status.changed', payload: { status: 'investigating' } },
    ]);
    expect(state.synthetic).toBe(false);
  });

  it('the guided demo incident (demo.marked{synthetic:true}) projects synthetic=true', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'CloudFront 5xx spike', severity: 'sev2', number: 2 } },
      { type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } },
    ]);
    expect(state.synthetic).toBe(true);
  });

  it('synthetic survives subsequent events (e.g. archiving) without needing to be re-asserted', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'Demo', severity: 'sev3', number: 3 } },
      { type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } },
      { type: 'status.changed', payload: { status: 'archived' } },
    ]);
    expect(state.synthetic).toBe(true);
    expect(state.status).toBe('archived');
  });

  it('a malformed demo.marked payload (non-boolean synthetic) is ignored, not coerced', () => {
    const state = applyEvent(emptyState(), { type: 'demo.marked', payload: { synthetic: 'yes' } });
    expect(state.synthetic).toBe(false);
  });
});
