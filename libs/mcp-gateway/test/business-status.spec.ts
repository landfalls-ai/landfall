// specs/20261017-business-impact-v2: the manager connector's `get_business_status` tool.
import { BUSINESS_STATUS_NOTE, BUSINESS_STATUS_NOTE_NONE, buildBusinessStatusView } from '../src/brief';
import { dispatchTool } from '../src/mapping';
import { BUSINESS_STATUS_TOOL, READ_TOOLS, catalogFor, isReadOnlyTool } from '../src/tools';
import { SpyReader, body, scope } from './fixtures';

describe('get_business_status in the catalog', () => {
  it('is listed only while business impact is on, and only with the read scope', () => {
    expect(catalogFor(['mcp:read']).map((t) => t.name)).not.toContain('get_business_status');
    expect(catalogFor(['mcp:read'], { businessImpact: true }).map((t) => t.name)).toContain('get_business_status');
    expect(catalogFor([], { businessImpact: true })).toEqual([]);
  });
  it('is a read-only tool kept out of READ_TOOLS, so the always-on catalog is unchanged', () => {
    expect(READ_TOOLS.map((t) => t.name)).not.toContain('get_business_status');
    expect(isReadOnlyTool('get_business_status')).toBe(true);
    expect(BUSINESS_STATUS_TOOL.readOnly).toBe(true);
    expect(BUSINESS_STATUS_TOOL.description).toContain('working-theory');
  });
});

describe('dispatching get_business_status', () => {
  it('is an unknown tool while business impact is off, without touching the reader', async () => {
    const r = new SpyReader();
    const res = await dispatchTool('get_business_status', {}, scope(), r);
    expect(res.isError).toBe(true);
    expect(body(res).error).toBe('unknown tool: get_business_status');
    expect(r.calls).toEqual([]);
  });
  it('refuses an incident-scoped grant before the reader', async () => {
    const r = new SpyReader();
    const res = await dispatchTool('get_business_status', {}, scope({ incidentScope: { incidentId: 'incident-42' } }), r, { businessImpact: true });
    expect(res.isError).toBe(true);
    expect(body(res).error).toBe('not permitted: this connection is scoped to one incident');
    expect(r.calls).toEqual([]);
  });
  it('returns the reader result for an organization-wide grant', async () => {
    const r = new SpyReader();
    const res = await dispatchTool('get_business_status', {}, scope(), r, { businessImpact: true });
    expect(res.isError).toBeUndefined();
    expect(r.calls).toEqual(['businessStatus']);
    expect(body(res).processes).toEqual([expect.objectContaining({ title: 'Checkout', incidents: ['Acme 1'] })]);
  });
});

describe('buildBusinessStatusView', () => {
  const input = {
    openIncidents: 2,
    processes: [
      { title: 'Checkout', tier: 1, owner: 'Payments', state: 'affected' as const, level: 'full' as const, established: true, incidents: [{ displayId: 'Acme 4' }] },
      { title: 'Invoicing', tier: null, owner: null, state: 'affected' as const, level: null, established: false, incidents: [{ displayId: 'Acme 5' }] },
      { title: 'Order tracking', tier: 2, owner: null, state: 'at-risk' as const, level: null, established: false, incidents: [{ displayId: 'Acme 4' }, { displayId: 'Acme 5' }] },
    ],
  };
  it('labels confidence, words the level, and keeps only human incident ids', () => {
    const v = buildBusinessStatusView(input);
    expect(v.processes).toEqual([
      { title: 'Checkout', state: 'affected', level: 'full outage', confidence: 'established', tier: 1, owner: 'Payments', incidents: ['Acme 4'] },
      { title: 'Invoicing', state: 'affected', confidence: 'working-theory', incidents: ['Acme 5'] },
      { title: 'Order tracking', state: 'at-risk', confidence: 'working-theory', tier: 2, incidents: ['Acme 4', 'Acme 5'] },
    ]);
    expect(v.note).toBe(BUSINESS_STATUS_NOTE);
  });
  it('says what is not known when nothing is affected, and is deterministic', () => {
    expect(buildBusinessStatusView({ openIncidents: 0, processes: [] }).note).toBe(BUSINESS_STATUS_NOTE_NONE);
    expect(JSON.stringify(buildBusinessStatusView(input))).toBe(JSON.stringify(buildBusinessStatusView(input)));
  });
});
