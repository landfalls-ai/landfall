// ContextTimeline.test.tsx — the Context tab's single-rail feed (design
// revision 2026-09-03): newest first, a coloured marker per point, item cards
// that expand on click, lifecycle points as one plain line, a spotlight that
// dims rather than removes.
import { renderToStaticMarkup } from 'react-dom/server';

import { ContextTimeline, buildTimelineEntries, countByTone, toneOf } from './ContextTimeline';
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

  it('colours every kind and counts each colour for the legend', () => {
    expect(toneOf('entered')).toBe('entered');
    expect(toneOf('restored')).toBe('entered');
    expect(toneOf('removed')).toBe('removed');
    expect(toneOf('rejected')).toBe('removed');
    expect(toneOf('waiting')).toBe('waiting');
    for (const k of ['declared', 'stage', 'withdrawn'] as const) expect(toneOf(k)).toBe('lifecycle');
    const entries = buildTimelineEntries(view);
    const counts = countByTone(entries);
    expect(counts.entered + counts.removed + counts.waiting + counts.lifecycle).toBe(entries.length);
    expect(counts.waiting).toBe(view.items.filter((i) => i.state === 'waiting').length);
  });
});

describe('<ContextTimeline>', () => {
  const render = (over: Partial<React.ComponentProps<typeof ContextTimeline>> = {}) =>
    renderToStaticMarkup(
      <ContextTimeline entries={buildTimelineEntries(view)} actions={actions} now={NOW} open={new Set()} onToggle={() => undefined} {...over} />,
    );

  it('renders one rail row per entry with a coloured marker, and a card for every item point', () => {
    const html = render();
    const entries = buildTimelineEntries(view);
    expect((html.match(/class="gov-tl-row"/g) ?? []).length).toBe(entries.length);
    expect(html).toContain('gov-tl-marker--entered');
    expect(html).toContain('gov-tl-marker--removed');
    expect(html).toContain('gov-tl-marker--waiting');
    expect(html).toContain('gov-tl-marker--lifecycle');
    expect(html).toContain('Waiting for a vote');
    expect(html).toContain('Entered the main context');
    expect((html.match(/class="gov-tl-card"/g) ?? []).length).toBe(entries.filter((e) => e.item && toneOf(e.kind) !== 'lifecycle').length);
  });

  it('a closed card is its head only (caption, state, a one-line preview, when); opening it reveals the statement, the vote and the controls', () => {
    const html = render();
    expect(html).toContain('gov-tl-preview');
    expect(html).not.toContain('data-testid="row-detail"');
    expect(html).not.toContain('✓ Relevant');
    const opened = render({ open: new Set(['waiting:finding:7']) });
    expect((opened.match(/data-testid="row-detail"/g) ?? []).length).toBe(1);
    expect(opened).toContain('origin latency rose');
    expect(opened).toContain('data-testid="tally"');
    expect(opened).toContain('✓ Relevant');
    expect(opened).toContain('raised by');
    // the record (positions, evidence, history) is a further disclosure
    expect(opened).toContain('Positions, evidence and history');
    expect(opened).not.toContain('data-testid="item-history"');
  });

  // Feature 20260920-132909 (US1/FR-004): found live, 2026-09-20 — the badge
  // was originally added to ItemRow (ItemList.tsx), which NOTHING in the app
  // actually mounts. ContextTimeline is the real, only card-rendering path a
  // viewer sees (it reuses ItemControls/ItemDetail from ItemList.tsx, but
  // renders its own card header) — this pins the badge to the component that
  // is actually reachable.
  it('shows a tool-error badge on a tainted item once opened, and not otherwise', () => {
    const entries = buildTimelineEntries({
      items: [{ ...view.items[0], ref: { kind: 'finding', seq: 7 }, state: 'waiting', taintedByToolError: true }],
      transitions: [],
    });
    const closed = render({ entries });
    expect(closed).not.toContain('tool error');
    const opened = render({ entries, open: new Set(entries.map((e) => e.key)) });
    expect(opened).toContain('ds-badge--danger');
    expect(opened).toContain('⚠ tool error');
  });

  it('renders no tool-error badge for an untainted item', () => {
    const entries = buildTimelineEntries({
      items: [{ ...view.items[0], ref: { kind: 'finding', seq: 7 }, state: 'waiting', taintedByToolError: false }],
      transitions: [],
    });
    const opened = render({ entries, open: new Set(entries.map((e) => e.key)) });
    expect(opened).not.toContain('tool error');
  });

  it('points without an item (declaration, stage, withdrawal) render as one plain line, never a card', () => {
    const html = render();
    expect(html).toContain('gov-tl-point');
    expect(html).toContain('Incident declared');
  });

  it('a withdrawn point is the bare label when the server stripped the statement (FR-012)', () => {
    const entries = buildTimelineEntries({
      items: [{ ...view.items[0], ref: { kind: 'finding', seq: 11 }, state: 'withdrawn', statement: '' }],
      transitions: [{ seq: 12, at: NOW, kind: 'withdrawn', item: { kind: 'finding', seq: 11 }, label: 'Withdrawn' }],
    });
    const html = render({ entries });
    expect(html).toContain('gov-tl-point');
    expect(html).toContain('>Withdrawn<');
    expect(html).not.toContain('Withdrawn —');
  });

  it('labels a card with what happened at that point, not the item’s current state', () => {
    // finding:3 entered, was removed, then restored: three cards, three labels
    const html = render();
    expect(html).toContain('>restored<');
    expect(html).toContain('>removed<');
    expect(html).toContain('>entered<');
  });

  it('spotlighting a colour dims every other row instead of removing it', () => {
    const entries = buildTimelineEntries(view);
    const html = render({ spotlight: 'waiting' });
    expect((html.match(/class="gov-tl-row"/g) ?? []).length).toBe(entries.length);
    expect((html.match(/data-dim="true"/g) ?? []).length).toBe(entries.filter((e) => toneOf(e.kind) !== 'waiting').length);
    expect(render()).not.toContain('data-dim=');
  });

  it('shows the viewer’s standing vote as the pressed button, with what the vote did, and disables both while a vote is in flight', () => {
    // vic supports finding 7 in the fixture; Dana has not voted on it.
    const vic = render({ open: new Set(['waiting:finding:7']), viewerHumanActorId: 'h-vic' });
    expect(vic).toMatch(/aria-pressed="true"[^>]*title="Your vote"[^>]*>✓ Relevant/);
    expect(vic).toContain('data-testid="vote-effect"');
    expect(vic).toContain('You voted relevant');
    // kim has not voted on it (dana is its proposer, see the own-claim rule below)
    const kim = render({ open: new Set(['waiting:finding:7']), viewerHumanActorId: 'h-kim' });
    expect(kim).not.toMatch(/aria-pressed="true"[^>]*>✓ Relevant/);
    expect(kim).not.toContain('data-testid="vote-effect"');
    const busy = render({ open: new Set(['waiting:finding:7']), pending: true });
    expect(busy).toMatch(/<button[^>]*disabled[^>]*>✓ Relevant/);
    expect(busy).toMatch(/<button[^>]*disabled[^>]*>✕ Not relevant/);
  });

  it('a "not relevant" vote says the item stays, held out, rather than vanishing', () => {
    const contested = { ...view, items: view.items.map((i) => (i.ref.kind === 'finding' && i.ref.seq === 7 ? { ...i, positions: [{ by: { displayName: 'Kim', kind: 'member' as const, humanActorId: 'h-kim' }, position: 'oppose' as const, at: NOW }] } : i)) };
    const html = render({ entries: buildTimelineEntries(contested), open: new Set(['waiting:finding:7']), viewerHumanActorId: 'h-kim' });
    expect(html).toMatch(/aria-pressed="true"[^>]*>✕ Not relevant/);
    expect(html).toContain('You voted not relevant · it stays here, held out of the main context');
  });

  it('marks the selected item’s card', () => {
    const html = render({ selected: { kind: 'finding', seq: 7 } });
    expect(html).toContain('gov-tl-card--selected');
  });

  it('says so when there is nothing yet', () => {
    expect(render({ entries: [] })).toContain('data-testid="context-timeline-empty"');
  });
});

describe('an agent-proposed item names the agent and the human it acts for (feature 20260904-095747, D1)', () => {
  it('reads "raised by <agent label> (agent) via <human>"', () => {
    const agentItem = { ...view.items[0], ref: { kind: 'finding' as const, seq: 77 }, state: 'waiting' as const, proposer: { displayName: 'Dana Ops', kind: 'agent' as const, agentLabel: 'Claude Code', humanActorId: 'h-dana' } };
    const entries = buildTimelineEntries({ items: [agentItem], transitions: [] });
    const html = renderToStaticMarkup(
      <ContextTimeline entries={entries} actions={actions} now={NOW} open={new Set(entries.map((e) => e.key))} onToggle={() => undefined} />,
    );
    expect(html).toContain('Claude Code (agent) via Dana Ops');
  });
});

describe('your own claim (feature 20260904-095747, D3)', () => {
  it('disables both vote buttons with the reason and says the vote does not count, by hand or through your agent', () => {
    const entries = buildTimelineEntries(view);
    // finding 7 is proposed by Dana (h-dana); the agent proposal p-1 is Beacon acting for Dana
    const html = renderToStaticMarkup(
      <ContextTimeline entries={entries} actions={actions} now={NOW} open={new Set(['waiting:finding:7', 'waiting:proposal:p-1'])} onToggle={() => undefined} viewerHumanActorId="h-dana" />,
    );
    // 2026-09-28 rule: posting it already counted as the author's vote. The
    // tooltip and the note use the server's 409 words, by hand or via an agent.
    expect(html).toMatch(/<button[^>]*disabled[^>]*title="Posting this already counted as your vote\. It needs a vote from someone other than you\."[^>]*>✓ Relevant/);
    expect(html).toContain('<p class="gov-tl-vote-note" data-testid="vote-effect" role="status">Posting this already counted as your vote. It needs a vote from someone other than you.</p>');
    expect(html).toMatch(/<button[^>]*disabled[^>]*title="Your agent posted this, so it already counts as your vote\. It needs a vote from someone other than you\."[^>]*>✓ Support/);
    expect(html).toContain('<p class="gov-tl-vote-note" data-testid="vote-effect" role="status">Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.</p>');
    // someone else's item keeps its buttons enabled
    const vic = renderToStaticMarkup(
      <ContextTimeline entries={entries} actions={actions} now={NOW} open={new Set(['waiting:finding:7'])} onToggle={() => undefined} viewerHumanActorId="h-vic" />,
    );
    expect(vic).not.toMatch(/<button[^>]*disabled[^>]*>✓ Relevant/);
  });
});
