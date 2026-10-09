// RunProgressRow.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-009, T019). String-render (react-dom/server), this lib's convention.
import { renderToStaticMarkup } from 'react-dom/server';
import { RunProgressRow, runHeadline, runSummary } from './RunProgressRow';
import { projectRuns } from '../lib/projections/runs';
import type { IncidentEvent } from '../api/incidents';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}): IncidentEvent => ({
  seq,
  type,
  payload,
});

const started = (seq: number, extra: Record<string, unknown> = {}) =>
  ev(seq, 'agent.run.started', { entity: 'core-api', ...extra });
const step = (seq: number, runSeq: number, text: string) => ev(seq, 'agent.step', { text, runSeq });
const query = (seq: number) => ev(seq, 'agent.query', { source: 'datadog', operation: 'q', resource: 'r' });

function render(events: IncidentEvent[]): string {
  const [run] = projectRuns(events);
  return renderToStaticMarkup(<RunProgressRow run={run} events={events} />);
}

describe('RunProgressRow', () => {
  it('says Beacon is investigating, lists done steps with a check and the last as live', () => {
    const html = render([started(1), step(2, 1, 'Reading the runbook'), step(3, 1, 'Querying error rate')]);
    expect(html).toContain('Beacon is investigating');
    expect(html).toContain('Reading the runbook');
    expect(html).toContain('Querying error rate');
    expect((html.match(/wr-run-step--done/g) ?? []).length).toBe(1);
    expect((html.match(/wr-run-step--live/g) ?? []).length).toBe(1);
    // the live one is the LAST step
    expect(html.indexOf('wr-run-step--done')).toBeLessThan(html.indexOf('wr-run-step--live'));
    expect(html).not.toContain('<details');
  });

  it('shows a live "Starting…" line while a run has no steps yet', () => {
    const html = render([started(1)]);
    expect(html).toContain('Starting…');
    expect(html).toContain('wr-run-step--live');
  });

  it('names who focused the run and on what', () => {
    const html = render([
      started(1, { focus: 'the CDN layer', focusedBy: { humanActorId: 'u-1', displayName: 'Dana' } }),
    ]);
    expect(html).toContain('focused by Dana on the CDN layer');
  });

  it('collapses a concluded run to a details summary "N steps · M queries"', () => {
    const html = render([
      started(1),
      step(2, 1, 'one'),
      query(3),
      step(4, 1, 'two'),
      query(5),
      query(6),
      ev(7, 'agent.run.concluded', {}),
    ]);
    expect(html).toContain('<details');
    expect(html).toContain('Investigation concluded');
    expect(html).toContain('2 steps · 3 queries');
    expect(html).not.toContain('wr-run-step--live');
    expect((html.match(/wr-run-step--done/g) ?? []).length).toBe(2);
    expect(html).toContain('wr-run--concluded');
  });

  it('singular forms and the gave-up headline with the terminal error', () => {
    const html = render([started(1), step(2, 1, 'one'), query(3), ev(4, 'agent.run.gaveup', { error: 'budget' })]);
    expect(html).toContain('Beacon gave up');
    expect(html).toContain('1 step · 1 query');
    expect(html).toContain('budget');
    expect(html).toContain('wr-run--gaveup');
  });

  it('exposes the pure headline and summary helpers', () => {
    const [run] = projectRuns([started(1), ev(2, 'agent.run.concluded', {})]);
    expect(runHeadline(run)).toBe('Investigation concluded');
    expect(runSummary(run)).toBe('0 steps · 0 queries');
  });
});
