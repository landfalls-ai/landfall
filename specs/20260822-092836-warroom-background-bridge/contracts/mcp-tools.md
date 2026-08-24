# Contract: MCP tool surface after the bridge

Today's surface is **15 tools**, verified by reading the registrations in
`internal/tools/tools.go` at v0.6.2:

```
contest_claim  corroborate_claim  flag_context  get_brief  get_updates
join_war_room  note  post_finding  post_widget  propose_action
read_timeline  record_activity  search_context  stage_claim  upload_artifact
```

`specs/20260822-golang-cli-rewrite/contracts/mcp-tools.md` pins that surface. This contract
changes it **only** where `spec.md` deliberately decided to.

---

## After

### Added — `share_with_room`

The one fire-and-forget publish verb (FR-001).

```jsonc
{
  "name": "share_with_room",
  "description": "Share something you found with the war room. Returns immediately — the room is updated in the background; you do not need to wait, classify, or follow up.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "text":  { "type": "string", "description": "What you found, in your own words." },
      "refs":  { "type": "array", "items": { "type": "string" },
                 "description": "Optional local references: file paths, commit SHAs, timeline sequence numbers." }
    },
    "required": ["text"]
  }
}
```

**Return** — one short line, no room content (FR-002):

```
shared — the room will have this shortly.
```

**Contract obligations:**

- MUST NOT perform network I/O before returning (FR-001). It writes the spool entry, fsyncs,
  and returns.
- MUST NOT carry back digests, vote requests, **or divergence nudges** (FR-002 — all three
  tiers from `internal/tools/wrapper.go:83-107, :141-152`).
- MUST return an idempotency-keyed accept, so a retry by the agent is not a double publish.
- On spool-full (FR-012), MUST say so plainly rather than silently dropping:
  `shared — note: the outbound queue is full, N items dropped.`

### Retained on the main agent

| Tool | Why it stays |
|---|---|
| `join_war_room` | Session control. The server's own connect instructions name it by tool name (`apps/core-api/src/edge/edge-share.service.ts` `instructionBlock()`); removing it breaks the entire connect UX. |
| `propose_action` | **D2.** A remediation proposal enters the human approval workflow. The classifier MUST NOT be able to infer one from free text. |
| `upload_artifact` | **D3.** Carries bytes plus a client-side 5 MiB + MIME-allow-list precheck (`internal/tools/tools.go:26-43, :374-429`); its endpoint appends its own `artifact.shared` event. |
| `get_brief`, `get_updates`, `read_timeline`, `search_context` | **D4.** Agent-initiated *pull*. The interruption FR-002 removes is unrequested *push*, not reading. An agent that wants the room can still ask. |

### Removed from the main agent → moved to the worker

| Tool | Now |
|---|---|
| `post_finding`, `note`, `post_widget` | The worker emits these after classification (FR-003). `share_with_room` replaces all three on the agent's surface. |
| `stage_claim`, `corroborate_claim`, `contest_claim`, `flag_context` | Worker-only (FR-006), for content **it** published. |
| `record_activity` | Moves to the worker, which **must** then own the descriptive activity lane — this is real work, not a free removal. The existing 15s `beat()` (`internal/cli/serve.go:180-193`) keeps the tile *alive*, so presence never goes dark; what it does **not** provide is the per-action descriptive line. If the worker does not narrate its own publishes, the room sees a live-but-mute participant. See `contracts/worker.md` § Activity lane. |

**Net: 15 tools today + 1 new = 16, split 8 / 8.**

- **Main agent (8):** `share_with_room`, `join_war_room`, `propose_action`, `upload_artifact`,
  `get_brief`, `get_updates`, `read_timeline`, `search_context`
- **Worker-only (8):** `post_finding`, `note`, `post_widget`, `stage_claim`,
  `corroborate_claim`, `contest_claim`, `flag_context`, `record_activity`

The agent's *publish* surface goes from 8 verbs to 3 (`share_with_room` + the two deliberate
exceptions D2/D3), which is the reduction FR-001 asks for. Its *read* surface is unchanged (D4).

---

## Delivery under D8 — the channels stay open

**This section was rewritten.** It previously specified suppressing all three piggyback tiers.
The §4.5 review rejected that: the tiers all drain one queue, and the wrapper's in-band drain is
what keeps the prompt and Stop tiers quiet (`internal/hooks/userpromptsubmit.go:25-30`).
Suppressing it would have moved the interruptions rather than removed them.

| Tier | Where | Disposition |
|---|---|---|
| appended context digest | `wrapper.go:83, :98-100` (`flushPending`) | **KEPT, drains as today.** Its *content* narrows to `addressed` only. |
| prepended vote request | `wrapper.go:89, :105-107` | **KEPT** — a vote awaited on the responder's own claim is `addressed` by definition. |
| prepended divergence nudge | `wrapper.go:91-94, :101-103, :141-152` | **KEPT** for the responder's own reasoning; the worker answers divergence on content *it* published (FR-006). |
| presence heartbeat | `wrapper.go:53-55` | kept |
| durable contribution | `wrapper.go:59-71` | kept |

**Nothing in `wrapper.go` is suppressed.** The change is upstream of it: the worker consumes
`substantive` items so they never sit in the queue for `flushPending` to render, and the server
already drops `routine` (`libs/context-frame/src/delta.ts:104-111`). What survives to the agent
is the `addressed` tier, which is what it should have been carrying all along.

This makes the CLI-side change **much smaller** than the rejected design: no wrapper surgery, no
per-path flag, no risk of a missed tier.

**Test obligation (SC-006):** measure **end-to-end interruptions across all channels** (tool
results, prompt-tier `additionalContext`, Stop blocks) with the room busy — not per-channel. The
rejected design would have scored perfectly per-channel while making the real number worse.
Assert on the *rendered result string*, not internal state: the T058 failure in the CLI rewrite
is exactly what happens when tests only exercise injected seams and never the production path.

---

## Instructions rewrite

`EdgeAgentInstructions` (`internal/tools/tools.go:45-80`) currently asks the agent to keep a
`get_updates` cadence, choose a publish verb, participate in vetting, and apply data
minimization. Under this feature all four move to the worker, so the text must be rewritten
or it will keep imposing the very burden the feature removes.

The "never mid-turn, unprompted / There is no push into an in-progress turn" paragraph
(`tools.go:72-76`) becomes **strictly more true** and should stay.
