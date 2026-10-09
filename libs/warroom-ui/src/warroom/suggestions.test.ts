// suggestions.test.ts — feature 20260903-223324 (US1): the list of suggestions
// the canvas Suggestions section shows (2026-09-28; it used to be the
// Remediation widget's footer), derived from the timeline. Pure, no React.
import { agentSuggesterLine, deriveSuggestions, suggestionDescriptions, suggestionStates, TRACK_LABEL } from './suggestions';
import { deriveAppliedExternally, deriveRemediationStatus } from './remediationStatus';
import type { IncidentEvent } from '../api/incidents';

const ev = (seq: number, type: string, payload: Record<string, unknown>): IncidentEvent => ({ seq, type, payload, occurredAt: `2026-09-03T12:00:${String(seq).padStart(2, '0')}Z` });
const proposed = (seq: number, remediationId: string, track: string | undefined, extra: Record<string, unknown> = {}) =>
  ev(seq, 'remediation.proposed', { remediationId, version: `v${seq}`, description: `do ${remediationId}`, dryRunPreview: `touch ${remediationId}`, agentInstanceId: 'diagnosis-agent', ...(track ? { track, kind: 'action' } : {}), ...extra });

const derive = (events: IncidentEvent[]) => deriveSuggestions(events, deriveAppliedExternally(events), deriveRemediationStatus(events), 'Beacon');

describe('deriveSuggestions', () => {
  it('lists the fast fix and the durable fix as open suggestions by the agent', () => {
    const s = derive([proposed(1, 'rem-fast', 'fast-stabilization', { blastRadius: 'all origin traffic', undo: 'redeploy' }), proposed(2, 'rem-mit', 'production-mitigation')]);
    expect(s.map((x) => [x.track, x.state, x.by, x.seq])).toEqual([
      ['fast-stabilization', 'open', 'Beacon', 1],
      ['production-mitigation', 'open', 'Beacon', 2],
    ]);
    expect(s[0]).toMatchObject({ remediationId: 'rem-fast', version: 'v1', description: 'do rem-fast', scope: 'touch rem-fast', blastRadius: 'all origin traffic', undo: 'redeploy' });
  });

  it('a lane is superseded by its next proposal; the lane keeps one entry', () => {
    const s = derive([proposed(1, 'rem-fast', 'fast-stabilization'), proposed(5, 'rem-fast', 'fast-stabilization', { description: 'revised' })]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ seq: 5, version: 'v5', description: 'revised', state: 'open' });
  });

  it('an applied-externally record (by seq or by id) flips the suggestion and carries who did it', () => {
    const bySeq = derive([proposed(1, 'rem-fast', 'fast-stabilization'), ev(2, 'remediation.applied-externally', { sourceSeq: 1, displayName: 'Dana Ops', note: 'done' })]);
    expect(bySeq[0]).toMatchObject({ state: 'applied-externally', applied: { by: 'Dana Ops', note: 'done' } });
    const byId = derive([proposed(1, 'rem-fast', 'fast-stabilization'), ev(2, 'remediation.applied-externally', { remediationId: 'rem-fast', version: 'v1', sourceSeq: 99 })]);
    expect(byId[0].state).toBe('applied-externally');
  });

  it('a no-action proposal is informational, never open', () => {
    const s = derive([proposed(1, 'rem-mit', 'production-mitigation', { insufficientEvidence: true, dryRunPreview: '(no action)' })]);
    expect(s[0].state).toBe('no-action');
  });

  it('a workflow step and a member are named as such; an edge companion is listed after the lanes', () => {
    const s = derive([
      proposed(1, 'rem-w', undefined, { origin: 'workflow', agentInstanceId: undefined }),
      proposed(2, 'rem-h', undefined, { humanActorId: 'u-1', agentInstanceId: undefined }),
      ev(3, 'edge.action.proposed', { description: 'drain the pool', humanActorId: 'u-2', displayName: 'Ravi IC', edgeAgentLabel: 'Claude Code' }),
    ]);
    expect(s.map((x) => [x.track, x.by])).toEqual([
      ['other', 'A workflow step'],
      ['other', 'A member'],
      ['edge', 'Ravi IC (Claude Code)'],
    ]);
  });

  // 2026-09-28 (merge review): the room names an agent's suggestion the way
  // the post-incident record does ("Ravi IC (Claude Code) suggested a fix"),
  // never "Ravi IC's agent", and never by a raw id.
  it("names an agent's suggester as the record does, never by an id", () => {
    expect(agentSuggesterLine({ displayName: 'Ravi IC', edgeAgentLabel: 'Claude Code' })).toBe('Ravi IC (Claude Code)');
    expect(agentSuggesterLine({ displayName: 'Ravi IC' })).toBe('Ravi IC');
    expect(agentSuggesterLine({ displayName: 'ravi@acme.com', edgeAgentLabel: 'Codex' })).toBe('ravi (Codex)');
    expect(agentSuggesterLine({ humanActorId: 'u-2', edgeAgentLabel: 'Claude Code' })).toBe('a teammate (Claude Code)');
    expect(agentSuggesterLine({ humanActorId: 'u-2' })).toBe('a teammate');
    expect(agentSuggesterLine({ displayName: 'Claude Code', edgeAgentLabel: 'Claude Code' })).toBe('Claude Code');
    const s = derive([ev(3, 'edge.action.proposed', { description: 'drain the pool', humanActorId: 'u-2' })]);
    expect(s[0].by).toBe('a teammate');
    expect(s.map((x) => x.by).join(' ')).not.toContain("'s agent");
  });

  it('historical executed / failed lanes keep their historical state (old timelines)', () => {
    const s = derive([
      proposed(1, 'rem-fast', 'fast-stabilization'),
      ev(2, 'remediation.approved', { remediationId: 'rem-fast', version: 'v1' }),
      ev(3, 'remediation.executed', { remediationId: 'rem-fast', version: 'v1', simulated: true }),
      proposed(4, 'rem-mit', 'production-mitigation'),
      ev(5, 'remediation.failed', { remediationId: 'rem-mit', version: 'v4', reason: 'x' }),
    ]);
    expect(s.map((x) => x.state)).toEqual(['executed', 'failed']);
  });

  it('a historical status for an OLDER version does not stick to a re-proposal', () => {
    const s = derive([
      proposed(1, 'rem-fast', 'fast-stabilization'),
      ev(2, 'remediation.executed', { remediationId: 'rem-fast', version: 'v1' }),
      proposed(3, 'rem-fast', 'fast-stabilization', { description: 'again' }),
    ]);
    expect(s[0]).toMatchObject({ version: 'v3', state: 'open' });
  });

  // 2026-09-28: Beacon keeps one remediationId per lane; a re-proposal only
  // bumps the version. Only the current version is recordable.
  it('a replaced version is not recordable: it drops out of the list, and the current one is open', () => {
    const s = derive([
      proposed(10, 'rem-fast', 'fast-stabilization', { description: 'Roll the origin back' }),
      proposed(20, 'rem-fast', 'fast-stabilization', { description: 'Scale the affected service out' }),
    ]);
    expect(s.map((x) => [x.seq, x.state])).toEqual([[20, 'open']]);
    const states = suggestionStates(s);
    expect(states.get(20)).toBe('open');
    expect(states.has(10)).toBe(false);
  });

  it('a replaced version someone recorded as applied stays listed as applied; the current one stays open', () => {
    // Recorded while it was current, then Beacon re-proposed.
    const before = derive([
      proposed(10, 'rem-fast', 'fast-stabilization', { description: 'Roll the origin back' }),
      ev(15, 'remediation.applied-externally', { sourceSeq: 10, remediationId: 'rem-fast', displayName: 'Dana Ops', action: 'rolled back from CI' }),
      proposed(20, 'rem-fast', 'fast-stabilization', { description: 'Scale the affected service out' }),
    ]);
    expect(before.map((x) => [x.seq, x.description, x.state])).toEqual([
      [10, 'Roll the origin back', 'applied-externally'],
      [20, 'Scale the affected service out', 'open'],
    ]);
    // An older timeline's record naming the replaced version after the re-proposal:
    // it never marks the current version applied.
    const after = derive([
      proposed(10, 'rem-fast', 'fast-stabilization', { description: 'Roll the origin back' }),
      proposed(20, 'rem-fast', 'fast-stabilization', { description: 'Scale the affected service out' }),
      ev(30, 'remediation.applied-externally', { sourceSeq: 10, remediationId: 'rem-fast', displayName: 'Dana Ops', action: 'rolled back from CI' }),
    ]);
    expect(after.map((x) => [x.seq, x.state])).toEqual([
      [10, 'applied-externally'],
      [20, 'open'],
    ]);
    expect(suggestionStates(after).get(20)).toBe('open');
  });

  it('is empty when nothing was suggested', () => {
    expect(derive([ev(0, 'chat.message', { text: 'hi' })])).toEqual([]);
  });

  it("carries when each was suggested, and an agent's suggestion is recordable by its seq", () => {
    const s = derive([
      proposed(1, 'rem-fast', 'fast-stabilization'),
      ev(3, 'edge.action.proposed', { description: 'drain the pool', humanActorId: 'u-2', displayName: 'Ravi IC' }),
      ev(4, 'remediation.applied-externally', { sourceSeq: 3, displayName: 'Dana Ops', action: 'drained it' }),
    ]);
    expect(s.map((x) => x.at)).toEqual(['2026-09-03T12:00:01Z', '2026-09-03T12:00:03Z']);
    expect(s[1]).toMatchObject({ track: 'edge', state: 'applied-externally', applied: { by: 'Dana Ops', action: 'drained it', seq: 4 } });
    expect(s[1].remediationId).toBeUndefined();
    expect(TRACK_LABEL.edge).toBe('agent suggestion');
  });
});

describe('suggestionDescriptions', () => {
  it('maps every suggestion seq to its words, superseded lane proposals included', () => {
    const m = suggestionDescriptions([
      proposed(1, 'rem-fast', 'fast-stabilization'),
      proposed(5, 'rem-fast', 'fast-stabilization', { description: 'revised' }),
      ev(6, 'edge.action.proposed', { description: 'drain the pool' }),
      ev(7, 'agent.finding', { text: 'not a suggestion', description: 'nope' }),
    ]);
    expect([...m.entries()]).toEqual([
      [1, 'do rem-fast'],
      [5, 'revised'],
      [6, 'drain the pool'],
    ]);
  });
});
