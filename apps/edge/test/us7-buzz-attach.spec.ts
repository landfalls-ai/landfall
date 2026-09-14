// us7-buzz-attach.spec.ts — Buzz Desktop as an attach HOST (feature
// 20260905-104436-buzz-acp-integration, T034/T036/T037/T038; spec FR-005,
// FR-006, FR-010, FR-012; contracts/edge-buzz-attach.md §4).
//
// Rewritten for ONE owner action by specs/20260914-090029-edge-desktop-parity
// (T098; contracts/buzz-one-action.md). The properties that fail silently,
// each asserted here:
//   • the one file Edge reads may hold key material, and the parser must
//     discard it at parse time — a spread of the entry would pass every
//     functional test and leak;
//   • the snapshot Edge writes carries NO identity (no pubkey, key, tag,
//     relay), in Edge's own directory, 0600;
//   • Edge must WRITE NOTHING into Buzz — the attachment is verified by reading
//     what the owner imported, and the detach names the owner's step;
//   • a Buzz-spawned session on an unattached machine is REFUSED at
//     `session/new`, with EX_CONFIG, and admitted once attached.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon, HOST_ATTACH_POLL_MS } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { ATTACH_HOSTS, discoverHosts } from '../src/daemon/harness/discover';
import * as buzzHost from '../src/daemon/harness/buzz-host';
import {
  buzzArchiveStep,
  buzzPasteValues,
  detectBuzz,
  managedAgentsPath,
  readManagedAgents,
  resolvedAgentCommand,
  runsLandfallEdge,
} from '../src/daemon/harness/buzz-host';
import {
  BUZZ_IMPORT_INSTRUCTION,
  FORBIDDEN_SNAPSHOT_FIELDS,
  buildBuzzSnapshot,
  buzzSnapshotPath,
} from '../src/daemon/harness/buzz-snapshot';
import { BUZZ_PERSONA_PROMPT, BUZZ_PERSONA_SOURCE_VERSION } from '../src/daemon/harness/buzz-persona.generated';
import { HOST_NOT_ATTACHED_EXIT } from '../src/acp-agent/main';
import type { Aged, AttachHostStatus, WriteAck } from '../src/daemon/ipc/protocol';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { startFakeBuzzAcp, type FakeBuzzAcp } from './support/fake-buzz-acp';
import { createUs5Sandbox, type Us5Sandbox } from './support/us5-sandbox';

const PUBKEY = 'b'.repeat(64);

/** A Desktop agent file with everything the real one carries, INCLUDING the
 * fields that must never leave the parser. Dummy values, obviously. */
function managedAgentsFixture(agentCommandOverride: string): string {
  return JSON.stringify([
    {
      pubkey: PUBKEY,
      private_key: 'nsec1DUMMYPRIVATEKEYDUMMYPRIVATEKEYDUMMYPRIVATEKEY',
      auth_tag: '["auth","owner","","sig"]',
      relay_url: 'wss://landfall.communities.buzz.xyz',
      acp_command: 'buzz-acp',
      agent_command: '',
      agent_command_override: agentCommandOverride,
      agent_args: ['acp'],
      mcp_command: '',
      system_prompt: 'You are Landfall.',
      display_name: 'Landfall',
      respond_to: 'owner-only',
      backend: { type: 'local' },
    },
    { pubkey: 'c'.repeat(64), private_key: 'nsec1OTHER', display_name: 'Pollen', agent_command_override: 'claude-agent-acp' },
    { not: 'an agent' },
  ]);
}

/** A stand-in `buzz` CLI that records argv and stdin, so the draft-create
 * contract is asserted on what a real subprocess would receive. */
function installFakeBuzzCli(sandbox: Us5Sandbox, options: { exitCode?: number } = {}): { bin: string; recordDir: string } {
  const bundle = join(sandbox.appRoot, 'Buzz.app', 'Contents', 'MacOS');
  mkdirSync(bundle, { recursive: true });
  const recordDir = join(sandbox.root, 'buzz-record');
  mkdirSync(recordDir, { recursive: true });
  const bin = join(bundle, 'buzz');
  writeFileSync(
    bin,
    `#!/bin/sh
printf '%s\\n' "$@" > "${recordDir}/argv"
if [ "$1" = "agents" ]; then cat > "${recordDir}/stdin"; fi
exit ${options.exitCode ?? 0}
`,
    { mode: 0o755 },
  );
  return { bin, recordDir };
}

describe('T034 — detection and the allow-list parser', () => {
  let sandbox: Us5Sandbox;
  beforeEach(() => {
    sandbox = createUs5Sandbox();
  });
  afterEach(() => {
    sandbox.cleanup();
  });

  it('is an attach HOST, not a harness, and offers the Full tier only', () => {
    expect(ATTACH_HOSTS.map((h) => h.id)).toEqual(['buzz']);
    expect(ATTACH_HOSTS[0]!.tiers).toEqual(['full']);
  });

  it('reports not-installed with a reason, and cli-failed when the bundle is there but its CLI does not run', () => {
    expect(detectBuzz()).toEqual({ installed: false, reason: 'not-installed' });
    expect(discoverHosts()[0]).toMatchObject({ id: 'buzz', installed: false, reason: expect.stringMatching(/not installed/) });

    installFakeBuzzCli(sandbox, { exitCode: 1 });
    const failed = detectBuzz();
    expect(failed.installed).toBe(false);
    expect(failed.reason).toBe('cli-failed');
    expect(discoverHosts()[0]!.reason).toMatch(/did not run/);

    installFakeBuzzCli(sandbox);
    expect(detectBuzz().installed).toBe(true);
    expect(discoverHosts()[0]!.installed).toBe(true);
  });

  it('readManagedAgents keeps ONLY pubkey, command, display name and relay; key material is discarded at parse time', () => {
    const path = sandbox.writeHome(
      'Library/Application Support/xyz.block.buzz.app/agents/managed-agents.json',
      managedAgentsFixture('landfall-edge'),
    );
    expect(managedAgentsPath()).toBe(path);
    const agents = readManagedAgents();
    expect(agents).toHaveLength(2);
    expect(agents[0]).toEqual({
      pubkey: PUBKEY,
      agentCommandOverride: 'landfall-edge',
      displayName: 'Landfall',
      relayUrl: 'wss://landfall.communities.buzz.xyz',
    });
    // The whole return value, serialized, carries nothing that was not allow-listed.
    const serialized = JSON.stringify(agents);
    for (const forbidden of ['private_key', 'nsec1', 'auth_tag', 'system_prompt', 'acp_command', 'respond_to']) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(agents.filter(runsLandfallEdge)).toHaveLength(1);
    expect(runsLandfallEdge({ ...agents[0]!, agentCommandOverride: '/usr/local/bin/landfall-edge' })).toBe(true);
    expect(runsLandfallEdge(agents[1]!)).toBe(false);
  });

  it('readManagedAgents is total: an absent file and a non-array both yield []', () => {
    expect(readManagedAgents()).toEqual([]);
    sandbox.writeHome('Library/Application Support/xyz.block.buzz.app/agents/managed-agents.json', '{"oops": true}');
    expect(readManagedAgents()).toEqual([]);
  });

  it('draft-create and listChannels are gone: the real CLI refuses both without a key Edge does not hold (buzz-one-action §5)', () => {
    expect((buzzHost as Record<string, unknown>).draftCreate).toBeUndefined();
    expect((buzzHost as Record<string, unknown>).listChannels).toBeUndefined();
  });
});

// The DMG install has no postinstall script (electron-builder.yml), so nothing
// symlinks `landfall-edge` onto `/usr/local/bin` the way the `.pkg`'s
// postinstall.sh does — and self-register.ts deliberately does not attempt
// that symlink itself, because /usr/local/bin is root-owned on a stock macOS
// install and a DMG install runs with no elevation at all. These specs cover
// the fallback that keeps Buzz attach working anyway.
describe('resolvedAgentCommand — the DMG fallback when nothing put the shim on PATH', () => {
  let sandbox: Us5Sandbox;
  beforeEach(() => {
    sandbox = createUs5Sandbox();
  });
  afterEach(() => {
    sandbox.cleanup();
  });

  it('falls back to the bare name when neither PATH nor this machine’s own bundle has the shim', () => {
    expect(resolvedAgentCommand()).toBe('landfall-edge');
    expect(buzzPasteValues()).toEqual({ agentCommand: 'landfall-edge', agentArgs: ['acp'], mcpCommand: '' });
  });

  it('prefers the bare name once something (the `.pkg` path) puts it on PATH', () => {
    sandbox.installBinary('landfall-edge');
    expect(resolvedAgentCommand()).toBe('landfall-edge');
  });

  it('falls back to the absolute in-bundle shim path on a DMG-only install', () => {
    // The RUNNING bundle's Resources (T011), wherever the bundle sits — not
    // `/Applications/Landfall Edge.app` assumed.
    const shim = join(sandbox.resourcesRoot, 'landfall-edge.sh');
    writeFileSync(shim, '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    expect(resolvedAgentCommand()).toBe(shim);
    expect(buzzPasteValues()).toEqual({ agentCommand: shim, agentArgs: ['acp'], mcpCommand: '' });
    // The owner pastes this into Buzz's form; the verification poll must
    // recognize it as Edge exactly like it recognizes the bare name.
    expect(
      runsLandfallEdge({ pubkey: PUBKEY, agentCommandOverride: shim, displayName: 'Landfall', relayUrl: '' }),
    ).toBe(true);
  });

  it('PATH wins over the bundle shim when, unusually, both exist', () => {
    sandbox.installBinary('landfall-edge');
    writeFileSync(join(sandbox.resourcesRoot, 'landfall-edge.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    expect(resolvedAgentCommand()).toBe('landfall-edge');
  });

  it('a shim under /Applications is NOT consulted when the running bundle has none (T011)', () => {
    // The pre-T011 behaviour: a hardcoded `/Applications/Landfall Edge.app`.
    // A bundle in `~/Applications` would have handed Buzz a path to a copy
    // that may not exist. The probe follows the running bundle only.
    const stray = join(sandbox.appRoot, 'Landfall Edge.app', 'Contents', 'Resources', 'landfall-edge.sh');
    mkdirSync(join(stray, '..'), { recursive: true });
    writeFileSync(stray, '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    expect(resolvedAgentCommand()).toBe('landfall-edge');
  });
});

describe('T036/T037 — attach, verify by reading, detach (one owner action, T098)', () => {
  let sandbox: Us5Sandbox;
  let dir: string;
  let daemon: EdgeDaemon;
  let client: DaemonRpcClient;
  /** Every `open …` the daemon asked for, in order — never run in a test. */
  let opened: string[][];

  beforeEach(async () => {
    sandbox = createUs5Sandbox();
    dir = mkdtempSync(join(tmpdir(), 'edge-us7-attach-'));
    opened = [];
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'a.sock'),
      lockPath: join(dir, 'run', 'a.pid'),
      dbPath: join(dir, 'mirror', 'a.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      openExternal: (argv) => {
        opened.push(argv);
      },
    });
    await daemon.start();
    client = new DaemonRpcClient({ socketPath: daemon.socketPath });
  });

  afterEach(async () => {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
    sandbox.cleanup();
  });

  const hosts = async (): Promise<AttachHostStatus[]> => (await client.call<Aged<AttachHostStatus[]>>('hosts')).value;

  it('refuses a host attach when Buzz is absent, naming why, and writes no record', async () => {
    const ack = await client.call<WriteAck>('attach', {
      harnessId: 'claude-code',
      tier: 'full',
      host: 'buzz',
      idempotencyKey: 'k1',
    });
    expect(ack).toMatchObject({ outcome: 'rejected-locally', reason: expect.stringMatching(/not installed — get it from Buzz/) });
    expect(opened).toEqual([]);
    expect(daemon.store.attachHostFor('buzz')).toBeUndefined();
  });

  it('a host attach refuses any tier but full, and any harness but claude-code', async () => {
    installFakeBuzzCli(sandbox);
    expect(
      await client.call<WriteAck>('attach', { harnessId: 'claude-code', tier: 'default', host: 'buzz', idempotencyKey: 'k3' }),
    ).toMatchObject({ outcome: 'rejected-locally', reason: expect.stringMatching(/full tier only/) });
    expect(
      await client.call<WriteAck>('attach', { harnessId: 'cursor', tier: 'full', host: 'buzz', idempotencyKey: 'k3b' }),
    ).toMatchObject({ outcome: 'rejected-locally', reason: expect.stringMatching(/claude-code only/) });
  });

  it('the snapshot is exactly the contract\'s fields, with no identity in it (buzz-one-action §1)', () => {
    const snapshot = buildBuzzSnapshot({
      agentCommand: '/Applications/Landfall Edge.app/Contents/Resources/landfall-edge.sh',
      agentArgs: ['acp'],
      systemPrompt: BUZZ_PERSONA_PROMPT,
      displayName: 'Landfall',
      personaSourceVersion: BUZZ_PERSONA_SOURCE_VERSION,
    });
    expect(Object.keys(snapshot)).toEqual([
      'name',
      'display_name',
      'system_prompt',
      'acp_command',
      'agent_command',
      'agent_command_override',
      'agent_args',
      'mcp_command',
      'backend',
      'respond_to',
      'start_on_app_launch',
      'auto_restart_on_config_change',
      'persona_source_version',
    ]);
    expect(snapshot).toMatchObject({
      name: 'landfall',
      acp_command: 'buzz-acp',
      agent_command: '',
      agent_command_override: '/Applications/Landfall Edge.app/Contents/Resources/landfall-edge.sh',
      agent_args: ['acp'],
      mcp_command: '',
      backend: { type: 'local' },
      persona_source_version: BUZZ_PERSONA_SOURCE_VERSION,
    });
    for (const field of FORBIDDEN_SNAPSHOT_FIELDS) expect(snapshot).not.toHaveProperty(field);
    expect(JSON.stringify(snapshot)).not.toMatch(/nsec|pubkey|auth_tag/);
  });

  it('attach (no channel) → the snapshot is written 0600, revealed, Buzz opened, pending with one sentence; the owner imports; the poll VERIFIES by reading; detach names the owner’s step', async () => {
    const { recordDir } = installFakeBuzzCli(sandbox);

    const ack = await client.call<WriteAck>('attach', {
      harnessId: 'claude-code',
      tier: 'full',
      host: 'buzz',
      idempotencyKey: 'k4',
    });
    expect(ack.outcome).toBe('accepted');
    const snapshotPath = buzzSnapshotPath();
    expect(snapshotPath.startsWith(sandbox.home)).toBe(true);
    expect(ack.hostAttach).toEqual({
      hostId: 'buzz',
      state: 'pending',
      instruction: BUZZ_IMPORT_INSTRUCTION,
      snapshotPath,
      nextStep: 'import-in-buzz',
    });
    expect(ack.hostAttach!.instruction).toBe("In Buzz, import landfall.agent.json (it's selected in Finder), then Save.");
    // Edge's own file, 0600, with the contract's fields and the resolved command.
    expect((statSync(snapshotPath).mode & 0o777).toString(8)).toBe('600');
    const written = JSON.parse(readFileSync(snapshotPath, 'utf8')) as Record<string, unknown>;
    expect(written).toMatchObject({ name: 'landfall', display_name: 'Landfall', system_prompt: BUZZ_PERSONA_PROMPT, agent_command_override: 'landfall-edge', agent_args: ['acp'] });
    for (const field of FORBIDDEN_SNAPSHOT_FIELDS) expect(written).not.toHaveProperty(field);
    // Finder shows the file, then Buzz comes to the front — in that order.
    expect(opened).toEqual([['-R', snapshotPath], ['-a', 'Buzz']]);
    // No `buzz agents draft-create`: the CLI was only ever asked `--help`.
    expect(readFileSync(join(recordDir, 'argv'), 'utf8').trim()).toBe('--help');

    let status = (await hosts()).find((h) => h.hostId === 'buzz')!;
    expect(status.installed).toBe(true);
    expect(status.attachment).toEqual({ state: 'pending' });
    expect(status.instruction).toBe(BUZZ_IMPORT_INSTRUCTION);
    expect(status.snapshotPath).toBe(snapshotPath);
    expect(JSON.stringify(status)).not.toMatch(/pasteValues|channels/);
    // Nothing Landfall-owned was written into Buzz: the sandbox home holds no
    // agent file until the OWNER imports one.
    expect(readManagedAgents()).toEqual([]);

    // Clicking again while pending reveals the file again, nothing else.
    const again = await client.call<WriteAck>('attach', { harnessId: 'claude-code', tier: 'full', host: 'buzz', idempotencyKey: 'k4b' });
    expect(again.hostAttach?.state).toBe('pending');
    expect(opened).toHaveLength(4);

    // The owner approves in Desktop — which, from here, is a file appearing.
    sandbox.writeHome(
      'Library/Application Support/xyz.block.buzz.app/agents/managed-agents.json',
      managedAgentsFixture('landfall-edge'),
    );
    await new Promise((resolve) => setTimeout(resolve, HOST_ATTACH_POLL_MS + 500));

    status = (await hosts()).find((h) => h.hostId === 'buzz')!;
    expect(status.attachment).toMatchObject({ state: 'verified', agentPubkey: PUBKEY, displayName: 'Landfall' });
    expect(status.attachment).not.toHaveProperty('channelId');
    expect(daemon.store.attachHostFor('buzz')).toMatchObject({ agentPubkey: PUBKEY });

    const detached = await client.call<WriteAck>('detach', { harnessId: 'claude-code', host: 'buzz', idempotencyKey: 'k5' });
    expect(detached.outcome).toBe('accepted');
    expect(detached.hostAttach).toMatchObject({ hostId: 'buzz', state: 'detached', ownerStep: buzzArchiveStep(PUBKEY) });
    expect(detached.hostAttach!.ownerStep).toBe(`buzz agents archive ${PUBKEY}`);
    expect(daemon.store.attachHostFor('buzz')).toBeUndefined();
    // Detaching again is the state the caller asked for, not an error.
    expect((await client.call<WriteAck>('detach', { harnessId: 'claude-code', host: 'buzz', idempotencyKey: 'k6' })).outcome).toBe('accepted');
  }, 15_000);

  it('an agent already imported before the attach verifies immediately, without writing or opening anything', async () => {
    installFakeBuzzCli(sandbox);
    sandbox.writeHome(
      'Library/Application Support/xyz.block.buzz.app/agents/managed-agents.json',
      managedAgentsFixture('/usr/local/bin/landfall-edge'),
    );
    const ack = await client.call<WriteAck>('attach', {
      harnessId: 'claude-code',
      tier: 'full',
      host: 'buzz',
      idempotencyKey: 'k7',
    });
    expect(ack.hostAttach).toEqual({ hostId: 'buzz', state: 'verified' });
    expect(existsSync(buzzSnapshotPath())).toBe(false);
    expect(opened).toEqual([]);
  });

  it('a poll that times out keeps the attempt pending, with the instruction still shown', async () => {
    installFakeBuzzCli(sandbox);
    await client.call<WriteAck>('attach', { harnessId: 'claude-code', tier: 'full', host: 'buzz', idempotencyKey: 'k8' });
    await new Promise((resolve) => setTimeout(resolve, HOST_ATTACH_POLL_MS + 500));
    const status = (await hosts()).find((h) => h.hostId === 'buzz')!;
    expect(status.attachment).toEqual({ state: 'pending' });
    expect(status.instruction).toBe(BUZZ_IMPORT_INSTRUCTION);
    expect(daemon.store.attachHostFor('buzz')).toBeUndefined();
  }, 15_000);
});

describe('T038 — a Buzz-spawned session is refused until this machine is attached', () => {
  let dir: string;
  let daemon: EdgeDaemon;
  let buzz: FakeBuzzAcp | undefined;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-us7-gate-'));
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'g.sock'),
      lockPath: join(dir, 'run', 'g.pid'),
      dbPath: join(dir, 'mirror', 'g.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
    await daemon.start();
  });

  afterEach(async () => {
    buzz?.destroy();
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses session/new with the one-line reason and EX_CONFIG when unattached', async () => {
    expect(HOST_NOT_ATTACHED_EXIT).toBe(78);
    buzz = await startFakeBuzzAcp({ socketPath: daemon.socketPath, host: 'buzz' });
    await buzz.initialize();
    await expect(buzz.newSession()).rejects.toThrow(/not attached to Buzz/);
    expect(buzz.refusals).toHaveLength(1);
    expect(buzz.refusals[0]).toMatch(/Attach → Buzz Desktop/);
    // No adapter session was ever created.
    expect(buzz.adapter.observed.newSession).toHaveLength(0);
  });

  it('is detected from `_meta.sessionTitle` alone, the way buzz-acp --session-title arrives', async () => {
    buzz = await startFakeBuzzAcp({ socketPath: daemon.socketPath, sessionTitle: 'Landfall' });
    await buzz.initialize();
    await expect(buzz.newSession()).rejects.toThrow(/not attached to Buzz/);
  });

  it('an editor-spawned session (no host, no title) is never gated', async () => {
    buzz = await startFakeBuzzAcp({ socketPath: daemon.socketPath, sessionTitle: null });
    await buzz.initialize();
    await expect(buzz.newSession()).resolves.toMatchObject({ sessionId: expect.any(String) });
    expect(buzz.refusals).toHaveLength(0);
  });

  it('admits once the attachment is verified', async () => {
    daemon.store.recordAttachHost({
      hostId: 'buzz',
      agentPubkey: PUBKEY,
      channelId: 'chan-1',
      displayName: 'Landfall',
      createdAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    });
    buzz = await startFakeBuzzAcp({ socketPath: daemon.socketPath, host: 'buzz' });
    await buzz.initialize();
    await expect(buzz.newSession()).resolves.toMatchObject({ sessionId: expect.any(String) });
    expect(buzz.refusals).toHaveLength(0);
  });
});
