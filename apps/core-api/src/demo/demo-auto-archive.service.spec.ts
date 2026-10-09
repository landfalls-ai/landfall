// demo-auto-archive.service.spec.ts — the guided demo finishes when the user
// records its suggested remediation as applied externally (suggest-only
// remediation, 20260903-223324). It used to finish on `remediation.executed`,
// which nothing produces any more.
import { DemoAutoArchiveService, DEMO_FINISH_EVENT } from './demo-auto-archive.service';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  orgByTenantId: jest.fn(async (_prisma: unknown, tenantId: string) => (tenantId === 't-demo' ? { slug: 'acme' } : null)),
}));

type Handler = (e: Record<string, unknown>) => Promise<void>;

function build(timeline: Array<Record<string, unknown>>) {
  let handler: Handler | undefined;
  const bus = { subscribe: jest.fn(async (_subject: string, h: Handler) => { handler = h; }) };
  const appended: Array<Record<string, unknown>> = [];
  const incidents = {
    getTimeline: jest.fn(async () => timeline.concat(appended)),
    appendEvent: jest.fn(async (_slug: string, _id: string, dto: Record<string, unknown>) => { appended.push({ seq: timeline.length + appended.length, ...dto }); return dto; }),
  };
  const scribe = { saveDraft: jest.fn(async () => undefined) };
  const service = new DemoAutoArchiveService(bus as never, incidents as never, {} as never, scribe as never);
  return { service, bus, incidents, scribe, appended, fire: (e: Record<string, unknown>) => handler!(e) };
}

const demoTimeline = () => [
  { seq: 0, type: 'demo.marked', payload: { synthetic: true } },
  { seq: 1, type: 'remediation.proposed', payload: { remediationId: 'rem-1' } },
];
const event = (type: string, extra: Record<string, unknown> = {}) => ({ streamKey: 'incident:inc-1', tenantId: 't-demo', type, ...extra });

describe('DemoAutoArchiveService (feature 036 US4, suggest-only)', () => {
  it('listens for remediation.applied-externally, not remediation.executed', () => {
    expect(DEMO_FINISH_EVENT).toBe('remediation.applied-externally');
  });

  it('drafts the postmortem and archives a synthetic demo incident when its suggestion is applied externally', async () => {
    const t = build(demoTimeline());
    await t.service.onModuleInit();
    await t.fire(event('remediation.applied-externally'));
    expect(t.scribe.saveDraft).toHaveBeenCalledWith('acme', 'inc-1', 'demo-auto-archive');
    expect(t.appended.map((e) => [e['type'], (e['payload'] as Record<string, unknown>)['status']])).toEqual([['status.changed', 'archived']]);
  });

  it('ignores the retired remediation.executed event', async () => {
    const t = build(demoTimeline());
    await t.service.onModuleInit();
    await t.fire(event('remediation.executed'));
    expect(t.appended).toHaveLength(0);
    expect(t.scribe.saveDraft).not.toHaveBeenCalled();
  });

  it('ignores a real (non-demo) incident', async () => {
    const t = build([{ seq: 0, type: 'remediation.proposed', payload: { remediationId: 'rem-1' } }]);
    await t.service.onModuleInit();
    await t.fire(event('remediation.applied-externally'));
    expect(t.appended).toHaveLength(0);
  });

  // specs/20261002-124029-practice-rooms: a Demo sandbox room carries the same marker
  // type. Recording a fix as applied there is a step in the demo, not its end.
  it('never archives a Demo sandbox room when a fix is recorded as applied', async () => {
    const t = build([
      { seq: 0, type: 'incident.triggered', payload: { source: 'cloudwatch' } },
      { seq: 2, type: 'demo.marked', payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } } },
      { seq: 3, type: 'remediation.proposed', payload: { remediationId: 'rem-1' } },
    ]);
    await t.service.onModuleInit();
    await t.fire(event('remediation.applied-externally'));
    expect(t.appended).toHaveLength(0);
    expect(t.scribe.saveDraft).not.toHaveBeenCalled();
  });

  it('is idempotent once the demo is already archived', async () => {
    const t = build([...demoTimeline(), { seq: 2, type: 'status.changed', payload: { status: 'archived' } }]);
    await t.service.onModuleInit();
    await t.fire(event('remediation.applied-externally'));
    expect(t.appended).toHaveLength(0);
  });

  it('ignores events that are not incident streams or tenants it cannot resolve', async () => {
    const t = build(demoTimeline());
    await t.service.onModuleInit();
    await t.fire(event('remediation.applied-externally', { streamKey: 'org:x' }));
    await t.fire(event('remediation.applied-externally', { tenantId: 't-unknown' }));
    expect(t.appended).toHaveLength(0);
  });
});
