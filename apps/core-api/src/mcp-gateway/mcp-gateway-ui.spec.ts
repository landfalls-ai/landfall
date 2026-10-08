// mcp-gateway-ui.spec.ts — the wire half of the MCP App frames
// (specs/20261008-150000-edge-components FR-10, review finding 4): one document per
// `ui://` URI, MCP's own error for anything else, and the frame pointer on the three
// tools that have one.
import { UI_CANVAS_URI, UI_INCIDENTS_URI, UI_RESOURCES, UI_ROOM_URI, catalogFor } from '@landfall/mcp-gateway';
import { RESOURCE_NOT_FOUND, UI_DOCUMENTS, readUiResource, toolListEntry } from './mcp-gateway.service';
import { MCP_APP_CANVAS_HTML } from './mcp-app-canvas.generated';
import { MCP_APP_INCIDENTS_HTML } from './mcp-app-incidents.generated';
import { MCP_APP_ROOM_HTML } from './mcp-app-room.generated';

describe('resources/read serves one document per URI', () => {
  it.each([
    [UI_CANVAS_URI, MCP_APP_CANVAS_HTML, 'Incident canvas'],
    [UI_INCIDENTS_URI, MCP_APP_INCIDENTS_HTML, 'Open incidents'],
    [UI_ROOM_URI, MCP_APP_ROOM_HTML, 'War room'],
  ])('%s gets its own frame', (uri, html, title) => {
    const res = readUiResource(uri, ['mcp:read']);
    expect(res.contents).toEqual([{ uri, mimeType: 'text/html;profile=mcp-app', text: html }]);
    expect(res.contents[0].text).toContain(`<title>${title}</title>`);
  });

  it('has a document for every listed resource, and the three are different documents', () => {
    for (const r of UI_RESOURCES) expect(typeof UI_DOCUMENTS[r.uri]).toBe('string');
    expect(new Set([MCP_APP_CANVAS_HTML, MCP_APP_INCIDENTS_HTML, MCP_APP_ROOM_HTML]).size).toBe(3);
  });

  it('answers an unknown URI with MCP resource-not-found, not the canvas', () => {
    try {
      readUiResource('ui://landfall/other.html', ['mcp:read']);
      throw new Error('expected a refusal');
    } catch (err) {
      expect((err as { code?: number }).code).toBe(RESOURCE_NOT_FOUND);
      expect((err as { data?: unknown }).data).toEqual({ uri: 'ui://landfall/other.html' });
    }
  });

  it('gives the same answer without the read scope, so it says nothing about what exists', () => {
    for (const uri of [UI_CANVAS_URI, UI_ROOM_URI]) {
      expect(() => readUiResource(uri, [])).toThrow(expect.objectContaining({ code: RESOURCE_NOT_FOUND }));
    }
  });
});

describe('tools/list points three tools at a frame', () => {
  const listed = catalogFor(['mcp:read']).map(toolListEntry);
  const metaOf = (name: string) => listed.find((t) => t.name === name)?._meta;

  it('carries _meta.ui.resourceUri on list_incidents, get_incident_status and get_room', () => {
    expect(metaOf('list_incidents')).toEqual({ ui: { resourceUri: UI_INCIDENTS_URI } });
    expect(metaOf('get_incident_status')).toEqual({ ui: { resourceUri: UI_CANVAS_URI } });
    expect(metaOf('get_room')).toEqual({ ui: { resourceUri: UI_ROOM_URI } });
  });

  it('carries no frame pointer on any other tool', () => {
    const framed = listed.filter((t) => t._meta).map((t) => t.name);
    expect(framed.sort()).toEqual(['get_incident_status', 'get_room', 'list_incidents']);
  });

  it('marks get_room read-only for directory review', () => {
    expect(listed.find((t) => t.name === 'get_room')?.annotations).toEqual({ title: 'Get war room', readOnlyHint: true });
  });
});
