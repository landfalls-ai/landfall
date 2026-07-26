// tools.spec.ts — the read-only catalog gate (SC-003). Proves the remote
// gateway advertises EXACTLY the four read tools and that isReadOnlyTool()
// rejects every local-bridge write/presence tool and any unknown name.
import { READ_ONLY_TOOLS, isReadOnlyTool } from '../src/tools';

describe('READ_ONLY_TOOLS catalog', () => {
  it('contains exactly the four read tools, in a stable order', () => {
    expect(READ_ONLY_TOOLS.map((t) => t.name)).toEqual([
      'list_incidents',
      'get_incident_status',
      'get_investigation_summary',
      'read_shared_context',
    ]);
  });

  it('every advertised tool has an object input schema with additionalProperties:false', () => {
    for (const tool of READ_ONLY_TOOLS) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(typeof tool.description).toBe('string');
    }
  });

  it('the three incident-scoped tools require incidentId; list_incidents takes none', () => {
    const byName = Object.fromEntries(READ_ONLY_TOOLS.map((t) => [t.name, t]));
    expect(byName['list_incidents'].inputSchema.required ?? []).toEqual([]);
    expect(byName['get_incident_status'].inputSchema.required).toEqual(['incidentId']);
    expect(byName['get_investigation_summary'].inputSchema.required).toEqual(['incidentId']);
    expect(byName['read_shared_context'].inputSchema.required).toEqual(['incidentId']);
  });
});

describe('isReadOnlyTool gate (SC-003)', () => {
  it('returns true for exactly the four read tools', () => {
    for (const name of [
      'list_incidents',
      'get_incident_status',
      'get_investigation_summary',
      'read_shared_context',
    ]) {
      expect(isReadOnlyTool(name)).toBe(true);
    }
  });

  it('returns false for every local-bridge WRITE / presence tool', () => {
    for (const name of [
      'post_finding',
      'note',
      'post_widget',
      'upload_artifact',
      'propose_action',
      'record_activity',
      'join_war_room',
    ]) {
      expect(isReadOnlyTool(name)).toBe(false);
    }
  });

  it('returns false for unknown / crafted names', () => {
    for (const name of ['', 'LIST_INCIDENTS', 'approve', 'execute', 'list_incidents ', 'evil', '__proto__']) {
      expect(isReadOnlyTool(name)).toBe(false);
    }
  });
});
