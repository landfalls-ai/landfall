// tools.ts — the COMPLETE remote read-only tool catalog (feature 030). This is
// the entire advertised surface of the hosted MCP gateway: exactly four read
// tools, no write/state-change tool. The local stdio bridge's write + presence
// tools (post_finding, note, post_widget, upload_artifact, propose_action,
// record_activity, join_war_room) are deliberately absent and unreachable
// (FR-006/FR-007, SC-003). `isReadOnlyTool` is the single gate the dispatcher
// consults before ever touching a reader.

import type { ReadTool, ReadToolName } from './types';

/** The four (and only four) read-only tools advertised over the remote gateway. */
export const READ_ONLY_TOOLS: readonly ReadTool[] = [
  {
    name: 'list_incidents',
    description: 'List currently-ongoing incidents you are authorized to see (read-only).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_incident_status',
    description: 'Get the current status/phase of one incident (read-only).',
    inputSchema: {
      type: 'object',
      properties: { incidentId: { type: 'string' } },
      required: ['incidentId'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_investigation_summary',
    description: 'Get the current investigation summary / latest status of one incident (read-only).',
    inputSchema: {
      type: 'object',
      properties: { incidentId: { type: 'string' } },
      required: ['incidentId'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_shared_context',
    description:
      'Read the shared investigation context: recent timeline, findings, current hypothesis, ' +
      'and proposed (propose-only) fixes (read-only).',
    inputSchema: {
      type: 'object',
      properties: {
        incidentId: { type: 'string' },
        sinceSeq: { type: 'string', description: 'Optional numeric cursor; only events with a higher seq are returned.' },
      },
      required: ['incidentId'],
      additionalProperties: false,
    },
  },
] as const;

/** The exact set of advertised names, for O(1) membership checks. */
const READ_ONLY_NAMES: ReadonlySet<string> = new Set(READ_ONLY_TOOLS.map((t) => t.name));

/**
 * True ONLY for the four read tools; false for every write/presence tool and
 * every unknown name. This is the read-only gate — the dispatcher rejects any
 * name for which this returns false BEFORE touching a reader (proves no write
 * path is reachable, SC-003).
 */
export function isReadOnlyTool(name: string): name is ReadToolName {
  return READ_ONLY_NAMES.has(name);
}
