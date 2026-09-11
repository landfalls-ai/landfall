// pagerduty.service.self-authored-echo.spec.ts — REGRESSION TEST (a), senior
// design review finding M7 (195-paging-sync).
//
// A `pagerduty:resolve:<id>` write Landfall performs must not loop back as a
// duplicate timeline event when PagerDuty's own `incident.resolved` webhook
// echoes it — compared by PD's real `event.agent.id` (a `user_reference`)
// against the tenant's stored `writeAsUserId`, never by email (PD's webhook
// carries no email at all) and never by a note-marker. The harness mirrors
// `pagerduty-webhook.spec.ts`'s established `build()`/`decide()`-stub pattern.
import { ConflictException } from '@nestjs/common';
import { parsePdWebhookEnvelope } from '@landfall/triggers';
import { PagerDutyWebhookService } from './pagerduty.service';

const ORG = { id: '11111111-1111-4111-8111-111111111111', slug: 'acme' };
const WRITEBACK_USER_ID = 'PUSER_WRITEBACK';
const HUMAN_USER_ID = 'PUSER_HUMAN';

function payload(overrides: Record<string, unknown> = {}) {
  return {
    event: {
      id: 'EV-RESOLVE-1',
      event_type: 'incident.resolved',
      occurred_at: '2026-09-11T10:15:00Z',
      data: { id: 'PGR0VU2', status: 'resolved' },
      ...overrides,
    },
  };
}

function event(overrides: Record<string, unknown> = {}) {
  const p = parsePdWebhookEnvelope(payload(overrides));
  if (p === null || 'unsupported' in p) throw new Error('fixture must parse');
  return p;
}

function build(writeAsUserId: string | undefined) {
  const appendSystemEvent = jest.fn().mockResolvedValue({});
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const tx = { timelineEvent: { aggregate: jest.fn().mockResolvedValue({ _max: { seq: 4n } }) }, $executeRaw: jest.fn() };
  const prisma = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) };
  const integrations = { getPagerDutyWriteAsUserId: jest.fn().mockResolvedValue(writeAsUserId) };
  const service = new PagerDutyWebhookService(
    prisma as never,
    { appendSystemEvent } as never,
    { ingestPagerDuty: jest.fn() } as never,
    audit as never,
    { webBaseUrl: 'https://app.test' } as never,
    integrations as never,
    undefined,
  );
  type Decider = { decide: () => Promise<{ replay: boolean; linkedIncidentId: string | null }> };
  jest.spyOn(service as unknown as Decider, 'decide').mockResolvedValue({ replay: false, linkedIncidentId: 'inc-existing' });
  return { service, appendSystemEvent, audit, integrations };
}

describe('PagerDutyWebhookService — self-authored resolve echo (M7 regression)', () => {
  it("(a) suppresses a resolved echo whose agent.id matches the tenant's writeAsUserId — zero new timeline events", async () => {
    const { service, appendSystemEvent, audit } = build(WRITEBACK_USER_ID);

    const result = await service.ingest(ORG, event({ agent: { id: WRITEBACK_USER_ID, type: 'user_reference' } }));

    expect(result).toEqual({ status: 'self-authored-echo', incidentId: 'inc-existing', httpStatus: 200 });
    expect(appendSystemEvent).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'pagerduty.event.ignored', metadata: expect.objectContaining({ reason: 'self_authored_echo' }) }),
    );
  });

  it('(a) still records a GENUINE human resolve directly in PagerDuty — a different agent.id is never suppressed', async () => {
    const { service, appendSystemEvent } = build(WRITEBACK_USER_ID);

    const result = await service.ingest(ORG, event({ agent: { id: HUMAN_USER_ID, type: 'user_reference' } }));

    expect(result).toMatchObject({ status: 'appended', incidentId: 'inc-existing', httpStatus: 200 });
    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
    expect(appendSystemEvent.mock.calls[0][2].type).toBe('pagerduty.resolved');
  });

  it('(a) records normally when PD sends no agent at all (older subscriptions)', async () => {
    const { service, appendSystemEvent } = build(WRITEBACK_USER_ID);

    await service.ingest(ORG, event());

    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
  });

  it('(a) records normally when the tenant has never enabled writes (no writeAsUserId on file)', async () => {
    const { service, appendSystemEvent } = build(undefined);

    await service.ingest(ORG, event({ agent: { id: WRITEBACK_USER_ID, type: 'user_reference' } }));

    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
  });

  it('(M2 regression, structurally guaranteed with "create" out of scope) never opens a second incident from a self-authored resolve', async () => {
    // With "create" dropped from v1 (M2/M3), the only way this service ever
    // opens an incident is `PD_EVENT_TYPES.TRIGGERED` with `linkedIncidentId ===
    // null` — a `resolved` delivery, self-authored or not, can never reach that
    // branch. Asserted here anyway as an explicit regression guard.
    const { service } = build(WRITEBACK_USER_ID);
    const result = await service.ingest(ORG, event({ agent: { id: WRITEBACK_USER_ID, type: 'user_reference' } }));
    expect(result.status).not.toBe('created');
  });

  it('retries an append conflict for a genuine follow-up exactly as before this feature (unrelated regression guard)', async () => {
    const { service, appendSystemEvent } = build(WRITEBACK_USER_ID);
    appendSystemEvent.mockRejectedValueOnce(new ConflictException('expectedSeq stale, retry')).mockResolvedValueOnce({});
    await expect(service.ingest(ORG, event({ agent: { id: HUMAN_USER_ID, type: 'user_reference' } }))).resolves.toMatchObject({ status: 'appended' });
    expect(appendSystemEvent).toHaveBeenCalledTimes(2);
  });
});
