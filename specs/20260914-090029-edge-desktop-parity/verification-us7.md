# US7 live check — Buzz takes one action, not a form

**Date**: 2026-09-14 · **Build**: commit `c40c8787`, packaged DMG installed to `/Applications`,
Buzz Desktop 0.5.23 (`/Applications/Buzz.app`, `buzz-desktop` running), driven from CDP and the
shell. Signed out of Landfall (Attach is machine-level).

| quickstart §7 step | Result |
|---|---|
| 1. Attach → Buzz tile → Attach (no channel is asked for). Finder reveals `landfall.agent.json`, Buzz comes to the front, the sheet shows one sentence | ✅ mostly. The sheet before the click has exactly one button (`Attach through Buzz Desktop`) and no input or select. After the click: `~/Library/Application Support/ai.landfalls.edge/buzz/landfall.agent.json` exists, `-rw-------`, 3947 bytes, exactly the contract's thirteen fields in order (`name, display_name, system_prompt, acp_command, agent_command, agent_command_override, agent_args, mcp_command, backend, respond_to, start_on_app_launch, auto_restart_on_config_change, persona_source_version`), `agent_args ["acp"]`, `persona_source_version fe82098f9f68`, the full persona (3473 chars), no `pubkey`/`auth_tag`/key/relay. Finder has a window on that folder with the file selected (`Finder`'s selection is the snapshot). `hosts` reports `{state: 'pending'}` with the instruction and the path; the sheet shows `waiting for Buzz`, the sentence, the path, `Show file` and `Detach`. Screenshots `t100-buzz-sheet-before.png`, `t100-buzz-sheet-pending.png`. **Caveat**: neither the daemon's `open -a Buzz` nor a manual `open -a Buzz` from the shell brought Buzz in front of the remote-controlled Chrome window in this session (Buzz was already running); macOS decides focus, and the sentence does not promise it. `agent_command_override` is the bare `landfall-edge` here because `/usr/local/bin/landfall-edge` exists from an earlier `.pkg` install (PATH wins, `resolvedAgentCommand`); on a DMG-only machine it is the absolute in-bundle shim, asserted by `us7-buzz-attach.spec.ts`. |
| 2. In Buzz: import the file, pick the channel, Save. Within 10 s the tile shows attached; record whether Buzz accepted a file with no `pubkey` and whether `agent_command_override` survived | ⚠️ **Not done: this is a GUI action in Buzz Desktop and the operator was not at the machine.** The snapshot is in place and the attempt is left `pending` for the operator to complete. Contract §4's three questions (importer accepts a `pubkey`-less file and mints identity; `agent_command_override`/`agent_args` survive; Buzz spawns the in-bundle path) are therefore still open, exactly as they were after the prior feature (its T041). If (1) fails, the recorded fallback is the paste step inside the sheet with copy buttons; nothing in this build presents it yet. |
| 3. Detach: the sheet names `buzz agents archive <pubkey>`; Buzz's files are untouched | ✅ structurally (`us7-buzz-attach.spec.ts`: detach returns the owner step, Buzz's file is never written). Live: `managed-agents.json`'s mtime is unchanged across the attach; no verified record exists to detach from yet. |
| 4. Buzz not installed: the tile says so with where to get it | ✅ by `components` (`buzz-desktop … Not installed — get it from Buzz`, `https://buzz.app`) and the daemon's refusal text (`Buzz Desktop is not installed — get it from Buzz (https://buzz.app)`); Buzz is installed here so the tile read `Found`. |

## Upstream request (T101)

The one-action flow exists because `buzz agents draft-create` cannot be driven by a process
that holds no Nostr key. The request to Block, for `block/buzz`, drafted below; **not filed yet**
(a public issue under the `jhonny-landfalls` identity is an outward-facing action, so it waits
for the operator's go-ahead):

> **Title**: `buzz agents draft-create`: let a keyless helper prefill the agent command (`--command`/`--args`)
>
> Landfall Edge (a macOS daemon) registers itself as a Buzz agent. Today `buzz agents
> draft-create` exits 3 (`auth_error`) without `BUZZ_PRIVATE_KEY`, and drafts also need
> `BUZZ_AUTH_TAG`; a helper that deliberately holds no Nostr identity (the owner's key stays in
> Buzz's Keychain) cannot use it, so we fall back to writing a `managed-agents.json`-shaped
> snapshot and asking the owner to import it. Two asks: (1) accept `--command <path> --args
> <json>` on `draft-create` so the prefilled form carries `agent_command_override`/`agent_args`;
> (2) allow `draft-create`/`draft-update` without a signing key when the form is owner-reviewed
> anyway (the owner signs on Save). Observed on Buzz Desktop 0.5.23 (`buzz` CLI in the bundle).
