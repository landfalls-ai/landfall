// mcp-servers.ts — zero-config tool wiring (Landfall Edge T168;
// `contracts/acp-extension.md` §6, spec Appendix A1, FR-036).
//
// ⚠️ THIS IS HOW A1'S "ZERO-CONFIG TOOL WIRING" ACTUALLY HAPPENS, AND IT IS THE
// ONE PLACE FR-036 IS SATISFIED BY CONSTRUCTION RATHER THAN BY PROMISE. The
// Default tier registers a hook in the investigator's own settings file, which
// is why FR-036 had to be QUALIFIED and why the change journal (T131/T133)
// exists at all. The Full tier writes NOTHING to disk: Landfall's tool server is
// declared in the `mcpServers` array passed on `session/new`, so the tools exist
// for the duration of that session and vanish with it. Nothing to journal,
// nothing to reverse, nothing that can be left behind by a crash.
//
// ⚠️ THE INVESTIGATOR'S OWN SERVERS ARE FORWARDED UNCHANGED, BY REFERENCE, AND
// NEVER REMOVED OR REWRITTEN (§6, FR-036). The failure this prevents is not
// hypothetical: an editor passes the servers its user configured, and a proxy
// that "normalized" or deduped them would silently disable a tool the
// investigator depends on, DURING an incident, with the proxy as the only
// difference from yesterday. So this function appends and does not map.
//
// ⚠️ AND LANDFALL'S SERVER IS APPENDED, NOT PREPENDED. Order in this array is
// the order an agent enumerates servers in; putting Landfall first would push
// the investigator's own tooling down every listing for no benefit. Ours is the
// addition, so ours goes last.
import type { McpServer } from '@agentclientprotocol/sdk';

/**
 * The name Landfall's tool server appears under, in the agent's tool listing.
 *
 * Stable and distinctive: an agent that already has a `landfall` server from
 * the CLI's Minimum-tier registration (FR-032) must not have it shadowed or
 * merged. Two servers with the same name is an ambiguity the agent resolves
 * however it likes; two DIFFERENT names is two servers, which is the truth.
 */
export const LANDFALL_MCP_SERVER_NAME = 'landfall-edge';

export interface LandfallMcpServerInput {
  /** Absolute path to the Edge daemon binary that serves the MCP surface. */
  command: string;
  /** The incident this session is bound to. Passed as an argument rather than
   * read from a config file so the server cannot outlive or drift from the
   * session that declared it. */
  incidentId: string;
  slug: string;
  /** The Unix socket the tool server reaches the running daemon through — the
   * SAME path the panel uses (`ipc/socket-path.ts`), because there is exactly
   * one daemon per workspace and exactly one mirror. */
  socketPath: string;
}

/**
 * Landfall's own MCP server declaration.
 *
 * ⚠️ NO CREDENTIAL CROSSES THIS BOUNDARY. `env` carries the socket path, the
 * slug and the incident id — addressing, not authority. The daemon owns the
 * edge session and hands it to nothing (`ipc/protocol.ts`'s `FORBIDDEN_VERBS`);
 * a subprocess declared here authenticates by being able to open a `0600`
 * socket in a `0700` directory, exactly as the panel does. A token in `env`
 * would be a token in the process table of every child the harness spawns.
 */
export function landfallMcpServer(input: LandfallMcpServerInput): McpServer {
  return {
    name: LANDFALL_MCP_SERVER_NAME,
    command: input.command,
    args: ['mcp-serve'],
    env: [
      { name: 'LANDFALL_EDGE_SOCKET', value: input.socketPath },
      { name: 'LANDFALL_EDGE_SLUG', value: input.slug },
      { name: 'LANDFALL_EDGE_INCIDENT_ID', value: input.incidentId },
    ],
  };
}

/**
 * Declare Landfall's server alongside whatever the editor already asked for.
 *
 * Total and non-throwing: a `session/new` that arrives with no `mcpServers`
 * array at all still gets Landfall's, and a malformed one is passed through
 * untouched with Landfall's appended — this is a proxy, and rejecting an
 * editor's request because Landfall did not like its shape would break a
 * session Landfall was supposed to be transparent to.
 */
export function withLandfallMcpServer(
  declared: readonly McpServer[] | undefined,
  landfall: McpServer,
): McpServer[] {
  const existing = Array.isArray(declared) ? [...declared] : [];
  // Idempotent: a `session/load` replaying a session Edge already decorated
  // must not end up with two identical servers.
  if (existing.some((server) => server?.name === landfall.name)) return existing;
  return [...existing, landfall];
}
