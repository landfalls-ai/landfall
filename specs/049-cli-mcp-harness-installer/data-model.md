# Data Model: CLI-Driven MCP Harness Installer

No database, no timeline events, no migration — this feature reads/writes files on the local
machine only. "Entities" here are in-process shapes the installer passes between its detection,
selection, and adapter steps.

## HarnessDescriptor (static, one per supported harness)

| Field | Type | Notes |
|---|---|---|
| `id` | string | stable slug: `claude-code`, `cursor`, `vscode`, `codex`, `claude-desktop`, `windsurf` |
| `displayName` | string | shown in the selection prompt and the report, e.g. "Claude Code" |
| `detect()` | `() => Promise<boolean>` | probes PATH/app-bundle/config-dir per R1; never throws — a probe error is "not detected" |
| `install()` | `(opts) => Promise<AdapterOutcome>` | idempotent; performs the CLI-shell-out or JSON-merge per R1/R2 |
| `uninstall()` | `() => Promise<AdapterOutcome>` | removes only a matching, self-recognized entry per R2 |

Six fixed instances, defined in code — not user data, no persistence.

## AdapterOutcome (returned by every `install()`/`uninstall()` call)

| Field | Type | Values / notes |
|---|---|---|
| `harnessId` | string | matches `HarnessDescriptor.id` |
| `status` | enum | `not-detected` \| `configured` \| `already-installed` \| `skipped` \| `conflict` \| `failed` \| `not-installed` (uninstall-only) \| `left-in-place` (uninstall-only, R2) |
| `detail` | string? | human-readable reason, populated for `conflict` / `failed` / `left-in-place` |
| `configPath` | string? | absolute path of the file touched or inspected, shown in the report (FR-008, SC-004) |

This is the sole shape rendered by the Installation Report described in the spec's Key Entities —
there is no separate persisted "report" object; it's assembled in memory per run and printed.

## LandfallRegistrationEntry (the value written into a harness's own config)

Conceptually one shape, expressed in each harness's native format:

```json
{ "command": "landfall", "args": ["serve"] }
```

- Claude Code additionally wants `"type": "stdio"` (its schema requires it).
- VS Code nests it under `servers.landfall` (not `mcpServers.landfall`) with no `type` needed for
  stdio.
- Codex expresses it as a TOML table `[mcp_servers.landfall]` with `command`/`args` keys, produced
  by its own `codex mcp add` rather than written by us directly (R1).

There is exactly one canonical value (`command: "landfall", args: ["serve"]`); every adapter's job
is projecting that same value into its harness's native shape and key path, and recognizing that
same value on read-back for idempotency/conflict/uninstall checks (R2).

## State transitions (per harness, per run)

```
not-detected ──(harness absent)──────────────────────────────▶ (terminal, reported)
     │
     ▼ (harness present)
 detected ──(user does not select)───────────────────────────▶ skipped (terminal)
     │
     ▼ (user selects)
 install() ──(no existing entry)─────────────────────────────▶ configured (terminal)
     │
     ├──(existing entry, matches ours exactly)────────────────▶ already-installed (terminal)
     │
     ├──(existing entry, differs from ours)───────────────────▶ conflict (terminal, untouched)
     │
     └──(write fails: permissions / unparseable file)──────────▶ failed (terminal, untouched)
```

Uninstall mirrors this: `not-installed` (no entry to remove) / removed (implicit success) /
`left-in-place` (entry present but modified since install) / `failed`.

No transition writes anything on a `failed`, `conflict`, `already-installed`, `not-detected`, or
`skipped` outcome — only the single `configured` transition and the single "removed" transition
touch disk, which is what makes SC-003 (unrelated settings untouched) and SC-002 (no duplicate
entries) checkable by simple before/after diffing in tests.
