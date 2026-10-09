// messageRenderers.findingText.test.tsx — findings in chat use the shared
// brief and timeline when they have a list or a timeline (spec
// 20260929-230000-finding-text-timeline, FR-016).
import { renderToStaticMarkup } from 'react-dom/server';

import corpus from '../findingText/corpus.fixture.json';
import { renderMessage } from './messageRenderers';
import type { IncidentEvent } from '../api/incidents';

const LONG_NL = (corpus as Array<{ statement: string }>)[2].statement;

function render(e: Partial<IncidentEvent>): string {
  const ev = { seq: 9, occurredAt: '2026-09-29T09:54:00.000Z', actorId: 'a', ...e } as IncidentEvent;
  const el = renderMessage(ev, 0, { onFlashWidget: () => undefined, appliedExternally: new Map() } as never);
  return el ? renderToStaticMarkup(el) : '';
}

describe('findings in chat', () => {
  it('keeps the headline in the row and folds the brief and timeline under "show more"', () => {
    const html = render({ type: 'agent.finding', payload: { text: LONG_NL, resource: 'r' } });
    expect(html).toContain('wr-headline');
    expect(html.replace(/<[^>]+>/g, '')).toContain('eu-west-1 was the first region to fail on E123ABC');
    expect(html).toContain('data-testid="finding-detail"');
    expect(html).toContain('show more');
    expect(html).toContain('6 lines · 09:12 to 09:32 UTC');
    expect(html).toContain('data-testid="finding-timeline"');
  });

  it('leaves a short finding exactly as before', () => {
    const html = render({ type: 'agent.finding', payload: { text: 'edge-3 was drained at 10:01', resource: 'r' } });
    expect(html).not.toContain('finding-detail');
    expect(html).not.toContain('finding-text');
  });

  it('never turns a chat answer into a brief', () => {
    const html = render({ type: 'agent.message', payload: { text: 'Here:\n- a: 1\n- b: 2' } });
    expect(html).not.toContain('finding-text');
  });

  it('reads an edge note as a note, never a brief', () => {
    const html = render({ type: 'edge.finding', payload: { text: LONG_NL, contributionKind: 'note', displayName: 'Dana', humanActorId: 'h' } });
    expect(html).not.toContain('finding-text');
  });
});
