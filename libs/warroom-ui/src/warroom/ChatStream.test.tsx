// ChatStream.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-009, FR-010, FR-034; T019/T020). String-render (react-dom/server), no
// jsdom. The zustand store renders with its defaults (subTab 'all').
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatStream } from './ChatStream';
import type { IncidentEvent } from '../api/incidents';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}): IncidentEvent => ({
  seq,
  type,
  payload,
});
const chat = (seq: number, text: string): IncidentEvent => ({
  seq,
  type: 'chat.message',
  actorId: 'user-1',
  payload: { text, displayName: 'Dana' },
});
const failure = (seq: number, inReplyToSeq: number, text = 'I could not reach the model.') =>
  ev(seq, 'agent.message', { text, inReplyToSeq, disclosedAsTemplated: true, provenance: [] });

function render(events: IncidentEvent[], props: Partial<Parameters<typeof ChatStream>[0]> = {}): string {
  return renderToStaticMarkup(<ChatStream events={events} investigation="running" {...props} />);
}

describe('ChatStream — run progress (FR-009)', () => {
  const runEvents = [
    chat(0, 'hello'),
    ev(1, 'agent.run.started', { entity: 'core-api' }),
    ev(2, 'agent.step', { text: 'Reading the runbook', runSeq: 1 }),
    ev(3, 'agent.query', { source: 'datadog', operation: 'q', resource: 'r' }),
    ev(4, 'agent.step', { text: 'Querying error rate', runSeq: 1 }),
  ];

  it('folds start + steps into one RunProgressRow at the start position and drops the typing pulse', () => {
    const html = render(runEvents);
    expect((html.match(/data-testid="run-progress-row"/g) ?? []).length).toBe(1);
    expect(html).toContain('Beacon is investigating');
    expect(html).toContain('Reading the runbook');
    expect(html).toContain('Querying error rate');
    expect(html).not.toContain('wr-typing');
    expect(html).not.toContain('Agent started');
    // the row sits after the human message, where agent.run.started was
    expect(html.indexOf('hello')).toBeLessThan(html.indexOf('run-progress-row'));
    // steps are not rendered as rows of their own
    expect((html.match(/Reading the runbook/g) ?? []).length).toBe(1);
  });

  it('keeps agent.query rows on the existing coalesced path, outside the run row', () => {
    const html = render(runEvents);
    expect(html).toContain('wr-queryline');
  });

  it('folds the terminal row into the run row once the run ends', () => {
    const html = render([...runEvents, ev(5, 'agent.run.concluded', {})], { investigation: 'concluded' });
    expect(html).toContain('<details');
    expect(html).toContain('2 steps · 1 query');
    expect(html).not.toContain('✓ Investigation complete');
  });

  it('a terminal row with no visible start keeps its system-line rendering', () => {
    const html = render([chat(0, 'hi'), ev(1, 'agent.run.concluded', {})], { investigation: 'concluded' });
    expect(html).toContain('Investigation complete');
    expect(html).not.toContain('run-progress-row');
  });
});

describe('ChatStream — collapsed auto-reply failures (FR-010) and read-only (FR-034)', () => {
  const events = [chat(0, 'why is it slow?'), failure(1, 0), failure(2, 0), failure(3, 0)];

  it('collapses three identical failures into one row with a count and a retry control', () => {
    const html = render(events, { onRetry: () => undefined });
    expect((html.match(/data-testid="autoreply-run"/g) ?? []).length).toBe(1);
    expect((html.match(/wr-autoreply"/g) ?? []).length).toBe(1);
    expect(html).toContain('×3');
    expect(html).toContain('wr-retry-btn');
    expect(html).toContain('data-seq="3"');
  });

  it('does not collapse failures whose text differs, and a lone failure has no count', () => {
    const html = render([chat(0, 'q'), failure(1, 0, 'a'), failure(2, 0, 'b')], { onRetry: () => undefined });
    expect(html).not.toContain('autoreply-run');
    expect((html.match(/wr-autoreply"/g) ?? []).length).toBe(2);
  });

  it('renders no retry without an onRetry handler', () => {
    expect(render(events)).not.toContain('wr-retry-btn');
  });

  it('readOnly hides retry and the flag affordance but keeps every row', () => {
    const html = render(events, { onRetry: () => undefined, onFlag: () => undefined, readOnly: true });
    expect(html).toContain('×3');
    expect(html).toContain('why is it slow?');
    expect(html).not.toContain('wr-retry-btn');
    expect(html).not.toContain('wr-flag-btn');
    const editable = render(events, { onRetry: () => undefined, onFlag: () => undefined });
    expect(editable).toContain('wr-flag-btn');
    expect(editable).toContain('wr-retry-btn');
  });
});

describe('ChatStream — beacon.listening.changed (T020)', () => {
  it('renders the toggle as a system line', () => {
    const html = render([
      ev(0, 'beacon.listening.changed', { listening: false, displayName: 'Dana' }),
      ev(1, 'beacon.listening.changed', { listening: true, displayName: 'Dana' }),
    ]);
    expect(html).toContain('Dana turned Beacon listening off');
    expect(html).toContain('Dana turned Beacon listening on');
    expect((html.match(/wr-sysline/g) ?? []).length).toBe(2);
  });
});
