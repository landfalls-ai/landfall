// actions.test.tsx — what each action bar offers, by state and by who is
// looking (spec 20260929-201526, FR-013 to FR-020; research R2; review
// finding 2). String renders: disclosures are opened through `initialMode`.
import { renderToStaticMarkup } from 'react-dom/server';

import { ItemActionBar, InContextActions, RemovedActions, WaitingActions, castVote, reasonProblem, voteEffectText, OWN_AGENT_CLAIM_TITLE, OWN_CLAIM_TITLE, type ItemActions } from './actions';
import { inContextFinding, inContextProposal, rejectedProposal, removedFinding, waitingFinding, waitingProposal } from './fixtures';

const actions: ItemActions = {
  supportFinding: jest.fn(),
  contestFinding: jest.fn(),
  voteProposal: jest.fn(),
  flagItem: jest.fn(),
  voteOut: jest.fn(),
  keepItem: jest.fn(),
  restoreItem: jest.fn(),
  challenge: jest.fn(),
  withdrawFinding: jest.fn(),
  adminAdmit: jest.fn(),
  demoteClaim: jest.fn(),
};

const html = (el: React.ReactElement): string => renderToStaticMarkup(el);

describe('waiting', () => {
  it('offers Relevant / Not relevant on a finding and Support / Oppose on a proposal, reason on demand (FR-013)', () => {
    const f = html(<WaitingActions item={waitingFinding} actions={actions} canVote viewerHumanActorId="h-sam" />);
    expect(f).toContain('✓ Relevant');
    expect(f).toContain('✕ Not relevant');
    expect(f).toContain('Add a reason');
    expect(f).not.toContain('placeholder=');
    const withReason = html(<WaitingActions item={waitingFinding} actions={actions} canVote viewerHumanActorId="h-sam" initialMode="reason" />);
    expect(withReason).toContain('placeholder="Reason for your vote (optional)"');
    const p = html(<WaitingActions item={waitingProposal} actions={actions} canVote viewerHumanActorId="h-sam" />);
    expect(p).toContain('✓ Support');
    expect(p).toContain('✕ Oppose');
  });

  it('presses the viewer’s recorded vote and says what it did', () => {
    // Vic supported finding 7 in the fixture.
    const v = html(<WaitingActions item={waitingFinding} actions={actions} canVote viewerHumanActorId="h-vic" />);
    expect(v).toMatch(/aria-pressed="true"[^>]*>✓ Relevant/);
    expect(v).toContain('data-testid="vote-effect"');
    expect(v).toContain('You voted relevant.');
  });

  it('disables the vote on the viewer’s own claim, saying why (FR-014)', () => {
    const own = html(<WaitingActions item={waitingFinding} actions={actions} canVote viewerHumanActorId="h-dana" />);
    expect(own).toContain(`title="${OWN_CLAIM_TITLE}"`);
    expect(own).not.toContain('Add a reason');
    expect(own).toContain('Withdraw');
  });

  it('offers "Admit now…" only to an admin with the setting on, reason required (FR-015)', () => {
    expect(html(<WaitingActions item={waitingFinding} actions={actions} canVote viewerHumanActorId="h-sam" />)).not.toContain('Admit now');
    const admin = html(<WaitingActions item={waitingFinding} actions={actions} canVote viewerHumanActorId="h-sam" viewerIsAdmin adminAdmitEnabled initialMode="admit" />);
    expect(admin).toContain('data-testid="admin-admit"');
    expect(admin).toContain('placeholder="Reason to admit (required)"');
    expect(admin).toMatch(/<button[^>]*disabled[^>]*title="A reason is required to admit"[^>]*>Admit<\/button>/);
    expect(html(<WaitingActions item={waitingProposal} actions={actions} canVote viewerIsAdmin adminAdmitEnabled />)).not.toContain('Admit now');
  });
});

describe('in context', () => {
  it('shows only "Challenge…" until asked (FR-016)', () => {
    const idle = html(<InContextActions item={inContextFinding} actions={actions} canVote viewerHumanActorId="h-sam" />);
    expect(idle).toContain('Challenge…');
    expect(idle).not.toContain('placeholder=');
  });

  it('asks for a reason before a removal vote or marking invalid, and explains both', () => {
    const c = html(<InContextActions item={inContextFinding} actions={actions} canVote viewerHumanActorId="h-sam" initialMode="challenge" />);
    expect(c).toContain('placeholder="Why is this wrong? (required)"');
    expect(c).toMatch(/<button[^>]*disabled[^>]*title="A reason is required\."[^>]*>Start a removal vote<\/button>/);
    expect(c).toMatch(/<button[^>]*disabled[^>]*>Mark invalid now<\/button>/);
    expect(c).toContain('A removal vote asks the room');
  });

  it('calls the author’s own finding a retraction, and never offers that on a proposal (review finding 2)', () => {
    const own = html(<InContextActions item={inContextFinding} actions={actions} canVote viewerHumanActorId="h-dana" initialMode="challenge" />);
    expect(own).toContain('Retract it');
    expect(own).toContain('removes it at once');
    expect(own).not.toContain('Mark invalid now');
    const ownProposal = html(<InContextActions item={{ ...inContextProposal, proposer: { displayName: 'Dana Ops', kind: 'member', humanActorId: 'h-dana' } }} actions={actions} canVote viewerHumanActorId="h-dana" initialMode="challenge" />);
    expect(ownProposal).toContain('Start a removal vote');
    expect(ownProposal).not.toContain('Retract it');
    expect(ownProposal).not.toContain('Mark invalid now');
  });
});

describe('removed and rejected', () => {
  it('says why it left and restores only with a reason (FR-018)', () => {
    const r = html(<RemovedActions item={removedFinding} actions={actions} canVote initialMode="restore" />);
    expect(r).toContain('data-testid="removal-summary"');
    expect(r).toContain('Removed 10:42: “edge-3 was never drained”');
    expect(r).toMatch(/<button[^>]*disabled[^>]*title="A reason is required to restore"[^>]*>Restore<\/button>/);
  });
  it('has no actions on a rejected proposal', () => {
    expect(html(<ItemActionBar item={rejectedProposal} actions={actions} canVote />)).toBe('');
  });
});

describe('permissions and helpers', () => {
  it('disables everything with the reason when the viewer may not vote (FR-020)', () => {
    const w = html(<WaitingActions item={waitingFinding} actions={actions} canVote={false} viewerHumanActorId="h-sam" />);
    expect((w.match(/title="You are not permitted to vote in this room"/g) ?? []).length).toBe(2);
    const c = html(<InContextActions item={inContextFinding} actions={actions} canVote={false} />);
    expect(c).toMatch(/<button[^>]*disabled[^>]*title="You are not permitted to vote in this room"[^>]*>Challenge…/);
  });
  it('checks a challenge reason the way the server does (review finding 11)', () => {
    expect(reasonProblem('  ')).toBe('A reason is required.');
    expect(reasonProblem('x'.repeat(501))).toMatch(/500 characters/);
    expect(reasonProblem('the log disagrees')).toBeNull();
  });
  it('uses the agent wording on an agent’s claim', () => {
    expect(voteEffectText({ ...waitingProposal }, undefined, true)).toBe(OWN_AGENT_CLAIM_TITLE);
  });
  it('reports a refused vote with the server’s message', async () => {
    const onError = jest.fn();
    castVote(() => Promise.reject(new Error('your agent already voted')), onError);
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith('your agent already voted');
  });
});
