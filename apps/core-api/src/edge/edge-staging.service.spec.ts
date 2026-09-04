// edge-staging.service.spec.ts — feature 20260904-095747 (D1): the hand-off
// from an edge contribution to the admission write path.
import { ConflictException, Logger } from '@nestjs/common';
import { EdgeStagingService, classForContribution } from './edge-staging.service';

function make(stage: jest.Mock) {
  const moduleRef = { get: jest.fn(() => ({ stage })) };
  const svc = new EdgeStagingService(moduleRef as never);
  return { svc, moduleRef };
}

describe('EdgeStagingService', () => {
  it('a finding is an observation, a hypothesis a causal claim', () => {
    expect(classForContribution('finding')).toBe('observation');
    expect(classForContribution('hypothesis')).toBe('causal');
  });

  it('stages through AdmissionService.stage with provenance at the edge seq, the stated confidence, and reuse-if-staged', async () => {
    const stage = jest.fn(async () => ({ ok: true, claimSeq: 12, state: 'staged' }));
    const { svc } = make(stage);
    const out = await svc.stageContribution({ slug: 'acme', incidentId: 'inc-1', humanActorId: 'h1', agentInstanceId: 'a1', kind: 'hypothesis', edgeSeq: 6, statement: 'build 4471 caused it', confidence: 0.7 });
    expect(out).toEqual({ staged: true, claimSeq: 12, reused: false });
    expect(stage).toHaveBeenCalledWith('acme', 'inc-1', 'h1', expect.objectContaining({
      claimClass: 'causal',
      statement: 'build 4471 caused it',
      provenance: [{ sourceType: 'hypothesis', sourceSeq: 6, quote: 'build 4471 caused it' }],
      confidence: 0.7,
      agentInstanceId: 'a1',
      reuseIfStaged: true,
    }));
  });

  it('reports a reused claim as reused', async () => {
    const stage = jest.fn(async () => ({ ok: true, claimSeq: 3, state: 'staged', reused: true }));
    const { svc } = make(stage);
    await expect(svc.stageContribution({ slug: 'a', incidentId: 'i', humanActorId: 'h', agentInstanceId: 'g', kind: 'finding', edgeSeq: 2, statement: 'x' })).resolves.toEqual({ staged: true, claimSeq: 3, reused: true });
  });

  it('a closed engagement (409) is not a failure, and an empty statement stages nothing', async () => {
    const stage = jest.fn(async () => { throw new ConflictException('engagement closed'); });
    const { svc } = make(stage);
    await expect(svc.stageContribution({ slug: 'a', incidentId: 'i', humanActorId: 'h', agentInstanceId: 'g', kind: 'finding', edgeSeq: 2, statement: 'x' })).resolves.toEqual({ staged: false, reason: 'closed' });
    await expect(svc.stageContribution({ slug: 'a', incidentId: 'i', humanActorId: 'h', agentInstanceId: 'g', kind: 'finding', edgeSeq: 2, statement: '   ' })).resolves.toEqual({ staged: false, reason: 'empty' });
    expect(svc.failureCount).toBe(0);
  });

  it('any other error is counted and logged at warn, never thrown', async () => {
    const stage = jest.fn(async () => { throw new Error('db down'); });
    const { svc } = make(stage);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      await expect(svc.stageContribution({ slug: 'a', incidentId: 'i', humanActorId: 'h', agentInstanceId: 'g', kind: 'finding', edgeSeq: 2, statement: 'x' })).resolves.toEqual({ staged: false, reason: 'failed' });
      expect(svc.failureCount).toBe(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('edge staging failed'));
      expect(error).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it('a DI resolution failure is logged at error with its own message, is not a counted staging failure, and is retried on the next call', async () => {
    const stage = jest.fn(async () => ({ ok: true, claimSeq: 7, state: 'staged' }));
    const get = jest
      .fn()
      .mockImplementationOnce(() => { throw new Error('Nest could not find ADMISSION_SERVICE element'); })
      .mockImplementation(() => ({ stage }));
    const svc = new EdgeStagingService({ get } as never);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const input = { slug: 'a', incidentId: 'i', humanActorId: 'h', agentInstanceId: 'g', kind: 'finding' as const, edgeSeq: 2, statement: 'x' };
      await expect(svc.stageContribution(input)).resolves.toEqual({ staged: false, reason: 'failed' });
      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining('AdmissionService could not be resolved'));
      expect(warn).not.toHaveBeenCalled();
      expect(svc.failureCount).toBe(0);
      expect(stage).not.toHaveBeenCalled();

      // The next call resolves, stages, and the instance is kept.
      await expect(svc.stageContribution(input)).resolves.toEqual({ staged: true, claimSeq: 7, reused: false });
      await expect(svc.stageContribution(input)).resolves.toEqual({ staged: true, claimSeq: 7, reused: false });
      expect(get).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });
});
