// ui-frames.spec.ts — the switchboard and room frames, and the canvas's refresh
// handle (specs/20261008-150000-edge-components FR-10, review findings 3 and 4).
//
// Server side of the contract. `libs/warroom-ui/src/mcp-app/bridge.test.ts` holds the
// frame side; the meta keys are hard-coded on both sides on purpose, because a test
// that derived the key from the writer could never catch the writer changing.
import {
  dispatchTool,
  UI_CANVAS_URI,
  UI_INCIDENTS_URI,
  UI_META_KEYS,
  UI_RESOURCES,
  UI_ROOM_URI,
  uiResourceFor,
  type IncidentReader,
} from '../src';
import { SpyReader, body, candidate, scope } from './fixtures';

const INCIDENTS_META_KEY = 'ai.landfalls/incidents';
const ROOM_META_KEY = 'ai.landfalls/room';
const CANVAS_META_KEY = 'ai.landfalls/canvas';
const WEB = 'https://app.landfalls.ai';

const acme168 = candidate(168, 'cloudfront-5xx-high');

describe('the three frames', () => {
  it('lists one resource per URI, every one an MCP App document with no policy of its own', () => {
    expect(UI_RESOURCES.map((r) => r.uri)).toEqual([UI_CANVAS_URI, UI_INCIDENTS_URI, UI_ROOM_URI]);
    for (const r of UI_RESOURCES) {
      expect(r.mimeType).toBe('text/html;profile=mcp-app');
      // FR-002 / FR-005a of the 20260921 spec: no CSP allowance, no permissions, no domain.
      expect(Object.keys(r).sort()).toEqual(['description', 'mimeType', 'name', 'title', 'uri']);
      expect(uiResourceFor(r.uri)).toBe(r);
    }
    expect(uiResourceFor('ui://landfall/nope.html')).toBeUndefined();
  });

  it('uses the meta keys the frames read', () => {
    expect(UI_META_KEYS).toEqual({ canvas: CANVAS_META_KEY, incidents: INCIDENTS_META_KEY, room: ROOM_META_KEY });
  });
});

describe('list_incidents carries the switchboard', () => {
  const reader = (): SpyReader =>
    new SpyReader(
      {
        listOngoing: async () => [
          {
            incident: 'Acme 168',
            title: 'cloudfront-5xx-high',
            lifecycle: 'ongoing' as const,
            severity: 'SEV2',
            status: 'investigating',
            people: 4,
            startedAt: '2026-10-08T15:00:00.000Z',
            elapsed: '42m',
          },
        ],
      },
      [acme168],
    );

  it('points at the switchboard and carries the same rows the text does', async () => {
    const res = await dispatchTool('list_incidents', {}, scope(), reader(), { webBaseUrl: WEB });
    expect(res._meta?.ui).toEqual({ resourceUri: UI_INCIDENTS_URI });
    const frame = res._meta?.[INCIDENTS_META_KEY] as Record<string, unknown>;
    expect(frame).toMatchObject({ org: 'Acme', baseUrl: WEB, slug: 'acme' });
    expect(frame.incidents).toEqual(body(res).incidents);
    expect((frame.incidents as Array<Record<string, unknown>>)[0]).toMatchObject({ incident: 'Acme 168', status: 'investigating', people: 4 });
  });

  it('draws even when nothing is ongoing', async () => {
    const res = await dispatchTool('list_incidents', {}, scope(), new SpyReader({}, []), { webBaseUrl: WEB });
    expect((res._meta?.[INCIDENTS_META_KEY] as { incidents: unknown[] }).incidents).toEqual([]);
    expect(body(res).note).toBeDefined();
  });

  it('offers no link ingredients unless the web origin is https', async () => {
    for (const webBaseUrl of [undefined, 'http://localhost:5173', 'javascript:alert(1)']) {
      const res = await dispatchTool('list_incidents', {}, scope(), reader(), { webBaseUrl });
      const frame = res._meta?.[INCIDENTS_META_KEY] as Record<string, unknown>;
      expect(frame.baseUrl).toBeUndefined();
      expect(frame.slug).toBeUndefined();
    }
  });

  it('carries no raw identifier, so the frame cannot either', async () => {
    const r = new SpyReader(
      {
        listOngoing: async () => [
          { incident: 'Acme 168', title: 'see 0d3c2f4e-1b2a-4c5d-8e9f-001122334455', lifecycle: 'ongoing' as const, startedAt: '', elapsed: '', incidentId: 'x' } as never,
        ],
      },
      [acme168],
    );
    const res = await dispatchTool('list_incidents', {}, scope(), r).catch((e: Error) => e);
    // The text serializer refuses a UUID outright; the gate holds before the frame is built.
    expect(res).toBeInstanceOf(Error);
  });
});

describe('get_room', () => {
  it('reads the room through the reader and answers with the card as text', async () => {
    const r = new SpyReader({}, [acme168]);
    const res = await dispatchTool('get_room', { incident: 'Acme 168' }, scope(), r);
    expect(res.isError).toBeUndefined();
    expect(r.calls).toEqual(['lookup', 'room']);
    const view = body(res);
    expect(view).toMatchObject({ incident: 'Acme 168', status: 'investigating', severity: 'SEV2' });
    expect(view.presentationRules).toBeDefined();
  });

  it('points at the room frame with the same view plus link ingredients', async () => {
    const res = await dispatchTool('get_room', { incident: 'Acme 168' }, scope(), new SpyReader({}, [acme168]), { webBaseUrl: WEB });
    expect(res._meta?.ui).toEqual({ resourceUri: UI_ROOM_URI });
    const frame = res._meta?.[ROOM_META_KEY] as Record<string, unknown>;
    expect(frame).toMatchObject({ incident: 'Acme 168', baseUrl: WEB, slug: 'acme' });
    expect(frame.established).toEqual(body(res).established);
    expect(frame.presentationRules).toBeUndefined();
  });

  it('is refused for an incident outside an incident-scoped grant, before the room is read', async () => {
    const other = candidate(169, 'something else');
    const r = new SpyReader({}, [acme168, other]);
    const res = await dispatchTool('get_room', { incident: 'Acme 169' }, scope({ incidentScope: { incidentId: acme168.incidentId } }), r);
    expect(res.isError).toBe(true);
    expect(r.calls).not.toContain('room');
  });

  it('is refused without the read scope, before the reader is touched', async () => {
    const r = new SpyReader({}, [acme168]);
    const res = await dispatchTool('get_room', { incident: 'Acme 168' }, scope({ scopes: [] }), r);
    expect(res.isError).toBe(true);
    expect(r.calls).toEqual([]);
  });
});

describe('the canvas names its incident for Refresh (review finding 3)', () => {
  const reader = {
    lookup: async () => [{ incidentId: 'inc-168', ref: { displayId: 'Acme 168', title: 'cloudfront-5xx-high', number: 168 }, lifecycle: 'ongoing' }],
    status: async () => ({ incident: 'Acme 168', title: 'cloudfront-5xx-high', lifecycle: 'ongoing', openSuggestion: false }),
    canvas: async () => ({
      // A reader that named it some other way must not leak through: the display id wins.
      incident: 'something else',
      title: 'cloudfront-5xx-high',
      widgets: [{ id: 'w', type: 'chart', title: '5xx', status: 'rendered', data: {} }],
      pinnedCount: 0,
      totalWidgets: 1,
    }),
  } as unknown as IncidentReader;

  it('carries `incident` in the display form get_incident_status resolves', async () => {
    const res = await dispatchTool('get_incident_status', { incident: '168' }, scope(), reader);
    const canvas = res._meta?.[CANVAS_META_KEY] as Record<string, unknown>;
    expect(canvas.incident).toBe('Acme 168');
    expect(canvas.incidentId).toBeUndefined();
    expect(JSON.stringify(canvas)).not.toContain('inc-168');
  });
});
