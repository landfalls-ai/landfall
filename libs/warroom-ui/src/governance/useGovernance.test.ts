// useGovernance (feature 20260903-101046, T020) — the invalidation set every
// governance action settles into, the flag-kind mapping, and the action →
// route wiring, tested against a mocked `../api/*`.
//
// Same convention as the rest of this suite: node environment, no jsdom, the
// API modules mocked wholesale. The React hook itself is exercised only as far
// as `renderToStaticMarkup` reaches — the query it registers and the key it
// registers it under — and everything that needs an interaction (a click that
// fires a mutation) is tested through the pure `governanceCalls` table the
// hook wraps, which is where the whole decision lives.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('../api/admission', () => ({
  positionClaim: jest.fn(() => Promise.resolve()),
  stageClaim: jest.fn(() => Promise.resolve()),
  adminAdmitClaim: jest.fn(() => Promise.resolve()),
}));
jest.mock('../api/vetting', () => ({
  flagContext: jest.fn(() => Promise.resolve()),
  voteContext: jest.fn(() => Promise.resolve()),
  restoreContext: jest.fn(() => Promise.resolve()),
}));
jest.mock('../api/governance', () => ({
  getGovernance: jest.fn(() => new Promise(() => undefined)), // never resolves — locks the loading state
  voteProposal: jest.fn(() => Promise.resolve({ accepted: true, proposalState: 'open', seq: 99 })),
}));

import { adminAdmitClaim, positionClaim, stageClaim } from '../api/admission';
import { flagContext, restoreContext, voteContext } from '../api/vetting';
import { voteProposal } from '../api/governance';
import { flagKindFor, governanceCalls, governanceKey, invalidationKeysFor, useGovernance } from './useGovernance';

const SLUG = 'acme';
const INCIDENT = 'inc-41';

beforeEach(() => {
  jest.clearAllMocks();
});

describe('governanceKey / invalidationKeysFor — the caches an action settles into', () => {
  it('uses the contract key, ["governance", slug, incidentId]', () => {
    expect(governanceKey(SLUG, INCIDENT)).toEqual(['governance', SLUG, INCIDENT]);
  });

  it('invalidates governance, claims, vetting and the incident events — exactly those four', () => {
    // The view itself plus the three surfaces that render the same decision:
    // the staging panel, the vetting panel and the room feed.
    const keys = invalidationKeysFor(SLUG, INCIDENT).map((k) => k[0]);
    expect(keys).toEqual(['governance', 'claims', 'vetting', 'incident-events']);
  });

  it('scopes every key to the same slug and incident', () => {
    for (const key of invalidationKeysFor(SLUG, INCIDENT)) {
      expect(key[1]).toBe(SLUG);
      expect(key[2]).toBe(INCIDENT);
    }
  });

  it('never touches the paths or attention caches', () => {
    // A governance vote is neither a path-confidence steer nor a change to
    // what is waiting on someone else; the socket push handles attention.
    const keys = invalidationKeysFor(SLUG, INCIDENT).map((k) => k[0]);
    expect(keys).not.toContain('vetting-paths');
    expect(keys).not.toContain('attention');
  });
});

describe('flagKindFor — which 029 target kind a governance item flags as', () => {
  it('flags a finding as a finding (its anchor is the claim.staged event)', () => {
    expect(flagKindFor('finding')).toBe('finding');
    expect(flagKindFor({ kind: 'finding' })).toBe('finding');
  });

  it('flags a proposal as a verdict (its anchor is the proposal.decided event)', () => {
    expect(flagKindFor('proposal')).toBe('verdict');
    expect(flagKindFor({ kind: 'proposal' })).toBe('verdict');
  });
});

describe('governanceCalls — each action reaches the existing route it reuses', () => {
  const calls = governanceCalls(SLUG, INCIDENT);

  it('supportFinding / contestFinding go through positionClaim', async () => {
    await calls.supportFinding(12, 'seen it in the logs');
    expect(positionClaim).toHaveBeenCalledWith(SLUG, INCIDENT, 12, { position: 'corroborate', reason: 'seen it in the logs' });
    await calls.contestFinding(12);
    expect(positionClaim).toHaveBeenLastCalledWith(SLUG, INCIDENT, 12, { position: 'contest' });
  });

  it('voteProposal goes through the Edge proposal vote route', async () => {
    await calls.voteProposal('prop-7', 'support', 'agree');
    expect(voteProposal).toHaveBeenCalledWith(SLUG, INCIDENT, 'prop-7', { position: 'support', reason: 'agree' });
    await calls.voteProposal('prop-7', 'oppose');
    expect(voteProposal).toHaveBeenLastCalledWith(SLUG, INCIDENT, 'prop-7', { position: 'oppose' });
  });

  it('flagItem targets the anchor seq with the mapped kind', async () => {
    await calls.flagItem(41, 'finding', 'contradicted by the deploy log');
    expect(flagContext).toHaveBeenCalledWith(SLUG, INCIDENT, { targetSeq: 41, targetKind: 'finding', reason: 'contradicted by the deploy log' });
    await calls.flagItem(57, 'proposal');
    expect(flagContext).toHaveBeenLastCalledWith(SLUG, INCIDENT, { targetSeq: 57, targetKind: 'verdict', reason: '' });
  });

  it('voteOut is a concur WITH the required reason', async () => {
    await calls.voteOut(41, 'the metric was misread');
    expect(voteContext).toHaveBeenCalledWith(SLUG, INCIDENT, { targetSeq: 41, stance: 'concur', reason: 'the metric was misread' });
  });

  it('keepItem is a dissent', async () => {
    await calls.keepItem(41);
    expect(voteContext).toHaveBeenCalledWith(SLUG, INCIDENT, { targetSeq: 41, stance: 'dissent' });
  });

  it('restoreItem goes through the vetting restore with its reason', async () => {
    await calls.restoreItem(41, 'flag was mistaken');
    expect(restoreContext).toHaveBeenCalledWith(SLUG, INCIDENT, { targetSeq: 41, reason: 'flag was mistaken' });
  });

  it('adminAdmit goes through the ADMIN route with its required reason, never through override (feature 20260904-095747 T024)', async () => {
    await calls.adminAdmit(7, 'confirmed on the LB health panel');
    expect(adminAdmitClaim).toHaveBeenCalledWith(SLUG, INCIDENT, 7, 'confirmed on the LB health panel');
    // The member-permission override route is not what an admin admit uses:
    // the guard's `admin` relation and the setting's 409 both live on `/admit`.
    expect(positionClaim).not.toHaveBeenCalled();
  });

  it('stage carries the stated confidence only when given', async () => {
    await calls.stage('origin returns 503 on /api', 'observation', 0.8);
    expect(stageClaim).toHaveBeenCalledWith(SLUG, INCIDENT, { statement: 'origin returns 503 on /api', claimClass: 'observation', confidence: 0.8 });
    await calls.stage('cache miss storm', 'correlation');
    expect(stageClaim).toHaveBeenLastCalledWith(SLUG, INCIDENT, { statement: 'cache miss storm', claimClass: 'correlation' });
  });

  it('challenge flags, then votes to remove with the same reason (spec 20260929-201526, research R2)', async () => {
    (flagContext as jest.Mock).mockClear();
    (voteContext as jest.Mock).mockClear();
    await calls.challenge(41, 'finding', 'the deploy log disagrees', { selfRetract: false });
    expect(flagContext).toHaveBeenCalledWith(SLUG, INCIDENT, { targetSeq: 41, targetKind: 'finding', reason: 'the deploy log disagrees' });
    expect(voteContext).toHaveBeenCalledWith(SLUG, INCIDENT, { targetSeq: 41, stance: 'concur', reason: 'the deploy log disagrees' });
    const flagOrder = (flagContext as jest.Mock).mock.invocationCallOrder[0];
    const voteOrder = (voteContext as jest.Mock).mock.invocationCallOrder[0];
    expect(flagOrder).toBeLessThan(voteOrder);
  });

  it('challenge on your own finding only flags (a self-retraction)', async () => {
    (flagContext as jest.Mock).mockClear();
    (voteContext as jest.Mock).mockClear();
    await calls.challenge(41, 'finding', 'I was wrong', { selfRetract: true });
    expect(flagContext).toHaveBeenCalledTimes(1);
    expect(voteContext).not.toHaveBeenCalled();
  });

  it('says so when the flag landed but the vote was refused (review finding 11)', async () => {
    (voteContext as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error('a reason is required to remove an item from the shared context')));
    await expect(calls.challenge(41, 'proposal', 'x', { selfRetract: false })).rejects.toThrow('Challenge recorded; your vote to remove was not: a reason is required to remove an item from the shared context');
  });
});

describe('useGovernance — the query it registers', () => {
  function Probe(): null {
    const g = useGovernance(SLUG, INCIDENT);
    // Touch the result so the hook's return shape is type-checked here too.
    void g.view;
    void g.isLoading;
    return null;
  }

  it('registers the view under the contract key and reads it through getGovernance', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderToStaticMarkup(createElement(QueryClientProvider, { client: qc }, createElement(Probe)));
    const query = qc.getQueryCache().find({ queryKey: governanceKey(SLUG, INCIDENT) });
    expect(query).toBeDefined();
    expect(query?.queryKey).toEqual(['governance', SLUG, INCIDENT]);
    // Nothing is WRITTEN on mount: every action is behind an interaction.
    expect(voteProposal).not.toHaveBeenCalled();
    expect(positionClaim).not.toHaveBeenCalled();
    expect(flagContext).not.toHaveBeenCalled();
    expect(voteContext).not.toHaveBeenCalled();
    expect(restoreContext).not.toHaveBeenCalled();
    expect(stageClaim).not.toHaveBeenCalled();
    qc.clear();
  });
});
