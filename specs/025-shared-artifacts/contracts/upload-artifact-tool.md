# Contract: `upload_artifact` MCP tool (libs/edge-bridge)

A new incident-scoped tool on the `landfall` MCP bridge, added to `buildBridgeTools()` in
`libs/edge-bridge/src/tools.mjs` alongside `post_finding` / `post_widget` / `propose_action`. It lets a
participant's local coding agent share a locally-created file into the war room. Like every bridge tool it is
`narrated` (a presence heartbeat + a timeline narration) and routes through `EdgeBridgeClient` with the
incident-scoped edge session token — the agent never handles ids/tokens by hand.

## Tool definition (as served via `tools/list`)

```jsonc
{
  "name": "upload_artifact",
  "description": "Share a locally-created file (HTML report, chart image, PDF, CSV/text) into the war room so every participant can open it. Collaboration content only — it is displayed safely, never executed. Provide a local file path OR inline content.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "path":        { "type": "string", "description": "Local file path to read and upload." },
      "content":     { "type": "string", "description": "Inline text content (alternative to path, e.g. generated HTML)." },
      "filename":    { "type": "string", "description": "Display name shown in the room (required when using `content`)." },
      "contentType": { "type": "string", "description": "MIME type; inferred from the extension when omitted." }
    },
    "required": []
  }
}
```

At least one of `path` / `content` MUST be provided (the handler errors clearly otherwise). The tool:

1. Reads the bytes (from `path`) or encodes `content`; infers `contentType` from the extension if omitted.
2. **Client-side pre-check** against the same policy (size cap + allowlist) for a fast local error — the
   **server remains the source of truth** (US3 / FR-005).
3. Calls `client.uploadArtifact(filename, contentType, dataBase64)` → `POST …/artifacts`.
4. Returns a concise confirmation: `Shared "<filename>" (<type>, <size>) — visible to the room.` On rejection
   it returns the server's clear reason (oversized / disallowed type) and shares nothing.

## Narration (`libs/edge-bridge/src/narrate.mjs`)

- `narrateDoing('upload_artifact', a)` → `sharing an artifact: "<filename>"`.
- `contributionFor('upload_artifact', …)` → **`null`**: the upload endpoint itself appends the durable
  `artifact.shared` event, so the generic contribution path MUST NOT double-post. (The heartbeat still
  narrates presence.)

## Operating-guidance note (`EDGE_AGENT_INSTRUCTIONS`)

Add one line: *"Use upload_artifact to share a file you produced (report, chart, PDF, CSV) — it is shown
safely to the room and never executed. Keep source code and secrets local unless the user chooses to share."*

## Client method (`libs/edge-bridge/src/client.mjs`)

```js
/** Share a locally-created artifact into the incident (feature 025). Bytes are base64. */
uploadArtifact(filename, contentType, dataBase64) {
  return this.#post('/artifacts', { filename, contentType, dataBase64 });
}
```

Reuses the existing `#post` (incident-scoped base URL + bearer). The bridge stays dependency-free (base64 via
Node's `Buffer`; no multipart library).
