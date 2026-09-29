// incidents.declare.test.ts — 2026-09-28 (room copy and declare). The Declare
// dialog's create call and the header's severity control, at the wire: what
// each sends, through the host transport (the same seam transport.test.ts
// covers), so neither can drift from what core-api validates.
import { __resetWarRoomHostForTests, configureWarRoomUi, type WarRoomTransport } from '../host';
import { createIncident, setIncidentSeverity } from './incidents';

const ROUTES = {
  org: (s: string) => `/o/${s}`,
  warroom: (s: string, i: string) => `/o/${s}/incidents/${i}`,
  postmortem: (s: string, i: string) => `/o/${s}/incidents/${i}/postmortem`,
  comms: (s: string, i: string) => `/o/${s}/incidents/${i}/comms`,
  status: (s: string, i: string) => `/o/${s}/incidents/${i}/status`,
  context: (s: string, i: string) => `/o/${s}/incidents/${i}/context`,
};

type Call = { url: string; init: { method: string; body?: string } };

function capture(): Call[] {
  const calls: Call[] = [];
  const transport: WarRoomTransport = {
    request: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 'inc-1', seq: 3 }), { status: 201, headers: { 'content-type': 'application/json' } });
    },
    realtime: () => {
      throw new Error('not used here');
    },
  };
  configureWarRoomUi({ apiBase: 'https://api.test', getAccessToken: () => null, href: ROUTES, transport });
  return calls;
}

afterEach(() => __resetWarRoomHostForTests());

describe('createIncident', () => {
  it('sends what the person declared as the body', async () => {
    const calls = capture();
    await createIncident('acme', { title: 'Checkout errors', severity: 'sev2', description: '5xx on /pay' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.test/o/acme/incidents');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body ?? 'null')).toEqual({ title: 'Checkout errors', severity: 'sev2', description: '5xx on /pay' });
  });

  it('still creates with no body when called the old way', async () => {
    const calls = capture();
    await createIncident('acme');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBeUndefined();
  });
});

describe('setIncidentSeverity', () => {
  it('appends severity.changed with the previous value', async () => {
    const calls = capture();
    await setIncidentSeverity('acme', 'inc-1', 7, 'sev1', 'sev3');
    expect(calls[0].url).toBe('https://api.test/o/acme/incidents/inc-1/events');
    expect(JSON.parse(calls[0].init.body ?? 'null')).toEqual({
      type: 'severity.changed',
      expectedSeq: 7,
      payload: { severity: 'sev1', previous: 'sev3' },
    });
  });
});
