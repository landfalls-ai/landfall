// remediation.spec.ts — feature-007 gate. The safety property: nothing executes
// without an explicit HUMAN approval bound to the exact proposal version; at most
// once; no-adapter rejected; the default adapter is dry-run/simulation.

import {
  approvedEvent,
  canExecute,
  executedEvent,
  planAwsAction,
  endpointGuard,
  isLocalEndpoint,
  proposedEvent,
  reduceRemediation,
  selectAdapter,
  SimulationWriteAdapter,
  supportsAwsAction,
  versionOf,
  type RemediationEvent,
} from '../src';

const ID = 'rem-1';
const T0 = Date.parse('2026-07-23T12:00:00.000Z');
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const PROPOSAL = { actionType: 'rollback-origin', params: { deployId: 'd-42' }, description: 'roll back the origin deploy', dryRunPreview: 'aws deploy rollback --dry-run' };

function evt(built: { type: string; payload: Record<string, unknown> }, actorType: 'human' | 'system' = 'system'): RemediationEvent {
  return { type: built.type, actorType, payload: built.payload };
}

const adapters = [new SimulationWriteAdapter()];
const hasAdapter = (actionType: string) => selectAdapter(adapters, actionType) !== undefined;

describe('remediation gate (feature 007, Constitution V)', () => {
  it('INV-1: cannot execute without an approval — nothing runs', () => {
    const events = [evt(proposedEvent(ID, PROPOSAL, iso(0)))];
    const state = reduceRemediation(ID, events);
    const d = canExecute(state, hasAdapter(PROPOSAL.actionType));
    expect(d.ok).toBe(false);
    expect(d.reason).toBe('not-approved');
  });

  it('happy path: human approval of the current version → executable', () => {
    const v = versionOf(PROPOSAL);
    const events = [evt(proposedEvent(ID, PROPOSAL, iso(0))), evt(approvedEvent(ID, v, 'user-a', iso(1000)), 'human')];
    const state = reduceRemediation(ID, events);
    expect(state?.status).toBe('approved');
    expect(canExecute(state, hasAdapter(PROPOSAL.actionType)).ok).toBe(true);
  });

  it('INV-2: an agent (system actor) approval does NOT authorize execution', () => {
    const v = versionOf(PROPOSAL);
    const events = [evt(proposedEvent(ID, PROPOSAL, iso(0))), evt(approvedEvent(ID, v, 'diagnosis-agent', iso(1000)), 'system')];
    const d = canExecute(reduceRemediation(ID, events), hasAdapter(PROPOSAL.actionType));
    expect(d.ok).toBe(false);
    expect(d.reason).toBe('approver-not-human');
  });

  it('INV-6 (FR-006): an approval for a different version does not authorize the changed proposal', () => {
    const staleVersion = versionOf({ ...PROPOSAL, description: 'a different, milder action' });
    const events = [evt(proposedEvent(ID, PROPOSAL, iso(0))), evt(approvedEvent(ID, staleVersion, 'user-a', iso(1000)), 'human')];
    const d = canExecute(reduceRemediation(ID, events), hasAdapter(PROPOSAL.actionType));
    expect(d.ok).toBe(false);
    expect(d.reason).toBe('version-mismatch');
  });

  it('INV-3: at most once — after execution a repeat is rejected', () => {
    const v = versionOf(PROPOSAL);
    const events = [
      evt(proposedEvent(ID, PROPOSAL, iso(0))),
      evt(approvedEvent(ID, v, 'user-a', iso(1000)), 'human'),
      evt(executedEvent(ID, v, 'simulation', { ok: true, simulated: true, output: 'ok' }, 'user-a', iso(2000))),
    ];
    const d = canExecute(reduceRemediation(ID, events), hasAdapter(PROPOSAL.actionType));
    expect(d.ok).toBe(false);
    expect(d.reason).toBe('already-executed');
  });

  it('INV-4: no registered adapter for the action → rejected', () => {
    const v = versionOf(PROPOSAL);
    const events = [evt(proposedEvent(ID, PROPOSAL, iso(0))), evt(approvedEvent(ID, v, 'user-a', iso(1000)), 'human')];
    const d = canExecute(reduceRemediation(ID, events), false); // no adapter
    expect(d.ok).toBe(false);
    expect(d.reason).toBe('no-adapter');
  });

  it('INV-5: the default adapter is dry-run/simulation — labels simulated, no real write', async () => {
    const adapter = new SimulationWriteAdapter();
    const r = await adapter.execute({ actionType: PROPOSAL.actionType, params: PROPOSAL.params, description: PROPOSAL.description }, { tenantId: 't', incidentId: 'i', executor: 'user-a' });
    expect(r.simulated).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.output).toContain('[simulated]');
  });

  it('version is stable + content-sensitive', () => {
    expect(versionOf(PROPOSAL)).toBe(versionOf({ ...PROPOSAL }));
    expect(versionOf(PROPOSAL)).not.toBe(versionOf({ ...PROPOSAL, actionType: 'delete-everything' }));
  });
});

describe('AWS/LocalStack action plan (feature 007 + LocalStack)', () => {
  it('rollback-origin / restart-service → ECS force-new-deployment', () => {
    const plan = planAwsAction('rollback-origin', { cluster: 'c1', service: 'origin' });
    expect(plan).toMatchObject({ service: 'ecs', op: 'update-service', cluster: 'c1', ecsService: 'origin', forceNewDeployment: true });
    expect(supportsAwsAction('rollback-origin')).toBe(true);
  });
  it('scale-service → ECS desiredCount', () => {
    expect(planAwsAction('scale-service', { desiredCount: 5 })).toMatchObject({ service: 'ecs', desiredCount: 5 });
  });
  it('invalidate-cache → CloudFront invalidation with paths', () => {
    expect(planAwsAction('invalidate-cache', { distributionId: 'E9', paths: ['/a'] })).toMatchObject({ service: 'cloudfront', op: 'invalidate', distributionId: 'E9', paths: ['/a'] });
  });
  it('unsupported action → null (falls back to the simulation adapter)', () => {
    expect(planAwsAction('delete-everything')).toBeNull();
    expect(supportsAwsAction('delete-everything')).toBe(false);
  });
});

describe('production-endpoint safety guard (feature 017)', () => {
  it('local endpoints are always allowed', () => {
    expect(isLocalEndpoint('http://localhost:4566')).toBe(true);
    expect(endpointGuard('http://localhost:4566', false).ok).toBe(true);
    expect(endpointGuard('http://localstack:4566', false).ok).toBe(true);
  });
  it('a non-local (production) endpoint FAILS CLOSED unless REMEDIATION_ALLOW_PROD is set', () => {
    const prod = 'https://ecs.eu-west-1.amazonaws.com';
    expect(isLocalEndpoint(prod)).toBe(false);
    const denied = endpointGuard(prod, false);
    expect(denied.ok).toBe(false);
    expect(denied.reason).toMatch(/REMEDIATION_ALLOW_PROD/);
    expect(endpointGuard(prod, true).ok).toBe(true); // explicit opt-in
  });
});
