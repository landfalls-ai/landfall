// pagerduty-schedules.contract-spec.ts (story #212, epic #193 P0-3) — the READ-ONLY
// `readSchedules` operation maps a recorded `GET /schedules/{id}` response to
// current/next shifts; no coverage → honest 'no-coverage'; error → surfaced failure.
// Uses an INJECTED FAKE @pagerduty/pdjs client — NO real pagerduty.com call.
import { PagerDutyIntegrationAdapter, type PdClientLike } from '../src';

interface GetCall { resource: string; params?: { data?: Record<string, unknown> } }

/** A fake pdjs client + factory capturing the GET calls (mirrors pagerduty-oncall.contract-spec.ts). */
function fakePd(response: { ok?: boolean; status?: number; data?: unknown }): { factory: (token: string) => PdClientLike; calls: GetCall[]; tokens: string[] } {
  const calls: GetCall[] = [];
  const tokens: string[] = [];
  const factory = (token: string): PdClientLike => {
    tokens.push(token);
    return {
      async get(resource, params) {
        calls.push({ resource, params });
        return response;
      },
      // 195-paging-sync: read-only fixture, never exercises the write half.
      async put() {
        throw new Error('unexpected PUT in a read-only fixture');
      },
      async post() {
        throw new Error('unexpected POST in a read-only fixture');
      },
    };
  };
  return { factory, calls, tokens };
}

const NOW_MS = Date.parse('2026-08-19T12:00:00.000Z');

const SCHEDULE_FIXTURE = {
  schedule: {
    final_schedule: {
      rendered_schedule_entries: [
        { start: '2026-08-19T08:00:00Z', end: '2026-08-19T16:00:00Z', user: { id: 'PUSER1', summary: 'Dana Ops', email: 'dana@acme.example' } },
        { start: '2026-08-19T16:00:00Z', end: '2026-08-20T00:00:00Z', user: { id: 'PUSER2', summary: 'Ravi On', email: 'ravi@acme.example' } },
      ],
    },
  },
};

describe('PagerDuty readSchedules (story #212, epic #193 P0-3, @pagerduty/pdjs)', () => {
  it('maps a GET /schedules/{id} response → current + next shift', async () => {
    const pd = fakePd({ ok: true, data: SCHEDULE_FIXTURE });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const [res] = await a.readSchedules({ apiToken: 'tok' }, { scheduleIds: ['SCHED1'] }, { tenantId: 't', nowMs: NOW_MS });
    expect(res.outcome).toBe('resolved');
    expect(res.current?.responders[0]).toMatchObject({ id: 'PUSER1', name: 'Dana Ops', email: 'dana@acme.example', role: 'primary' });
    expect(res.current?.startsAt).toBe('2026-08-19T08:00:00.000Z');
    expect(res.current?.endsAt).toBe('2026-08-19T16:00:00.000Z');
    expect(res.next?.responders[0]).toMatchObject({ id: 'PUSER2', name: 'Ravi On' });
    expect(res.next?.startsAt).toBe('2026-08-19T16:00:00.000Z');
    expect(pd.calls[0].resource).toBe('/schedules/SCHED1');
    expect(pd.calls[0].params?.data?.since).toBeDefined();
    expect(pd.calls[0].params?.data?.until).toBeDefined();
    expect(pd.tokens[0]).toBe('tok');
  });

  it('no rendered entries → outcome no-coverage (never fabricated)', async () => {
    const pd = fakePd({ ok: true, data: { schedule: { final_schedule: { rendered_schedule_entries: [] } } } });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const [res] = await a.readSchedules({ apiToken: 'tok' }, { scheduleIds: ['SCHED1'] }, { tenantId: 't', nowMs: NOW_MS });
    expect(res.outcome).toBe('no-coverage');
    expect(res.current).toBeNull();
    expect(res.next).toBeNull();
  });

  it('HTTP error (ok:false) → throws (caller records honest lookup-failed)', async () => {
    const pd = fakePd({ ok: false, status: 429 });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.readSchedules({ apiToken: 'tok' }, { scheduleIds: ['SCHED1'] }, { tenantId: 't', nowMs: NOW_MS })).rejects.toThrow(/429/);
  });

  it('missing token → throws before any client call (no real call)', async () => {
    const pd = fakePd({ ok: true, data: SCHEDULE_FIXTURE });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.readSchedules({}, { scheduleIds: ['SCHED1'] }, { tenantId: 't' })).rejects.toThrow(/apiToken/);
    expect(pd.calls).toHaveLength(0);
  });

  it('multiple overlapping current entries are merged, not overwritten', async () => {
    const pd = fakePd({
      ok: true,
      data: {
        schedule: {
          final_schedule: {
            rendered_schedule_entries: [
              { start: '2026-08-19T08:00:00Z', end: '2026-08-19T16:00:00Z', user: { id: 'PUSER1', summary: 'Dana Ops' } },
              { start: '2026-08-19T08:00:00Z', end: '2026-08-19T16:00:00Z', user: { id: 'PUSER3', summary: 'Overlap Cover' } },
            ],
          },
        },
      },
    });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const [res] = await a.readSchedules({ apiToken: 'tok' }, { scheduleIds: ['SCHED1'] }, { tenantId: 't', nowMs: NOW_MS });
    expect(res.current?.responders).toHaveLength(2);
    expect(res.current?.responders.map((r) => r.id)).toEqual(['PUSER1', 'PUSER3']);
  });
});
