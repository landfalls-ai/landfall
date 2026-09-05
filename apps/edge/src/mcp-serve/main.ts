// main.ts — `landfall-edge mcp-serve`, the stdio MCP server the Full tier
// declares at `session/new` (`daemon/acp/mcp-servers.ts`, T168) and, until this
// feature, nothing served (research.md R2 item 3).
//
// ⚠️ PLACEHOLDER. T019 makes the ENTRY exist so the shim, the build and the
// bundle can address it; T031 replaces the body with the real
// `@modelcontextprotocol/sdk` stdio server over the daemon socket. Until then it
// says so once on stderr and exits 0 when the harness closes stdin — never a
// hang, never a fake tool list.
//
// ⚠️ A SIXTH BUILD ENTRY for the same class of reason `acp-agent` is a fourth:
// the HARNESS spawns it, per session, and it must start with the daemon absent.
// It imports no part of `daemon/main.ts`.
process.stderr.write('[landfall-edge mcp-serve] not implemented yet (T031); serving no tools\n');
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
process.stdin.on('close', () => process.exit(0));
