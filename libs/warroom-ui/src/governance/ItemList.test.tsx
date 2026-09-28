// ItemList.test.tsx — Main-Context Governance T024 / T043 (US1, US4;
// FR-004–FR-009, FR-019), re-cut for compact rows (operator feedback
// 2026-09-03): one line by default, everything else behind the chevron.
import { renderToStaticMarkup } from 'react-dom/server';

import { ItemList, OWN_AGENT_CLAIM_TITLE, OWN_CLAIM_TITLE, WaitingVoteButtons, castVote, type ItemActions } from './ItemList';
import { NOW, beacon, finding, inContextFinding, inContextProposal, proposal, rejectedProposal, removedFinding, waitingFinding, waitingProposal, withdrawnFinding } from './fixtures';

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
const open = (...keys: string[]): Set<string> => new Set(keys);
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

describe('<ItemList> compact rows', () => {
  it('collapsed: kind, statement, level and tally on one line, nothing else (less text by default)', () => {
    const html = render({ items: [waitingFinding] });
    expect(html).toContain('>finding<');
    expect(html).toContain('origin latency rose');
    expect(html).toContain('text-overflow:ellipsis');
    expect(html).toContain('>asserted<');
    expect(html).toContain('1 for · 0 against');
    expect(html).toContain('data-expanded="false"');
    expect(html).not.toContain('data-testid="row-detail"');
    expect(html).not.toContain('stated 0.7');
    expect(html).not.toContain('saw it in the CDN logs');
    expect(html).not.toContain('data-testid="item-history"');
    expect(buttons(html)[0].label).toBe('▸');
  });

  it('expanded: proposer, stated confidence and derived level as separate values, bar, positions and the history', () => {
    const html = render({ items: [waitingFinding], openHistory: open('finding:7') });
    expect(html).toContain('data-expanded="true"');
    expect(html).toContain('data-testid="row-detail"');
    expect(html).toContain('Dana Ops');
    expect(html).toContain('stated 0.7');
    expect(html).toContain('level asserted');
    expect(html).toContain('needs 2 corroborations, one an org member, a human in the chain');
    expect(html).toContain('Vic Guest (guest)');
    expect(html).toContain('saw it in the CDN logs');
    expect(html).toContain('via web');
    expect((html.match(/data-testid="item-history"/g) ?? []).length).toBe(1);
    expect(buttons(html)[0].label).toBe('▾');
  });

  it('expands only the keys in openHistory', () => {
    const html = render({ items: [waitingFinding, waitingProposal], openHistory: open('finding:7') });
    expect((html.match(/data-testid="row-detail"/g) ?? []).length).toBe(1);
    expect(html).toContain('data-expanded="true"');
    expect(html).toContain('data-expanded="false"');
  });
});

describe('<ItemList> waiting rows (US1)', () => {
  it('labels an agent proposer with the agent mark and "via", and shows its signal as evidence that is not counted (FR-005/FR-006)', () => {
    const html = render({ items: [waitingProposal], openHistory: open('proposal:p-1') });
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

  it('keeps the vote control inline even when collapsed, adapted to the kind (FR-007)', () => {
    const f = buttons(render({ items: [waitingFinding] })).map((b) => b.label);
    expect(f).toEqual(['▸', '✓ Relevant', '✕ Not relevant']);
    const p = buttons(render({ items: [waitingProposal] })).map((b) => b.label);
    expect(p).toEqual(['▸', '✓ Support', '✕ Oppose']);
  });

  it('offers "Request verification" (disabled, no descriptor) and the reason field only when expanded', () => {
    expect(buttons(render({ items: [waitingFinding] })).some((x) => x.label === '⟳ Request verification')).toBe(false);
    const b = buttons(render({ items: [waitingFinding], openHistory: open('finding:7') })).find((x) => x.label === '⟳ Request verification');
    expect(b).toBeDefined();
    expect(b?.disabled).toBe(true);
    expect(b?.title).toBe('needs a data descriptor');
    const verified = finding(8, { verifications: [{ outcome: 'succeeded', descriptorRef: 'd', detail: '', by: 'verification-service', at: NOW }] });
    expect(buttons(render({ items: [verified], openHistory: open('finding:8') })).some((x) => x.label === '⟳ Request verification')).toBe(false);
  });

  it('shows Withdraw only to the proposer, in the expanded detail', () => {
    const o = open('finding:7');
    expect(buttons(render({ items: [waitingFinding], viewerHumanActorId: 'h-dana', openHistory: o })).some((x) => x.label === '⌫ Withdraw')).toBe(true);
    expect(buttons(render({ items: [waitingFinding], viewerHumanActorId: 'h-vic', openHistory: o })).some((x) => x.label === '⌫ Withdraw')).toBe(false);
    expect(buttons(render({ items: [waitingFinding], openHistory: o })).some((x) => x.label === '⌫ Withdraw')).toBe(false);
  });

  it('disables every vote control with a reason when the viewer may not vote; the chevron stays enabled', () => {
    const b = buttons(render({ items: [waitingFinding, waitingProposal], canVote: false }));
    const votes = b.filter((x) => ['✓ Relevant', '✕ Not relevant', '✓ Support', '✕ Oppose'].includes(x.label));
    expect(votes).toHaveLength(4);
    for (const v of votes) {
      expect(v.disabled).toBe(true);
      expect(v.title).toBe('You are not permitted to vote in this room');
    }
    expect(b.filter((x) => x.label === '▸').every((x) => !x.disabled)).toBe(true);
  });

  it('renders fifty waiting rows in the order served, with one tally each (FR-009)', () => {
    const many = Array.from({ length: 50 }, (_, i) => (i % 2 ? finding(100 + i) : proposal(`p-${100 + i}`)));
    const html = render({ items: many });
    expect((html.match(/data-testid="tally"/g) ?? []).length).toBe(50);
    const order = [...html.matchAll(/data-item="([^"]+)"/g)].map((m) => m[1]);
    expect(order[0]).toBe('proposal:p-100');
    expect(order[1]).toBe('finding:101');
    expect(order[49]).toBe('finding:149');
    expect(html).not.toContain('data-testid="row-detail"');
  });
});

describe('<ItemList> in-context rows (T043, FR-019)', () => {
  it('collapsed: no controls beyond the chevron; expanded: Flag and Keep, Vote out disabled until a reason is typed', () => {
    expect(buttons(render({ items: [inContextFinding], section: 'in-context' })).map((x) => x.label)).toEqual(['▸']);
    const b = buttons(render({ items: [inContextFinding], section: 'in-context', openHistory: open('finding:25') }));
    expect(b.find((x) => x.label === '⚑ Flag')?.disabled).toBe(false);
    expect(b.find((x) => x.label === '✓ Keep')?.disabled).toBe(false);
    const out = b.find((x) => x.label === '✕ Vote out');
    expect(out?.disabled).toBe(true);
    expect(out?.title).toBe('A reason is required to vote an item out');
    expect(b.some((x) => x.label === '✓ Relevant')).toBe(false);
  });

  it('shows the compact pulled-by strip in the expanded detail', () => {
    const html = render({ items: [inContextFinding, inContextProposal], section: 'in-context', openHistory: open('finding:25', 'proposal:p-0') });
    expect(html).toContain('pulled by Dana Ops, Vic Guest (guest)');
    expect((html.match(/data-testid="pulled-by"/g) ?? []).length).toBe(1);
  });
});

describe('<ItemList> removed rows (US4)', () => {
  it('summarizes flagger, each voter with stance/reason/time, removal time and restoration, and offers a reason-gated Restore', () => {
    const html = render({ items: [removedFinding], section: 'removed', openHistory: open('finding:3') });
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
  it('shows a rejected proposal with its positions when expanded and no vote control', () => {
    expect(buttons(render({ items: [rejectedProposal], section: 'not-admitted' })).map((b) => b.label)).toEqual(['▸']);
    const html = render({ items: [rejectedProposal], section: 'not-admitted', openHistory: open('proposal:p-9') });
    expect(html).toContain('>rejected<');
    expect(html).toContain('edge-9 was not serving');
    expect(buttons(html).map((b) => b.label)).toEqual(['▾']);
  });

  it('shows a withdrawn item as one line, by whom and when, with no content', () => {
    const html = render({ items: [withdrawnFinding], section: 'not-admitted' });
    expect(html).toContain('data-state="withdrawn"');
    expect(html).toContain('withdrawn by Dana Ops at 10:45Z');
    expect(html).not.toContain('data-testid="tally"');
    expect(buttons(html)).toHaveLength(0);
  });
});

describe('<ItemList> a vote on your own agent\'s claim (room-trust fixes, 2026-09-28)', () => {
  /** A waiting finding Dana's agent proposed, which Dana once voted for. */
  const agentFinding = finding(40, { proposer: beacon, positions: [{ by: { displayName: 'Dana Ops', kind: 'member', humanActorId: 'h-dana' }, position: 'support', at: NOW, castVia: 'web' }] });

  it('disables the vote pair for the owner, worded as the server words its refusal, and never shows it pressed', () => {
    const html = render({ items: [agentFinding], viewerHumanActorId: 'h-dana' });
    const votes = buttons(html).filter((x) => x.label === '✓ Relevant' || x.label === '✕ Not relevant');
    expect(votes).toHaveLength(2);
    for (const v of votes) {
      expect(v.disabled).toBe(true);
      expect(v.title).toBe(OWN_AGENT_CLAIM_TITLE);
    }
    expect(html).not.toContain('aria-pressed="true"');
    // Same words as the server's 409 (`OWN_AGENT_VOTE_MESSAGE` in admission.service.ts).
    expect(OWN_AGENT_CLAIM_TITLE).toBe('Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.');
    expect(OWN_CLAIM_TITLE).toBe('Posting this already counted as your vote. It needs a vote from someone other than you.');
  });

  it('keeps the hand-staged wording for a claim you made yourself', () => {
    const v = buttons(render({ items: [waitingFinding], viewerHumanActorId: 'h-dana' })).find((x) => x.label === '✓ Relevant');
    expect(v?.title).toBe(OWN_CLAIM_TITLE);
  });

  it('applies the own-claim check to the expanded controls too: the vote reason field is disabled and says why', () => {
    const html = render({ items: [agentFinding], viewerHumanActorId: 'h-dana', openHistory: open('finding:40') });
    expect(html).toContain('placeholder="your vote already counted"');
    expect(html).toMatch(/<input[^>]*placeholder="your vote already counted"[^>]*disabled=""/);
    expect(html).not.toContain('placeholder="reason for your vote (optional)"');
    const other = render({ items: [agentFinding], viewerHumanActorId: 'h-vic', openHistory: open('finding:40') });
    expect(other).toContain('placeholder="reason for your vote (optional)"');
  });

  it('another member can still vote on it', () => {
    const v = buttons(render({ items: [agentFinding], viewerHumanActorId: 'h-vic' })).find((x) => x.label === '✓ Relevant');
    expect(v?.disabled).toBe(false);
  });

  it('shows a refusal inline beside the buttons', () => {
    const html = renderToStaticMarkup(
      <WaitingVoteButtons item={finding(41, { positions: [] })} actions={actions} canVote viewerHumanActorId="h-vic" refusal="Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you." />,
    );
    expect(html).toContain('data-testid="vote-error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('It needs a vote from someone other than you.');
    expect(html).not.toContain('aria-pressed="true"');
  });

  it('castVote surfaces the server message of a rejected vote, a thrown one, and nothing for a void action', async () => {
    const seen: string[] = [];
    castVote(() => Promise.reject(new Error('Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.')), (m) => seen.push(m));
    castVote(() => {
      throw new Error('');
    }, (m) => seen.push(m));
    castVote(() => undefined, (m) => seen.push(m));
    castVote(() => Promise.resolve(), (m) => seen.push(m));
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual(['Your vote was not recorded.', 'Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.']);
  });
});

describe('<ItemList> the author\'s vote by posting (2026-09-28 rule)', () => {
  const authorVote = { by: { displayName: 'Dana Ops', kind: 'member' as const, humanActorId: 'h-dana' }, position: 'support' as const, reason: 'posted it', at: NOW, byPosting: true as const };
  const posted = finding(50, {
    positions: [authorVote, { by: { displayName: 'Vic Guest', kind: 'guest', humanActorId: 'h-vic' }, position: 'support', at: NOW, castVia: 'web' }],
    tally: { for: 2, against: 0, required: 3, humanFor: 2, humanAgainst: 0 },
  });

  it('lists the implied vote as posted it, counting as a vote for, without its reason, and counts it in the tally', () => {
    const html = render({ items: [posted], openHistory: open('finding:50') });
    expect(html).toContain('posted it (counts as a vote for)');
    expect(html).not.toContain('“posted it”');
    expect(html).toContain('2 for · 0 against');
  });

  it('a fresh finding reads "1 for": the author\'s vote by posting', () => {
    const fresh = finding(52, { positions: [authorVote], tally: { for: 1, against: 0, required: 2, humanFor: 1, humanAgainst: 0 } });
    expect(render({ items: [fresh] })).toContain('1 for · 0 against');
  });

  it('never renders the implied vote as a pressed button, for any viewer', () => {
    const other = finding(51, { positions: [{ ...authorVote, by: { displayName: 'Vic Guest', kind: 'guest', humanActorId: 'h-vic' } }] });
    expect(render({ items: [other], viewerHumanActorId: 'h-vic' })).not.toContain('aria-pressed="true"');
  });
});
