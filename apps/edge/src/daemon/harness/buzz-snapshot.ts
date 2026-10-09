// buzz-snapshot.ts — the one file Edge writes for a Buzz attach: its OWN
// import snapshot, never Buzz's (specs/20260914-090029-edge-desktop-parity,
// T095; contracts/buzz-one-action.md §1; spec US7, FR-031).
//
// ⚠️ NO IDENTITY, BY CONSTRUCTION. The snapshot carries the agent's name,
// persona, command and run settings and NOTHING that identifies or
// authenticates it: no `pubkey`, no `auth_tag`, no key, no relay, no team,
// no timestamps. Buzz mints the identity on import and keeps it in the
// Keychain; Landfall never holds a Nostr signing identity for a Buzz agent.
// `FORBIDDEN_SNAPSHOT_FIELDS` is the list, so a spec can assert the absence
// rather than trust this comment.
//
// ⚠️ EDGE'S DIRECTORY, 0600. `~/Library/Application Support/ai.landfalls.edge/
// buzz/landfall.agent.json` is user-owned and removed by the user-mode
// uninstall layer with the rest of that directory (T091). The persona is a
// few kilobytes of prose and not secret, but the file names the absolute
// command Buzz will run on this machine, so it is the user's alone to read.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { edgeAppSupportDir } from './managed-paths';

export const BUZZ_SNAPSHOT_FILENAME = 'landfall.agent.json';

/** Fields the snapshot must never carry (contract §1 "explicitly absent"). */
export const FORBIDDEN_SNAPSHOT_FIELDS: readonly string[] = [
  'pubkey',
  'auth_tag',
  'private_key',
  'relay_url',
  'team_id',
  'slug',
  'created_at',
  'updated_at',
  'runtime_pid',
  'backend_agent_id',
  'last_started_at',
];

export function buzzSnapshotPath(home?: string): string {
  return join(edgeAppSupportDir(home), 'buzz', BUZZ_SNAPSHOT_FILENAME);
}

export interface BuzzSnapshotInput {
  /** `resolvedAgentCommand()`: the absolute in-bundle shim on a DMG install. */
  agentCommand: string;
  agentArgs: readonly string[];
  systemPrompt: string;
  displayName: string;
  /** The landfall-buzz-pack commit the persona came from. */
  personaSourceVersion: string;
}

/** The snapshot, as data: exactly contract §1's fields, in its order. */
export function buildBuzzSnapshot(input: BuzzSnapshotInput): Record<string, unknown> {
  return {
    name: 'landfall',
    display_name: input.displayName,
    system_prompt: input.systemPrompt,
    acp_command: 'buzz-acp',
    agent_command: '',
    agent_command_override: input.agentCommand,
    agent_args: [...input.agentArgs],
    // Empty on purpose: Edge declares its MCP server on `session/new`, and a
    // second one from the form would shadow the `landfall` name.
    mcp_command: '',
    backend: { type: 'local' },
    respond_to: 'mentions',
    start_on_app_launch: true,
    auto_restart_on_config_change: true,
    persona_source_version: input.personaSourceVersion,
  };
}

/** Write the snapshot (0600 in a 0700 directory) and return its path. */
export function writeBuzzSnapshot(input: BuzzSnapshotInput, home?: string): string {
  const path = buzzSnapshotPath(home);
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(buildBuzzSnapshot(input), null, 2)}\n`, { mode: 0o600 });
  return path;
}

/** The one sentence the sheet shows while Buzz has the file (contract §2). */
export const BUZZ_IMPORT_INSTRUCTION = "In Buzz, import landfall.agent.json (it's selected in Finder), then Save.";
