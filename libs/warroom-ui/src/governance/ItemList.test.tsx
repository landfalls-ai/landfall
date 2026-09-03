// ItemList.test.tsx — Main-Context Governance T024 / T043 (US1, US4;
// FR-004–FR-009, FR-019).
import { renderToStaticMarkup } from 'react-dom/server';

import { ItemList, type ItemActions } from './ItemList';
import { NOW, finding, inContextFinding, inContextProposal, proposal, rejectedProposal, removedFinding, waitingFinding, waitingProposal, withdrawnFinding } from './fixtures';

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

const none = new Set<string>();
const render = (props: Partial<React.ComponentProps<typeof ItemList>>): string =>
  renderToStaticMarkup(<ItemList items={[]} section="waiting" actions={actions} openHistory={none} onToggleHistory={() => undefined} now={NOW} {...props} />);

/** The buttons in the markup, in order, with their disabled flag and title. */
function buttons(html: string): Array<{ label: string; disabled: boolean; title?: string }> {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({
    label: m[2].replace(/<[^>]+>/g, '').trim(),
    disabled: /\bdisabled=""/.test(m[1]),
    title: /title="([^"]*)"/.exec(m[1])?.[1],
  }));
}

describe('<ItemList> waiting rows (US1)', () => {
  it('shows kind, statement, proposer, stated confidence and derived level as separate values, bar, tally and positions', () => {
    const html = render({ items: [waitingFinding] });
    expect(html).toContain('>finding<');
    expect(html).toContain('origin latency rose');
    expect(html).toContain('Dana Ops');
    expect(html).toContain('stated 0.7');
    expect(html).toContain('level asserted');
    expect(html).toContain('needs 2 corroborations, one an org member, a human in the chain');
    expect(html).toContain('1 for · 0 against');
    expect(html).toContain('Vic Guest (guest)');
    expect(html).toContain('saw it in the CDN logs');
    expect(html).toContain('via web');
  });

  it('labels an agent proposer with the agent mark and "via", and shows its signal as evidence that is not counted (FR-005/FR-006)', () => {
    const html = render({ items: [waitingProposal] });
    expect(html).toContain('>proposal<');
    expect(html).toContain('ds-agentmark');
    expect(html).toContain('Beacon (agent) via Claude Code');
    expect(html).toContain('stated 0.85');
    expect(html).toContain('2 of 3 joined humans');
    expect(html).toContain('data-testid="agent-evidence"');
    expect(html).toContain('not counted toward the bar');
    expect(html).toContain('confidence 0.85');
    expect(html).toContain('3 artifacts');
    expect(html).toContain('three 5xx bursts align');
  });

  it('adapts the vote control to the kind: Relevant / Not relevant for a finding, Support / Oppose for a proposal', () => {
    const f = buttons(render({ items: [waitingFinding] })).map((b) => b.label);
    expect(f).toEqual(expect.arrayContaining(['✓ Relevant', '✕ Not relevant', '▸ History']));
    expect(f).not.toEqual(expect.arrayContaining(['✓ Support']));
    const p = buttons(render({ items: [waitingProposal] })).map((b) => b.label);
    expect(p).toEqual(expect.arrayContaining(['✓ Support', '✕ Oppose']));
    expect(p).not.toEqual(expect.arrayContaining(['✓ Relevant']));
  });

  it('offers "Request verification" only disabled, since the projection carries no descriptor', () => {
    const b = buttons(render({ items: [waitingFinding] })).find((x) => x.label === '⟳ Request verification');
    expect(b).toBeDefined();
    expect(b?.disabled).toBe(true);
    expect(b?.title).toBe('needs a data descriptor');
    const verified = finding(8, { verifications: [{ outcome: 'succeeded', descriptorRef: 'd', detail: '', by: 'verification-service', at: NOW }] });
    expect(buttons(render({ items: [verified] })).some((x) => x.label === '⟳ Request verification')).toBe(false);
  });

  it('shows Withdraw only to the proposer', () => {
    expect(buttons(render({ items: [waitingFinding], viewerHumanActorId: 'h-dana' })).some((x) => x.label === '⌫ Withdraw')).toBe(true);
    expect(buttons(render({ items: [waitingFinding], viewerHumanActorId: 'h-vic' })).some((x) => x.label === '⌫ Withdraw')).toBe(false);
    expect(buttons(render({ items: [waitingFinding] })).some((x) => x.label === '⌫ Withdraw')).toBe(false);
  });

  it('disables every vote control with a reason when the viewer may not vote', () => {
    const b = buttons(render({ items: [waitingFinding, waitingProposal], canVote: false }));
    const votes = b.filter((x) => ['✓ Relevant', '✕ Not relevant', '✓ Support', '✕ Oppose'].includes(x.label));
    expect(votes).toHaveLength(4);
    for (const v of votes) {
      expect(v.disabled).toBe(true);
      expect(v.title).toBe('You are not permitted to vote in this room');
    }
    // History is never a vote, so it stays enabled.
    expect(b.filter((x) => x.label === '▸ History').every((x) => !x.disabled)).toBe(true);
  });

  it('renders fifty waiting rows in the order served, with one tally each (FR-009)', () => {
    const many = Array.from({ length: 50 }, (_, i) => (i % 2 ? finding(100 + i) : proposal(`p-${100 + i}`)));
    const html = render({ items: many });
    expect((html.match(/data-testid="tally"/g) ?? []).length).toBe(50);
    const order = [...html.matchAll(/data-item="([^"]+)"/g)].map((m) => m[1]);
    expect(order[0]).toBe('proposal:p-100');
    expect(order[1]).toBe('finding:101');
    expect(order[49]).toBe('finding:149');
  });

  it('opens the history for the keys in openHistory', () => {
    const html = render({ items: [waitingFinding, waitingProposal], openHistory: new Set(['finding:7']) });
    expect((html.match(/data-testid="item-history"/g) ?? []).length).toBe(1);
    expect(html).toContain('▾ History');
    expect(html).toContain('▸ History');
  });
});

describe('<ItemList> in-context rows (T043, FR-019)', () => {
  it('offers Flag and Keep, and keeps Vote out disabled until a reason is typed', () => {
    const b = buttons(render({ items: [inContextFinding], section: 'in-context' }));
    expect(b.find((x) => x.label === '⚑ Flag')?.disabled).toBe(false);
    expect(b.find((x) => x.label === '✓ Keep')?.disabled).toBe(false);
    const out = b.find((x) => x.label === '✕ Vote out');
    expect(out?.disabled).toBe(true);
    expect(out?.title).toBe('A reason is required to vote an item out');
    expect(b.some((x) => x.label === '✓ Relevant')).toBe(false);
  });

  it('shows the compact pulled-by strip', () => {
    const html = render({ items: [inContextFinding, inContextProposal], section: 'in-context' });
    expect(html).toContain('pulled by Dana Ops, Vic Guest (guest)');
    expect((html.match(/data-testid="pulled-by"/g) ?? []).length).toBe(1);
  });
});

describe('<ItemList> removed rows (US4)', () => {
  it('summarizes flagger, each voter with stance/reason/time, removal time and restoration, and offers a reason-gated Restore', () => {
    const html = render({ items: [removedFinding], section: 'removed' });
    expect(html).toContain('data-testid="removal-summary"');
    expect(html).toContain('flagged by <b>Vic Guest (guest)</b> at 10:38Z');
    expect(html).toContain('the rollback finished before the spike');
    expect(html).toContain('Dana Ops voted out at 10:39Z');
    expect(html).toContain('timestamps disagree');
    expect(html).toContain('removed at <b>10:40Z</b>');
    expect(html).toContain('restored by Dana Ops at 10:50Z');
    const restore = buttons(html).find((x) => x.label === '↺ Restore');
    expect(restore?.disabled).toBe(true);
    expect(restore?.title).toBe('A reason is required to restore');
  });
});

describe('<ItemList> not-admitted rows (T033, FR-012)', () => {
  it('shows a rejected proposal with its positions and no vote control', () => {
    const html = render({ items: [rejectedProposal], section: 'not-admitted' });
    expect(html).toContain('>rejected<');
    expect(html).toContain('edge-9 was not serving');
    expect(buttons(html).map((b) => b.label)).toEqual(['▸ History']);
  });

  it('shows a withdrawn item as one line, by whom and when, with no content', () => {
    const html = render({ items: [withdrawnFinding], section: 'not-admitted' });
    expect(html).toContain('data-state="withdrawn"');
    expect(html).toContain('withdrawn by Dana Ops at 10:45Z');
    expect(html).not.toContain('data-testid="tally"');
    expect(buttons(html)).toHaveLength(0);
  });
});
