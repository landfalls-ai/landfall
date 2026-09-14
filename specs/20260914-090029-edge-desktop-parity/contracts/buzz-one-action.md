# Contract: Buzz attach in one owner action

**Feature**: `specs/20260914-090029-edge-desktop-parity` | research R12
**Supersedes** the paste-values step of `specs/20260905-104436-buzz-acp-integration/contracts/edge-buzz-attach.md` §4; everything else there (custody, read-only verification, detach) stands.

## 1. What Edge writes (its own file, never Buzz's)

Path: `~/Library/Application Support/ai.landfalls.edge/buzz/landfall.agent.json` (mode 0600, user-owned).

Fields, matching the shape observed in Buzz 0.5.23's `managed-agents.json` (schema union recorded
in the 2026-09-14 review; values here are Landfall's):

```json
{
  "name": "landfall",
  "display_name": "Landfall",
  "system_prompt": "<BUZZ_PERSONA_PROMPT from external/landfall-buzz-pack>",
  "acp_command": "buzz-acp",
  "agent_command": "",
  "agent_command_override": "<resolvedAgentCommand()>",
  "agent_args": ["acp"],
  "mcp_command": "",
  "backend": { "type": "local" },
  "respond_to": "mentions",
  "start_on_app_launch": true,
  "auto_restart_on_config_change": true,
  "persona_source_version": "<landfall-buzz-pack commit>"
}
```

Explicitly absent: `pubkey`, `auth_tag`, `private_key`, `relay_url`, `team_id`, `slug`,
`created_at`/`updated_at`, runtime fields — identity and ownership are Buzz's to mint on import
(this spec's FR-031; the prior Buzz spec's FR-012 custody rule, unchanged). `mcp_command` stays
empty because Edge declares its MCP server on `session/new`.

**No channel field, and `channelId` is no longer required.** `attachHost` today requires
`channelId` (`main.ts:1290`, `:1323`) because `draft-create` needed one, and `listChannels()` could
never list any without a Nostr key (`buzz-host.ts:268-272`). The snapshot carries no channel; the
owner adds the agent to a channel in Buzz at import/save time. `attach { host: 'buzz' }` takes no
`channelId`; the `attach_hosts.channel_id` column stays nullable and is filled only if Buzz's own
file later reports one.

## 2. The flow (daemon `attach { host: 'buzz' }`)

| Step | Daemon | Panel shows |
|---|---|---|
| 0 | `detectBuzz()` unchanged; not installed ⇒ `rejected-locally` with `obtainFrom` | tile: "Not installed — get Buzz Desktop from Block" |
| 1 | already verified (`readManagedAgents().find(runsLandfallEdge)`) ⇒ `verified` | tile: attached chip |
| 2 | write the snapshot (§1); `open -R <file>` then `open -a Buzz` | sheet: **one sentence** — "In Buzz, import `landfall.agent.json` (it's selected in Finder), then Save." with a Show file button |
| 3 | start the existing 2 s read-only poll of `managed-agents.json` through the allow-list parser; `pending` | sheet: "Waiting for Buzz…" |
| 4 | an entry matches `runsLandfallEdge` ⇒ record `attach_hosts`, `verified` | tile: attached chip; sheet closes |
| – | poll timeout (existing `HOST_ATTACH_POLL_TIMEOUT_MS`) ⇒ stays `pending`, instruction stays | nothing reverts silently |

`draftCreate()` and `BUZZ_PASTE_VALUES`'s paste UI are removed; `buzzPasteValues()` remains only
to fill `agent_command_override` in §1 (`resolvedAgentCommand()`).

## 3. Detach (unchanged)

`detach { host: 'buzz' }` removes the `attach_hosts` row and returns `ownerStep:
"buzz agents archive <pubkey>"`; Edge never edits Buzz's files or Keychain.

## 4. What is verified live before this ships (the T041 the prior feature never ran)

1. Buzz Desktop's snapshot importer accepts §1's file (no `pubkey`) and mints a Keychain-held
   identity for it.
2. `agent_command_override` and `agent_args` survive import unchanged.
3. Buzz spawns `landfall-edge acp` through the absolute in-bundle path on a DMG install.

If (1) fails, the fallback is the prior contract's paste step, presented inside the sheet with
copy buttons — recorded as a deviation in the plan, never left as a silent regression. The
request for a `--command` flag on `buzz agents draft-create` is filed with Block regardless.

## 5. Stale text corrected in the same change

- `buzz-host.ts:18-24` and the Buzz spec's research line 32: `managed-agents.json` no longer holds
  the private key on 0.5.23 (Keychain-backed); the allow-list parser stays.
- `draftCreate` (`buzz-host.ts:235-264`) is removed. Its own comment only says "UNVERIFIED AGAINST
  A LIVE DESKTOP FORM"; the reason it goes is external to the repo and recorded in `research.md`
  R12: the real `buzz` 0.5.23 CLI refuses `draft-create` without `BUZZ_PRIVATE_KEY` (exit 3,
  `auth_error`) and drafts additionally need `BUZZ_AUTH_TAG`; Edge supplies neither and must not
  (FR-031), so the call could never succeed on a responder's machine. `listChannels()`
  (`:268-272`) already documents the same dependency and is removed with it.
- `apps/docs/src/pages/integrations/Buzz.tsx` and `/edge`: the one-action flow with screenshots.
