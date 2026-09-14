// buzz-host.ts — Buzz Desktop as an ATTACH HOST for the Full tier (feature
// 20260905-104436-buzz-acp-integration, T034/T037; contracts/edge-buzz-attach.md
// §4; spec FR-005, FR-006, FR-010, FR-012).
//
// ⚠️ A HOST, NOT A HARNESS. Buzz Desktop runs `buzz-acp`, an ACP CLIENT that
// spawns whatever `agent_command_override` names — the role the investigator's
// EDITOR plays in `contracts/acp-extension.md` §0 Correction 1. The harness Edge
// fronts is still claude-code. So this file is not a ninth `HarnessDescriptor`
// row; it describes the one third party that can spawn `landfall-edge acp`.
//
// ⚠️ EDGE WRITES NOTHING INTO BUZZ. Registration goes through Buzz's own
// owner-reviewed flow (`buzz agents draft-create` opens a prefilled form in
// Desktop and the OWNER saves it), the two values Edge cannot prefill are shown
// for the owner to paste, and verification is a READ of the file Desktop writes.
// There is therefore nothing to journal: FR-036's "zero-config" holds by
// construction for this tier, the same way it does for the MCP declaration.
//
// ⚠️ THE ONE FILE READ IS PARSED AS AN ALLOW-LIST. Desktop's
// `managed-agents.json` carries each managed agent's owner attestation beside
// its public key and command. On Buzz 0.5.23 the agent's SIGNING KEY is held
// in the macOS Keychain rather than in this file (corrected 2026-09-14,
// specs/20260914-090029-edge-desktop-parity T015; earlier releases wrote it
// here, which is why the rule exists), and the rule stays as written for
// whatever a later release adds: FR-012 (as reworded by the plan) permits
// reading the file only to learn the public key and the command, and requires
// everything else discarded AT PARSE TIME — so `readManagedAgents` maps each
// entry to four named fields and returns those. No field it did not name can
// leave this function, whatever Desktop adds.
//
// ── TESTABILITY SEAMS ──────────────────────────────────────────────────────
// The same two `discover.ts` ported from `platform.go`: `HOME` redirects the
// Application Support path, `LANDFALL_TEST_APP_ROOT` replaces `/Applications`.
// Both re-read per call. A third, `LANDFALL_TEST_BUZZ_BIN`, names a stand-in for
// the `buzz` CLI so the draft-create argv can be asserted without Buzz. A
// fourth, `LANDFALL_TEST_RESOURCES_ROOT`, stands in for the running bundle's
// `Contents/Resources` (`resolvedAgentCommand` below).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { appBundleCandidates, homeDir, isOnPath } from './discover';

/** The host id, the string `attach {host}` and `attach_hosts.host_id` carry. */
export const BUZZ_HOST_ID = 'buzz';
export const BUZZ_DISPLAY_NAME = 'Buzz Desktop';

/** What the OWNER types into Buzz's create-agent form. `mcpCommand` is empty
 * on purpose: Edge declares its own MCP server on `session/new` (T168), and a
 * second one from the form would shadow the `landfall` name.
 *
 * `agentCommand` here is the FALLBACK/documented value, not necessarily what
 * gets shown — see {@link buzzPasteValues}. It stays a bare literal because
 * every existing test asserts against it directly and it is still exactly
 * right on a machine where the shim genuinely is on `PATH`. */
export const BUZZ_PASTE_VALUES = {
  agentCommand: 'landfall-edge',
  agentArgs: ['acp'],
  mcpCommand: '',
} as const;

/**
 * The command to hand the owner, resolved against what this machine can
 * actually run rather than assumed.
 *
 * ⚠️ THE BARE `landfall-edge` NAME ONLY WORKS WHEN SOMETHING PUT IT ON
 * `PATH`. The `.pkg`/MDM install does, via `postinstall.sh`'s
 * `/usr/local/bin/landfall-edge` symlink. A DMG install has no postinstall
 * script (electron-builder.yml's own header) and `self-register.ts`
 * deliberately does not attempt that symlink itself: `/usr/local/bin` is
 * root-owned on a stock macOS install (verified: `root:wheel`, mode `755`,
 * no group-write even for an admin user) and an unprivileged panel process
 * cannot create anything there. Silently handing the owner a command that
 * will not resolve would make Buzz attach fail with no visible reason.
 *
 * So: prefer the bare name when it is genuinely on `PATH` (`isOnPath`, the
 * same primitive every other harness probe in `discover.ts` uses); otherwise
 * fall back to the absolute path of the `landfall-edge.sh` shim inside THE
 * BUNDLE THIS DAEMON IS RUNNING FROM (`extraResources` in electron-builder.yml
 * puts it at `Contents/Resources/landfall-edge.sh`, unconditionally, on
 * every install shape). That needs no elevation and no `PATH` at all — Buzz
 * Desktop spawns whatever `agent_command_override` names, absolute or not.
 *
 * "The bundle this daemon is running from" is `process.resourcesPath`, which
 * Electron defines even under `ELECTRON_RUN_AS_NODE`
 * (specs/20260914-090029-edge-desktop-parity, T011; research R9). It used to
 * be `appBundleCandidates('Landfall Edge')[0]`, a hardcoded
 * `/Applications/Landfall Edge.app`, which handed Buzz a path that did not
 * exist on a `~/Applications` install or a renamed bundle. Re-read on every
 * call, never cached: the two probes below are cheap (`isOnPath`) or a single
 * `existsSync`, and a shim installed by a later `.pkg` update on top of a
 * DMG install must be picked up without a restart.
 */
export function resolvedAgentCommand(): string {
  if (isOnPath('landfall-edge')) return 'landfall-edge';
  const root = resourcesRoot();
  if (!root) return BUZZ_PASTE_VALUES.agentCommand;
  const shim = join(root, 'landfall-edge.sh');
  return existsSync(shim) ? shim : BUZZ_PASTE_VALUES.agentCommand;
}

/** `Contents/Resources` of the running bundle. `LANDFALL_TEST_RESOURCES_ROOT`
 * is the test seam (the same shape as `LANDFALL_TEST_APP_ROOT`); `undefined`
 * under plain Node, where there is no bundle to point into. */
function resourcesRoot(): string | undefined {
  return (
    process.env.LANDFALL_TEST_RESOURCES_ROOT ||
    (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ||
    undefined
  );
}

/** {@link BUZZ_PASTE_VALUES}, with `agentCommand` resolved for this machine —
 * what `attachHost`/`hostsForPanel` actually hand the panel. A fresh object
 * each call, matching `resolvedAgentCommand`'s own re-read-per-call rule. */
export function buzzPasteValues(): { agentCommand: string; agentArgs: string[]; mcpCommand: string } {
  return {
    agentCommand: resolvedAgentCommand(),
    agentArgs: [...BUZZ_PASTE_VALUES.agentArgs],
    mcpCommand: BUZZ_PASTE_VALUES.mcpCommand,
  };
}

/** The owner's detach step. Edge cannot stop a process Desktop supervises and
 * must not touch its key file, so the owner archives the identity. */
export function buzzArchiveStep(agentPubkey: string): string {
  return `buzz agents archive ${agentPubkey}`;
}

export interface BuzzDetection {
  installed: boolean;
  /** `not-installed` | `cli-failed`, when not installed. */
  reason?: 'not-installed' | 'cli-failed';
  detail?: string;
  /** The `buzz` CLI inside the bundle, when found. */
  cli?: string;
}

/** Where the `buzz` CLI lives inside the bundle. */
export function buzzCliPath(): string | undefined {
  const override = process.env.LANDFALL_TEST_BUZZ_BIN;
  if (override) return existsSync(override) ? override : undefined;
  for (const bundle of appBundleCandidates('Buzz')) {
    const cli = join(bundle, 'Contents', 'MacOS', 'buzz');
    if (existsSync(cli)) return cli;
  }
  return undefined;
}

/** Desktop's managed-agent file. Under `HOME`, so a sandbox redirects it. */
export function managedAgentsPath(): string {
  return join(homeDir(), 'Library', 'Application Support', 'xyz.block.buzz.app', 'agents', 'managed-agents.json');
}

/**
 * Is Buzz Desktop here, and does its CLI run?
 *
 * ⚠️ READ-ONLY AND OFFLINE. `buzz --help` touches no relay and needs no key; it
 * is the cheapest proof the binary executes on this machine (a quarantined or
 * half-copied bundle fails here, and "installed but broken" must not read as
 * "Landfall does not support Buzz").
 */
export function detectBuzz(): BuzzDetection {
  const cli = buzzCliPath();
  if (!cli) return { installed: false, reason: 'not-installed' };
  try {
    execFileSync(cli, ['--help'], { stdio: ['ignore', 'ignore', 'ignore'], timeout: 5_000 });
    return { installed: true, cli };
  } catch (error) {
    return {
      installed: false,
      reason: 'cli-failed',
      detail: error instanceof Error ? error.message : String(error),
      cli,
    };
  }
}

/** The four fields an agent entry may yield. Nothing else survives parsing. */
export interface ManagedAgentSummary {
  pubkey: string;
  agentCommandOverride: string;
  displayName: string;
  relayUrl: string;
}

const ALLOWED_FIELDS = ['pubkey', 'agent_command_override', 'display_name', 'relay_url'] as const;

/**
 * Read Desktop's managed agents through the allow-list.
 *
 * Total: an absent or unreadable file, or one that is not a JSON array, yields
 * `[]`. Malformed entries are skipped. The returned objects are built from
 * exactly {@link ALLOWED_FIELDS}; the raw entries are not retained.
 */
export function readManagedAgents(path: string = managedAgentsPath()): ManagedAgentSummary[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: ManagedAgentSummary[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const picked: Record<(typeof ALLOWED_FIELDS)[number], string> = {
      pubkey: '',
      agent_command_override: '',
      display_name: '',
      relay_url: '',
    };
    for (const field of ALLOWED_FIELDS) {
      const value = (entry as Record<string, unknown>)[field];
      if (typeof value === 'string') picked[field] = value;
    }
    if (!/^[0-9a-f]{64}$/.test(picked.pubkey)) continue;
    out.push({
      pubkey: picked.pubkey,
      agentCommandOverride: picked.agent_command_override,
      displayName: picked.display_name,
      relayUrl: picked.relay_url,
    });
  }
  return out;
}

/** Does this agent entry run Edge? The owner may have pasted the bare name, a
 * `/usr/local/bin/landfall-edge` symlink path (the `.pkg` shape), or the
 * absolute in-bundle `landfall-edge.sh` path {@link resolvedAgentCommand}
 * falls back to on a DMG install — all three must verify an attachment. */
export function runsLandfallEdge(agent: ManagedAgentSummary): boolean {
  const command = agent.agentCommandOverride.trim();
  return command === 'landfall-edge' || command.endsWith('/landfall-edge') || command.endsWith('/landfall-edge.sh');
}

export interface DraftCreateInput {
  channelId: string;
  displayName: string;
  systemPrompt: string;
}

export interface DraftCreateResult {
  ok: boolean;
  /** stderr, when the CLI refused — shown to the investigator so "Buzz did not
   * open the form" names why (a missing identity, a stale channel id). */
  detail?: string;
}

/**
 * Ask Buzz Desktop to open its create-agent form, prefilled.
 *
 * ⚠️ THE PROMPT GOES OVER STDIN (`--system-prompt -`), NEVER ON THE COMMAND
 * LINE. A persona is a few kilobytes of prose; an argv that long is visible in
 * the process table and can exceed the platform limit.
 *
 * ⚠️ UNVERIFIED AGAINST A LIVE DESKTOP FORM: whether the form exposes the agent
 * command field for a DRAFTED agent is confirmed by the deployed walkthrough
 * (tasks T041). The fallback the panel offers is the same values pasted into
 * Desktop's edit-agent form.
 */
export function draftCreate(input: DraftCreateInput): Promise<DraftCreateResult> {
  const cli = buzzCliPath();
  if (!cli) return Promise.resolve({ ok: false, detail: 'Buzz Desktop is not installed' });
  return new Promise((resolve) => {
    const child = spawn(
      cli,
      [
        'agents',
        'draft-create',
        '--channel',
        input.channelId,
        '--display-name',
        input.displayName,
        '--system-prompt',
        '-',
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => resolve({ ok: false, detail: error.message }));
    child.on('exit', (code) => {
      if (code === 0) resolve({ ok: true });
      else resolve({ ok: false, detail: stderr.trim().slice(0, 500) || `buzz exited with code ${String(code)}` });
    });
    child.stdin.end(input.systemPrompt);
  });
}

/**
 * List the channels the CLI can see, for a picker.
 *
 * ⚠️ USUALLY EMPTY, AND HONESTLY SO. `buzz channels list` needs a Nostr
 * identity (`BUZZ_PRIVATE_KEY`), and the only identity on this machine belongs
 * to Buzz Desktop — Edge holds no key and asks for none (FR-012). When the
 * environment carries one (a developer's own), the list works; otherwise the
 * panel asks the owner for the channel id, which Desktop shows.
 */
export function listChannels(): Array<{ id: string; name: string }> {
  const cli = buzzCliPath();
  if (!cli) return [];
  try {
    const out = execFileSync(cli, ['channels', 'list', '--member', '--format', 'compact'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5_000,
      env: process.env,
    });
    const parsed = JSON.parse(out) as unknown;
    const rows = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { channels?: unknown })?.channels) ? (parsed as { channels: unknown[] }).channels : [];
    return rows
      .map((row) => {
        const r = (row ?? {}) as Record<string, unknown>;
        const id = typeof r.id === 'string' ? r.id : typeof r.channel_id === 'string' ? r.channel_id : '';
        const name = typeof r.name === 'string' ? r.name : id;
        return id ? { id, name } : undefined;
      })
      .filter((row): row is { id: string; name: string } => row !== undefined);
  } catch {
    return [];
  }
}
