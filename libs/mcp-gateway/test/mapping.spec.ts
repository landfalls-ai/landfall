// mapping.spec.ts — the dispatch safety gates (SC-003 no-write-reachable,
// SC-004 tenant-scope), plus the read-projection mapping (US2/US3). Uses a spy
// reader so we can PROVE the reader is never touched on a rejected call.
import { dispatchTool } from '../src/mapping';
import type {
  IncidentReader,
  MobileSessionScope,
  OngoingIncidentView,
  IncidentStatusView,
  InvestigationSummaryView,
  SharedContextView,
} from '../src/types';

/** A reader that records every call so tests can assert it was NOT touched. */
function spyReader(overrides: Partial<IncidentReader> = {}) {
  const calls: string[] = [];
  const reader: IncidentReader = {
    async listOngoing(): Promise<OngoingIncidentView[]> {
      calls.push('listOngoing');
      return [];
    },
    async status(_s, id): Promise<IncidentStatusView> {
      calls.push('status');
      return {
        incidentId: id,
        title: 'x',
        lifecycle: 'open',
        pendingApproval: false,
        updatedAt: '2026-07-26T00:00:00.000Z',
      };
    },
    async summary(_s, id): Promise<InvestigationSummaryView> {
      calls.push('summary');
      return { incidentId: id, summary: 's', findingsCount: 0, whosDoingWhat: [], updatedAt: '2026-07-26T00:00:00.000Z' };
    },
    async sharedContext(_s, id): Promise<SharedContextView> {
      calls.push('sharedContext');
      return { incidentId: id, events: [], findings: [], proposedFixes: [] };
    },
    ...overrides,
  };
  return { reader, calls };
}

const scope: MobileSessionScope = {
  sub: 'kc-sub-123',
  displayName: 'Ada Lovelace',
  kind: 'member',
  tenantId: 'tenant-A',
  slug: 'acme',
  authorizedIncidentIds: ['inc-1', 'inc-2'],
};

describe('dispatchTool — no-write-reachable gate (SC-003)', () => {
  for (const name of [
    'post_finding',
    'note',
    'post_widget',
    'upload_artifact',
    'propose_action',
    'record_activity',
    'join_war_room',
    'approve',
    'execute',
    'totally_unknown',
  ]) {
    it(`rejects "${name}" as unknown and NEVER calls the reader`, async () => {
      const { reader, calls } = spyReader();
      const res = await dispatchTool(name, { incidentId: 'inc-1' }, scope, reader);
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain('unknown tool');
      expect(calls).toEqual([]); // reader untouched — no write/read path reached
    });
  }
});

describe('dispatchTool — tenant/authorization gate (SC-004)', () => {
  it('denies an incidentId outside the caller authorized set WITHOUT calling the reader', async () => {
    const { reader, calls } = spyReader();
    for (const tool of ['get_incident_status', 'get_investigation_summary', 'read_shared_context']) {
      const res = await dispatchTool(tool, { incidentId: 'inc-OTHER-TENANT' }, scope, reader);
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain('not found or not authorized');
    }
    expect(calls).toEqual([]); // never reached the reader for an out-of-scope id
  });

  it('denies a crafted/empty incidentId as missing before any reader call', async () => {
    const { reader, calls } = spyReader();
    const res = await dispatchTool('get_incident_status', {}, scope, reader);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('incidentId is required');
    expect(calls).toEqual([]);
  });
});

describe('dispatchTool — list_incidents (FR-008/FR-017)', () => {
  it('returns an explicit empty list when there are no ongoing incidents', async () => {
    const { reader } = spyReader({ async listOngoing() { return []; } });
    const res = await dispatchTool('list_incidents', {}, scope, reader);
    expect(res.isError).toBeUndefined();
    expect(JSON.parse(res.content[0].text)).toEqual({ incidents: [] });
  });

  it('passes the caller scope through and returns whatever ongoing incidents the reader yields', async () => {
    const view: OngoingIncidentView = {
      incidentId: 'inc-1',
      slug: 'acme',
      title: 'Checkout 5xx',
      lifecycle: 'open',
      openedAt: '2026-07-26T00:00:00.000Z',
    };
    let sawScope: MobileSessionScope | undefined;
    const { reader } = spyReader({
      async listOngoing(s) {
        sawScope = s;
        return [view];
      },
    });
    const res = await dispatchTool('list_incidents', {}, scope, reader);
    expect(sawScope).toBe(scope);
    expect(JSON.parse(res.content[0].text)).toEqual({ incidents: [view] });
  });
});

describe('dispatchTool — read projections for authorized ids (US2/US3)', () => {
  it('get_incident_status returns the status view for an authorized id', async () => {
    const { reader, calls } = spyReader();
    const res = await dispatchTool('get_incident_status', { incidentId: 'inc-1' }, scope, reader);
    expect(res.isError).toBeUndefined();
    expect(JSON.parse(res.content[0].text).incidentId).toBe('inc-1');
    expect(calls).toEqual(['status']);
  });

  it('read_shared_context surfaces propose-only fixes as not-approvable and attributes by name (FR-007/FR-012)', async () => {
    const { reader } = spyReader({
      async sharedContext(_s, id): Promise<SharedContextView> {
        return {
          incidentId: id,
          events: [{ seq: 3, type: 'agent.finding', who: 'Ada Lovelace', kind: 'member', text: 'ALB 5xx spiking', at: '2026-07-26T00:00:00.000Z' }],
          findings: [{ seq: 3, type: 'agent.finding', who: 'Ada Lovelace', kind: 'member', text: 'ALB 5xx spiking', at: '2026-07-26T00:00:00.000Z' }],
          currentHypothesis: 'bad deploy',
          proposedFixes: [{ description: 'rollback', dryRunPreview: 'kubectl rollout undo', status: 'awaiting-approval', proposedBy: 'Diagnosis Agent' }],
        };
      },
    });
    const res = await dispatchTool('read_shared_context', { incidentId: 'inc-2' }, scope, reader);
    const view = JSON.parse(res.content[0].text) as SharedContextView;
    expect(view.proposedFixes[0].status).toBe('awaiting-approval');
    expect(['proposed', 'awaiting-approval']).toContain(view.proposedFixes[0].status);
    expect(view.proposedFixes[0].proposedBy).toBe('Diagnosis Agent');
    expect(view.events[0].who).toBe('Ada Lovelace');
  });

  it('read_shared_context forwards an optional numeric sinceSeq cursor', async () => {
    let sawSince: number | undefined = -999;
    const { reader } = spyReader({
      async sharedContext(_s, id, sinceSeq): Promise<SharedContextView> {
        sawSince = sinceSeq;
        return { incidentId: id, events: [], findings: [], proposedFixes: [] };
      },
    });
    await dispatchTool('read_shared_context', { incidentId: 'inc-1', sinceSeq: '5' }, scope, reader);
    expect(sawSince).toBe(5);
  });
});
