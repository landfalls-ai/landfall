// ContextTimeline.test.tsx — the Context tab's vertical timeline (operator
// direction 2026-09-03): newest first, a bubble per point, cards alternating
// sides, waiting items on the timeline with a pulsing bubble.
import { renderToStaticMarkup } from 'react-dom/server';

import { ContextTimeline, applyFilter, buildTimelineEntries } from './ContextTimeline';
import type { ItemActions } from './ItemList';
import { NOW, view } from './fixtures';

const actions: ItemActions = {
  supportFinding: jest.fn(),
  contestFinding: jest.fn(),
  voteProposal: jest.fn(),
  flagItem: jest.fn(),
  voteOut: jest.fn(),
  keepItem: jest.fn(),
  restoreItem: jest.fn(),
  withdrawFinding: jest.fn(),
};

describe('buildTimelineEntries', () => {
  it('folds transitions and waiting items into one newest-first list', () => {
    const entries = buildTimelineEntries(view);
    const waiting = view.items.filter((i) => i.state === 'waiting').length;
    expect(entries).toHaveLength(view.transitions.length + waiting);
    expect(entries.map((e) => e.seq)).toEqual([...entries.map((e) => e.seq)].sort((a, b) => b - a));
    expect(entries.filter((e) => e.kind === 'waiting')).toHaveLength(waiting);
    for (const e of entries.filter((e) => e.kind === 'waiting')) expect(e.item?.state).toBe('waiting');
  });

  it('filters by section and keeps declaration/stage points only under All', () => {
    const entries = buildTimelineEntries(view);
    expect(applyFilter(entries, 'all')).toBe(entries);
    expect(applyFilter(entries, 'waiting').every((e) => e.item?.state === 'waiting')).toBe(true);
    expect(applyFilter(entries, 'removed').every((e) => e.item?.state === 'removed')).toBe(true);
    expect(applyFilter(entries, 'in-context').some((e) => !e.item)).toBe(false);
  });
});

describe('<ContextTimeline>', () => {
  const render = (over: Partial<React.ComponentProps<typeof ContextTimeline>> = {}) =>
    renderToStaticMarkup(
      <ContextTimeline entries={buildTimelineEntries(view)} actions={actions} now={NOW} expanded={new Set()} onToggleExpanded={() => undefined} {...over} />,
    );

  it('renders a bubble per entry, cards alternating left and right, and a pulsing bubble for waiting items', () => {
    const html = render();
    const entries = buildTimelineEntries(view);
    expect((html.match(/class="gov-tl-bubble/g) ?? []).length).toBe(entries.length);
    const sides = [...html.matchAll(/data-side="(left|right)"/g)].map((m) => m[1]);
    expect(sides.slice(0, 4)).toEqual(['left', 'right', 'left', 'right']);
    expect(html).toContain('gov-tl-bubble--waiting');
    expect(html).toContain('Waiting for a vote');
    expect(html).toContain('Entered the main context');
  });

  it('a card is the item’s compact row: statement, tally, inline vote buttons for waiting items, no detail until expanded', () => {
    const html = render();
    expect(html).toContain('origin latency rose');
    expect(html).toContain('data-testid="tally"');
    expect(html).toContain('✓ Relevant');
    expect(html).not.toContain('data-testid="row-detail"');
    const expanded = render({ expanded: new Set(['finding:7']) });
    expect((expanded.match(/data-testid="row-detail"/g) ?? []).length).toBe(1);
  });

  it('points without an item (declaration, stage) render as plain captions', () => {
    const html = render();
    expect(html).toContain('gov-tl-card--point');
    expect(html).toContain('Incident declared');
  });

  it('marks the selected item’s bubble', () => {
    const html = render({ selected: { kind: 'finding', seq: 7 } });
    expect(html).toContain('gov-tl-bubble--selected');
  });

  it('says so when there is nothing yet', () => {
    expect(render({ entries: [] })).toContain('data-testid="context-timeline-empty"');
  });
});
