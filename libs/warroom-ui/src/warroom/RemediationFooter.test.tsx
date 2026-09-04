// RemediationFooter.test.tsx — feature 20260903-223324 (US1). String-render.
import { renderToStaticMarkup } from 'react-dom/server';
import { RemediationFooter } from './RemediationFooter';
import type { IncidentEvent } from '../api/incidents';

const ev = (seq: number, type: string, payload: Record<string, unknown>): IncidentEvent => ({ seq, type, payload, occurredAt: '2026-09-03T12:00:00Z' });
const fast = ev(1, 'remediation.proposed', { remediationId: 'rem-fast', version: 'v1', track: 'fast-stabilization', kind: 'action', description: 'Roll the origin back', dryRunPreview: 'origin', blastRadius: 'all origin traffic', undo: 'redeploy', agentInstanceId: 'diagnosis-agent' });
const mit = ev(2, 'remediation.proposed', { remediationId: 'rem-mit', version: 'v2', track: 'production-mitigation', kind: 'action', description: 'Add the missing index', dryRunPreview: 'db', agentInstanceId: 'diagnosis-agent' });

const render = (events: IncidentEvent[], props: Partial<Parameters<typeof RemediationFooter>[0]> = {}) =>
  renderToStaticMarkup(<RemediationFooter events={events} onMarkApplied={() => undefined} {...props} />);

describe('RemediationFooter', () => {
  it('renders nothing when the room holds no suggestion', () => {
    expect(render([ev(0, 'chat.message', { text: 'hi' })])).toBe('');
  });

  it('lists each suggestion with its lane, blast radius and undo, and the one applied-externally control', () => {
    const html = render([fast, mit]);
    expect(html).toContain('fast fix');
    expect(html).toContain('durable fix');
    expect(html).toContain('Roll the origin back');
    expect(html).toContain('Blast radius: all origin traffic');
    expect(html).toContain('Undo: redeploy');
    expect((html.match(/Mark applied externally/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/Approve|Run now|dry-run/);
  });

  it('shows who applied a suggestion and drops its control', () => {
    const html = render([fast, mit, ev(3, 'remediation.applied-externally', { sourceSeq: 1, remediationId: 'rem-fast', displayName: 'Dana Ops', note: 'via the deploy CLI' })]);
    expect(html).toContain('applied externally by <b>Dana Ops</b>: via the deploy CLI');
    expect((html.match(/Mark applied externally/g) ?? []).length).toBe(1);
  });

  it('offers no control on a closed incident or without a handler', () => {
    expect(render([fast], { incidentOpen: false })).not.toContain('Mark applied externally');
    expect(renderToStaticMarkup(<RemediationFooter events={[fast]} />)).not.toContain('Mark applied externally');
  });

  it('a no-action proposal is informational', () => {
    const html = render([ev(1, 'remediation.proposed', { remediationId: 'rem-mit', version: 'v1', track: 'production-mitigation', kind: 'none', insufficientEvidence: true, description: 'Root cause undetermined', dryRunPreview: '(no action)' })]);
    expect(html).toContain('nothing evidence-backed to suggest yet');
    expect(html).not.toContain('Mark applied externally');
  });

  it('lists an edge companion suggestion too', () => {
    const html = render([fast, ev(4, 'edge.action.proposed', { description: 'Drain the connection pool', humanActorId: 'u-2', displayName: 'Ravi IC' })]);
    expect(html).toContain('Drain the connection pool');
    expect(html).toContain("Ravi IC's agent".replace("'", '&#x27;'));
  });
});
