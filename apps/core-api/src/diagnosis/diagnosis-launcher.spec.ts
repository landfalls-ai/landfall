// diagnosis-launcher.spec.ts — 20260825-service-extraction-roadmap US1 (PR
// #2008 review, non-blocking): the launcher's three branches in isolation —
// inline default, queue enqueue, and the never-drop-a-run fallbacks.
import { DiagnosisLauncher } from './diagnosis-launcher';

// withTenant validates this as a real UUID before opening the transaction.
const TENANT = '11111111-2222-4333-8444-555555555555';

function makeLauncher(opts: {
  mode?: 'inline' | 'queue';
  enqueue?: jest.Mock;
  tenantId?: string | null;
}) {
  const startRun = jest.fn().mockResolvedValue({ status: 'started', incidentId: 'i1' });
  const enqueue = opts.enqueue ?? jest.fn().mockResolvedValue(undefined);
  const launcher = new DiagnosisLauncher(
    { diagnosisExecution: opts.mode ?? 'inline' } as never,
    // withTenant(prisma, tenant, fn) is imported from @landfall/persistence,
    // so the prisma stub only needs what withTenant itself touches; simplest
    // honest stub: a $transaction-shaped passthrough.
    {
      $transaction: (fn: (tx: unknown) => unknown) => fn({ $executeRaw: jest.fn() }),
    } as never,
    { enqueue } as never,
    { startRun } as never,
  );
  return { launcher, startRun, enqueue };
}

describe('DiagnosisLauncher.launch', () => {
  it("inline (default): delegates straight to startRun — byte-identical pre-extraction path", async () => {
    const { launcher, startRun, enqueue } = makeLauncher({ mode: 'inline' });
    const res = await launcher.launch('org', 'i1', 'user-1');
    expect(startRun).toHaveBeenCalledWith('org', 'i1', 'user-1', {});
    expect(enqueue).not.toHaveBeenCalled();
    expect(res.status).toBe('started');
  });

  // specs/20260921-101054-war-room-chat-context (FR-027, T048): the human
  // endpoint's `{ focus }` reaches the run on both paths.
  it('inline: threads a trimmed body focus into startRun, and none when it is whitespace', async () => {
    const { launcher, startRun } = makeLauncher({ mode: 'inline' });
    await launcher.launch('org', 'i1', 'user-1', undefined, { focus: '  the CDN origin ' });
    expect(startRun).toHaveBeenLastCalledWith('org', 'i1', 'user-1', { focus: 'the CDN origin' });
    await launcher.launch('org', 'i1', 'user-1', undefined, { focus: '   ' });
    expect(startRun).toHaveBeenLastCalledWith('org', 'i1', 'user-1', {});
  });

  it('queue: carries the focus on the job payload (and omits the key when there is none)', async () => {
    const { launcher, enqueue } = makeLauncher({ mode: 'queue' });
    await launcher.launch('org', 'i1', 'user-1', TENANT, { focus: 'the ALB' });
    expect(enqueue.mock.calls[0][1].payload).toMatchObject({ focus: 'the ALB' });
    await launcher.launch('org', 'i1', 'user-1', TENANT);
    expect(enqueue.mock.calls[1][1].payload).not.toHaveProperty('focus');
  });

  it('queue with a caller-provided tenantId: enqueues, never resolves the slug', async () => {
    const { launcher, startRun, enqueue } = makeLauncher({ mode: 'queue' });
    const res = await launcher.launch('org', 'i1', 'user-1', TENANT);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const event = enqueue.mock.calls[0][1];
    expect(event.streamKey).toBe('diagnosis-run:i1');
    expect(event.type).toBe('diagnosis.run.requested');
    expect(event.payload).toMatchObject({ tenantId: TENANT, slug: 'org', incidentId: 'i1' });
    expect(startRun).not.toHaveBeenCalled();
    expect(res.status).toBe('queued');
  });

  it('queue enqueue failure: falls back INLINE — a run is never silently dropped', async () => {
    const enqueue = jest.fn().mockRejectedValue(new Error('bus down'));
    const { launcher, startRun } = makeLauncher({ mode: 'queue', enqueue });
    const res = await launcher.launch('org', 'i1', 'user-1', TENANT);
    expect(startRun).toHaveBeenCalledWith('org', 'i1', 'user-1', {});
    expect(res.status).toBe('started');
  });
});
