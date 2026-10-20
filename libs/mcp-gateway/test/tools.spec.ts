// tools.spec.ts — the advertised capability catalog and THE WRITE GATE
// (feature 042, T011 + T069; SC-007, SC-008;
// contracts/mcp-capabilities.md invariants 1–3, 9).
import {
  ACK_TOOL,
  ALIAS_TOOLS,
  BRAIN_PROMPTS,
  CONNECTOR_INSTRUCTIONS,
  LOCAL_BRIDGE_WRITE_TOOLS,
  READ_TOOLS,
  catalogFor,
  isKnownTool,
  isReadOnlyTool,
  toolByName,
} from '../src/tools';

const READ_NAMES = [
  // 20260904-130050: the static widget catalog, first and incident-less.
  'describe_widget_types',
  'list_incidents',
  'get_incident_status',
  'get_investigation_summary',
  'read_shared_context',
  'get_manager_brief',
  'list_open_decisions',
  // specs/20261008-150000-edge-components (FR-10): one incident's room as a
  // card, for the MCP App. Read-only, named here as consciously as the rest.
  'get_room',
  // Feature 054 (Story 4): relevant org memory, read-only, deliberately added
  // to this exhaustive list rather than left to slip in unnoticed.
  'get_org_history',
  // Feature 081: closed-investigation history + the two org-wide memory reads.
  // Same rule — named here consciously, all read-only, never a write.
  'list_closed_incidents',
  'query_org_memory',
  'get_org_memory_summary',
  // 20260906-204144-data-source-sdk: the incident's source catalog and one
  // read against it. Read-only, incident-scoped sessions only.
  'get_signal_catalog',
  'query_signals',
  // specs/20261002-second-brain-vault: incident memory's pages. Four reads,
  // organization-wide grants only, named here as consciously as the rest.
  'brain_index',
  'brain_search',
  'brain_read',
  'brain_recent_changes',
];

/** Capabilities that take no `incident` argument — they are organization-level. */
const INCIDENT_LESS = new Set([
  'describe_widget_types',
  'list_incidents',
  'list_closed_incidents',
  'query_org_memory',
  'get_org_memory_summary',
  // 20260906-204144-data-source-sdk: pinned to the session's incident, so
  // they take no reference argument.
  'get_signal_catalog',
  'query_signals',
  // specs/20261002-second-brain-vault: organization-wide, named by page path.
  'brain_index',
  'brain_search',
  'brain_read',
  'brain_recent_changes',
]);

describe('the advertised catalog', () => {
  it('contains exactly the eighteen reads, no more, ever (invariant 1)', () => {
    expect(READ_TOOLS.map((t) => t.name)).toEqual(READ_NAMES);
    expect(READ_TOOLS).toHaveLength(18);
  });

  it('adds get_room as a read that names one incident and renders as the room frame (FR-10)', () => {
    const tool = toolByName('get_room')!;
    expect(tool.requiredScope).toBe('mcp:read');
    expect(tool.readOnly).toBe(true);
    expect(isReadOnlyTool('get_room')).toBe(true);
    expect(Object.keys(tool.inputSchema.properties)).toEqual(['incident']);
    expect(tool.uiResourceUri).toBe('ui://landfall/room.html');
    expect(tool.description).toContain('NOT established');
  });

  it('points exactly three tools at a frame, one frame each (FR-10)', () => {
    const framed = [...READ_TOOLS, ACK_TOOL, ...ALIAS_TOOLS].filter((t) => t.uiResourceUri).map((t) => [t.name, t.uiResourceUri]);
    expect(framed).toEqual([
      ['list_incidents', 'ui://landfall/incidents.html'],
      ['get_incident_status', 'ui://landfall/canvas.html'],
      ['get_room', 'ui://landfall/room.html'],
    ]);
  });

  it('adds the four incident memory reads as reads: read scope, read-only, no incident argument (specs/20261002-second-brain-vault)', () => {
    const brain = READ_TOOLS.filter((t) => t.name.startsWith('brain_'));
    expect(brain.map((t) => t.name)).toEqual(['brain_index', 'brain_search', 'brain_read', 'brain_recent_changes']);
    for (const tool of brain) {
      expect(tool.requiredScope).toBe('mcp:read');
      expect(tool.readOnly).toBe(true);
      expect(isReadOnlyTool(tool.name)).toBe(true);
      expect(isKnownTool(tool.name)).toBe(true);
      expect(tool.incidentScopedOnly).toBeUndefined();
      expect(tool.alias).toBeUndefined();
      expect(Object.keys(tool.inputSchema.properties)).not.toContain('incident');
      expect(tool.description.length).toBeGreaterThan(60);
    }
    expect(toolByName('brain_search')!.inputSchema).toMatchObject({ required: ['query'], properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } } });
    expect(toolByName('brain_read')!.inputSchema).toMatchObject({ required: ['path'], properties: { offset: { type: 'integer', minimum: 0 }, maxChars: { type: 'integer', minimum: 1000, maximum: 80000 } } });
    expect(toolByName('brain_recent_changes')!.inputSchema).toMatchObject({ properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } } });
    // No argument is required: a bare call answers with the overview.
    const index = toolByName('brain_index')!.inputSchema as { required?: string[]; properties: Record<string, unknown> };
    expect(index.required).toBeUndefined();
    expect(index.properties).toMatchObject({
      folder: { type: 'string', enum: ['lessons', 'resources', 'incidents', 'improvements', 'notes', 'views', 'maps', 'skills'] },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
      offset: { type: 'integer', minimum: 0 },
    });
  });

  it('says in the descriptions that a listing and a page come in parts, and how to get the next one', () => {
    for (const name of ['brain_index', 'brain_read'] as const) {
      const text = toolByName(name)!.description;
      expect(text).toContain('nextOffset');
      expect(text).toContain('offset');
    }
    expect(toolByName('brain_index')!.description).not.toContain('every page');
    expect(toolByName('brain_read')!.description).toContain('#^ev-5');
    expect(CONNECTOR_INSTRUCTIONS).toContain('nextOffset');
  });

  it('offers three of incident memory\'s skills as prompts, and tells a client how to use incident memory', () => {
    expect(BRAIN_PROMPTS).toEqual(['brain-query', 'brain-health', 'brain-review']);
    for (const word of ['brain_index', 'brain_search', 'brain_read', 'brain_recent_changes', 'Cite the page path', 'does not know']) {
      expect(CONNECTOR_INSTRUCTIONS).toContain(word);
    }
  });

  it('flags exactly the two signal tools incidentScopedOnly (20260906-204144-data-source-sdk)', () => {
    const flagged = [...READ_TOOLS, ACK_TOOL, ...ALIAS_TOOLS].filter((t) => t.incidentScopedOnly).map((t) => t.name);
    expect(flagged).toEqual(['get_signal_catalog', 'query_signals']);
    for (const name of flagged) expect(isReadOnlyTool(name)).toBe(true);
  });

  it('keeps feature 030\'s four names and their read-only character', () => {
    for (const name of [
      'list_incidents',
      'get_incident_status',
      'get_investigation_summary',
      'read_shared_context',
    ]) {
      expect(isKnownTool(name)).toBe(true);
      expect(isReadOnlyTool(name)).toBe(true);
    }
  });

  it('names an incident by its human-readable id, never by an id argument (FR-030)', () => {
    for (const tool of [...READ_TOOLS, ACK_TOOL]) {
      const props = Object.keys(tool.inputSchema.properties);
      expect(props).not.toContain('incidentId');
      if (!INCIDENT_LESS.has(tool.name)) expect(props).toContain('incident');
    }
  });

  it('declares a requiredScope on every capability (invariant 9)', () => {
    for (const tool of [...READ_TOOLS, ACK_TOOL, ...ALIAS_TOOLS]) {
      expect(['mcp:read', 'mcp:ack']).toContain(tool.requiredScope);
    }
  });

  it('carries a non-empty title on every capability, distinct from name (Connectors Directory requirement)', () => {
    for (const tool of [...READ_TOOLS, ACK_TOOL, ...ALIAS_TOOLS]) {
      expect(typeof tool.title).toBe('string');
      expect(tool.title.length).toBeGreaterThan(0);
      expect(tool.title).not.toBe(tool.name);
    }
  });

  it('rejects additional properties on every input schema', () => {
    for (const tool of [...READ_TOOLS, ACK_TOOL, ...ALIAS_TOOLS]) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }
  });
});

describe('THE WRITE GATE (SC-007)', () => {
  it.each(LOCAL_BRIDGE_WRITE_TOOLS)('refuses the local-bridge write capability %s by name', (name) => {
    expect(isKnownTool(name)).toBe(false);
    expect(isReadOnlyTool(name)).toBe(false);
    expect(toolByName(name)).toBeUndefined();
  });

  it.each(['', 'unknown_tool', '../../etc/passwd', 'get_manager_brief_v2', 'GET_MANAGER_BRIEF'])(
    'refuses the unknown name %s',
    (name) => {
      expect(isKnownTool(name)).toBe(false);
      expect(isReadOnlyTool(name)).toBe(false);
    },
  );

  it('marks acknowledge_incident as the ONE non-read-only capability', () => {
    expect(ACK_TOOL.readOnly).toBe(false);
    expect(isReadOnlyTool('acknowledge_incident')).toBe(false);
    expect(isKnownTool('acknowledge_incident')).toBe(true);
    const nonReadOnly = [...READ_TOOLS, ACK_TOOL, ...ALIAS_TOOLS].filter((t) => !t.readOnly);
    expect(nonReadOnly.map((t) => t.name)).toEqual(['acknowledge_incident']);
  });
});

describe('catalogFor — what one session is shown', () => {
  it('shows every read to a read-only grant, and NOT the write (FR-036)', () => {
    const names = catalogFor(['mcp:read']).map((t) => t.name);
    expect(names).toEqual(READ_NAMES);
    expect(names).not.toContain('acknowledge_incident');
  });

  it('shows acknowledge_incident IFF the grant carries mcp:ack (T069, SC-008)', () => {
    expect(catalogFor(['mcp:read', 'mcp:ack']).map((t) => t.name)).toContain('acknowledge_incident');
    expect(catalogFor(['mcp:read']).map((t) => t.name)).not.toContain('acknowledge_incident');
  });

  it('shows the ChatGPT aliases only behind the compatibility flag (research D14)', () => {
    expect(catalogFor(['mcp:read']).map((t) => t.name)).not.toContain('search');
    const compat = catalogFor(['mcp:read'], { chatgptCompat: true }).map((t) => t.name);
    expect(compat).toContain('search');
    expect(compat).toContain('fetch');
  });

  it('shows nothing at all to a grant with no scopes (default-deny)', () => {
    expect(catalogFor([])).toEqual([]);
  });
});

describe('FR-017 — the manager brief and the investigation summary are distinct surfaces', () => {
  const brief = toolByName('get_manager_brief');
  const summary = toolByName('get_investigation_summary');

  it('both exist and neither replaces the other', () => {
    expect(brief).toBeDefined();
    expect(summary).toBeDefined();
  });

  it('their descriptions differ and each names its audience — this is the whole runtime mechanism', () => {
    expect(brief!.description).not.toEqual(summary!.description);
    expect(brief!.description.toLowerCase()).toContain('manager');
    expect(summary!.description.toUpperCase()).toContain('ENGINEER-FACING');
    // The steer that makes an assistant asked a manager question pick the brief.
    expect(brief!.description).toContain('not debugging');
    expect(summary!.description).toContain('get_manager_brief');
  });
});

describe('FR-038 — the constraint on FUTURE change, recorded at the write gate (T072a)', () => {
  // FR-038 is not buildable behaviour: it says that any action added to this
  // connector later must be a PROPOSAL a human approves in the war room with a
  // dry-run preview, never a direct execution. There is nothing to execute
  // today, so the requirement is enforced by (a) a standing comment on
  // `isReadOnlyTool`, which is where a reviewer adding a capability will land,
  // and (b) this test, which fails the moment the gate widens.
  it('has EXACTLY ONE non-read-only capability, and it is acknowledgement', () => {
    const writes = [...READ_TOOLS, ACK_TOOL, ...ALIAS_TOOLS].filter((t) => !t.readOnly);
    expect(writes.map((t) => t.name)).toEqual(['acknowledge_incident']);
    // …and it requires its own scope, so it is off unless a human ticked it.
    expect(writes[0].requiredScope).toBe('mcp:ack');
  });

  it('records the constraint in the source, where a reviewer adding a capability will meet it', () => {
    // Deliberately asserted against the SOURCE: a comment is the only place a
    // constraint on future change can live, and a comment nobody is required to
    // read is not a control.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const src = require('node:fs').readFileSync(
      require('node:path').join(__dirname, '..', 'src', 'tools.ts'),
      'utf8',
    ) as string;
    expect(src).toContain('FR-038');
    expect(src).toMatch(/PROPOSAL that a human approves inside the war room/);
    expect(src).toContain('dry-run preview');
  });

  it('advertises no capability whose description implies it can act', () => {
    for (const tool of [...READ_TOOLS, ACK_TOOL, ...ALIAS_TOOLS]) {
      expect(tool.description).not.toMatch(/\b(approve|execute|run|page|deploy|rollback)\s+(a|the|this)\b/i);
    }
  });
});
