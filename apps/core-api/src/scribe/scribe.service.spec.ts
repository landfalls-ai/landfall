// scribe.service.spec.ts — feature 20260904-095747 (D4, T031): the record is
// folded with the organization's REAL gate and the room's REAL roster, taken
// from `GovernanceService.optionsFor` (the same values the live Context tab is
// built with) and forwarded UNCHANGED into `buildPostmortem`, for both the
// served record and the saved draft. `libs/scribe/test/postmortem.spec.ts`
// proves what the fold does with those options; this proves they arrive.
import type { ScribeEvent } from '@landfall/scribe';
import * as scribe from '@landfall/scribe';
import { stagedEvent } from '@landfall/vetting';
import { ScribeService } from './scribe.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { ArtifactsService } from '../artifacts/artifacts.service';
import type { GovernanceFoldOptions, GovernanceService } from '../vetting/governance.service';

jest.mock('@landfall/scribe', () => {
  const actual = jest.requireActual('@landfall/scribe');
  return { ...actual, buildPostmortem: jest.fn(actual.buildPostmortem) };
});

const INCIDENT_ID = '3f2a1c94-7b0e-4d55-9a61-8e2c4f0b7d13';
const NOW = '2026-09-04T12:00:00.000Z';
const BOT = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' as const };

/** A hypothesis the agent raised and staged, corroborated by nobody. */
function timeline(): ScribeEvent[] {
  const staged = stagedEvent(
    { claimClass: 'causal', statement: 'Hypothesis (seq 1): origin regression', provenance: [{ sourceType: 'hypothesis', sourceSeq: 1, quote: 'origin regression' }], actor: BOT },
    NOW,
  );
  return [
    { seq: 0, type: 'incident.opened', occurredAt: NOW, payload: { title: 'Origin 5xx' } },
    { seq: 1, type: 'agent.hypothesis.raised', occurredAt: NOW, payload: { statement: 'origin regression', confidence: 0.7 } },
    { seq: 2, type: staged.type, occurredAt: NOW, payload: staged.payload },
  ];
}

function options(gateEnabled: boolean): GovernanceFoldOptions {
  return {
    governance: { gate: { mode: gateEnabled ? 'on' : 'shadow', policy: {} as never }, roster: { members: [], joinedHumanCount: 2 }, now: NOW },
    admission: { gateEnabled, policy: {} as never, now: NOW },
  };
}

function make(opts: GovernanceFoldOptions) {
  const incidents = {
    getTimeline: jest.fn().mockResolvedValue(timeline()),
    appendEvent: jest.fn().mockResolvedValue(undefined),
    getDisplayId: jest.fn().mockResolvedValue('Acme 42'),
  } as unknown as IncidentsService;
  const artifacts = { share: jest.fn() } as unknown as ArtifactsService;
  const governance = { optionsFor: jest.fn().mockResolvedValue(opts) } as unknown as GovernanceService;
  return { service: new ScribeService(incidents, artifacts, { get: () => governance } as never), incidents, governance };
}

const build = scribe.buildPostmortem as jest.Mock;

describe('ScribeService forwards the governance fold options (20260904-095747)', () => {
  beforeEach(() => build.mockClear());

  it('getDraft: resolves optionsFor(slug, incidentId) and hands it to buildPostmortem as-is', async () => {
    const opts = options(true);
    const { service, governance } = make(opts);
    const record = await service.getDraft('acme', INCIDENT_ID);
    expect(governance.optionsFor).toHaveBeenCalledWith('acme', INCIDENT_ID);
    expect(build).toHaveBeenCalledTimes(1);
    expect(build.mock.calls[0][0]).toBe(INCIDENT_ID);
    expect(build.mock.calls[0][2]).toBe('Acme 42');
    expect(build.mock.calls[0][3]).toBe(opts);
    // enforcing gate, uncorroborated claim: nothing headlines
    expect(record.rootCauseEstablished).toBe(false);
    expect(record.summary.startsWith('No root cause has been established yet.')).toBe(true);
    // and the main-context section carries the room's real denominator
    expect(record.mainContext?.entries[0]?.finalState).toBe('waiting');
  });

  it("a report-only organization's record headlines what the Context tab shows in context", async () => {
    const { service } = make(options(false));
    const record = await service.getDraft('acme', INCIDENT_ID);
    expect(record.rootCauseEstablished).toBe(true);
    expect(record.rootCause?.statement).toBe('origin regression');
    expect(record.mainContext?.entries[0]?.entry?.reason).toBe('gate-shadow');
  });

  it('saveDraft: the snapshot summary is folded with the same options', async () => {
    const opts = options(true);
    const { service, governance, incidents } = make(opts);
    const saved = await service.saveDraft('acme', INCIDENT_ID, 'user-1');
    expect(governance.optionsFor).toHaveBeenCalledWith('acme', INCIDENT_ID);
    expect(build.mock.calls[0][3]).toBe(opts);
    expect(saved.summary.startsWith('No root cause has been established yet.')).toBe(true);
    expect(incidents.appendEvent).toHaveBeenCalledWith(
      'acme',
      INCIDENT_ID,
      expect.objectContaining({ type: 'scribe.postmortem.drafted', payload: expect.objectContaining({ summary: saved.summary }) }),
      'user-1',
    );
  });

  it('renderRecord: the export is the same fold, so the file says what the page says', async () => {
    const { service } = make(options(true));
    const rendered = await service.renderRecord('acme', INCIDENT_ID);
    expect(rendered.content).toContain('No root cause has been established yet.');
    expect(rendered.content).toContain('- origin regression (not established: ');
  });
});
