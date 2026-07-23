# Tasks: Edge Bridge (012)
- [x] T001 `libs/edge-bridge` scaffold (ESM lib, `node --test` target, `warroom` bin).
- [x] T002 EdgeBridgeClient over the feature-006 `edge/*` contract (join/heartbeat/contribute/leave/getBrief; injectable fetch).
- [x] T003 Narration mapping (narrateDoing + contributionFor) — tool call → doing + durable contribution.
- [x] T004 Minimal stdio MCP server (initialize/tools/list/tools/call, newline JSON-RPC) — pure handler.
- [x] T005 Incident MCP tools bound to the client; every call narrates (heartbeat + contribution).
- [x] T006 `warroom` CLI (serve/join/note/leave) — stdout kept clean for MCP; logs on stderr.
- [x] T007 node --test suite (client/narrate/mcp/tools) wired to the merge gate.
- [x] T008 README (seamless MCP-config setup for the teammate).
- [ ] T009 Live end-to-end against a running core-api (manual; needs dev:up + a session token).
