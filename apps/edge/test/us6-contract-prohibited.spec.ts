// us6-contract-prohibited.spec.ts — the things Landfall Edge must NEVER do
// (Landfall Edge T172; `contracts/acp-extension.md` §8).
//
// ⚠️ EVERY ASSERTION HERE IS ABOUT AN ABSENCE, WHICH IS EXACTLY THE KIND THAT
// ROTS SILENTLY. Nothing fails when a prohibition is quietly broken — the
// feature works better, right up until somebody notices the product is doing
// something it promised not to. So each one is a test, and each one names the
// FR it enforces rather than gesturing at "security".
//
// ⚠️ SOURCE SCANS, WITH THEIR OWN DISCIPLINE. Reading source and matching
// patterns is a blunt instrument and it is used deliberately: these are
// structural properties of the CODE, not of a call, and a behavioural test
// cannot prove that no file anywhere opens a socket. Comments are STRIPPED
// before matching, because several of these files discuss the forbidden thing at
// length in order to explain why it is forbidden — a naive scan would fail on
// the explanation and pass on the violation.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { ADAPTER_PINS, ADAPTER_SCOPE } from '../src/daemon/acp/adapters';
import { LANDFALL_MCP_SERVER_NAME, landfallMcpServer, withLandfallMcpServer } from '../src/daemon/acp/mcp-servers';
import { FORBIDDEN_VERBS, INSTALLABLE_COMPONENTS, IPC_VERBS } from '../src/daemon/ipc/protocol';
import { wireHarness } from './support/acp-harness';

const SRC = join(__dirname, '..', 'src');
const ACP_DIR = join(SRC, 'daemon', 'acp');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (path.endsWith('.ts') || path.endsWith('.tsx')) out.push(path);
  }
  return out;
}

/**
 * Source with comments removed.
 *
 * ⚠️ REQUIRED, NOT TIDINESS. `proxy.ts`'s header explains at length why no ACP
 * frame may cross the network and names the transports that would do it; a scan
 * that matched the explanation would fail on the file that is most careful about
 * the rule and pass on one that quietly imported a WebSocket.
 */
function code(path: string): string {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('§8 — Landfall Edge is NEVER the agent (A2, FR-034)', () => {
  const files = walk(SRC);

  it('originates no model call and holds no model credential', () => {
    // FR-034 and the Out-of-Scope list: "Sitting in the path of model API
    // traffic or holding model credentials." The adapter talks to the model;
    // Edge talks to the adapter.
    for (const file of files) {
      const source = code(file);
      expect(source).not.toMatch(/ANTHROPIC_API_KEY|OPENAI_API_KEY|GOOGLE_API_KEY/);
      expect(source).not.toMatch(/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis/);
      expect(source).not.toMatch(/from ['"]@anthropic-ai\//);
      expect(source).not.toMatch(/from ['"]openai['"]/);
    }
  });

  it('passes the adapter the parent environment UNFILTERED, which is the other half of FR-034', () => {
    // ⚠️ THE COROLLARY IS EASY TO GET BACKWARDS. Edge must not HOLD the
    // investigator's model credentials — and must therefore not STRIP the
    // environment that carries them either. A filtered env is an adapter that
    // cannot authenticate, presented to the investigator as "Landfall broke my
    // harness". Since T083 the environment is the parent's SPREAD plus the
    // launch's additions; the only variable ever removed is Electron's own
    // `ELECTRON_RUN_AS_NODE` (a native adapter must not be run as Node).
    const connect = code(join(ACP_DIR, 'connect.ts'));
    expect(connect).toContain('...base, ...launch.env');
    for (const removal of connect.matchAll(/delete\s+env(?:\.|\[)([A-Za-z_'"]+)/g)) {
      expect(removal[1]).toBe('ELECTRON_RUN_AS_NODE');
    }
    expect(connect).not.toMatch(/API_KEY|TOKEN|SECRET/);
  });
});

describe('§8 — NO ACP frame ever crosses the network (§0, OPEN-WORK gap #7)', () => {
  it('nothing under src/daemon/acp/ imports an experimental transport', () => {
    // ⚠️ THE HARD CONSTRAINT. A later "just proxy ACP to the server" shortcut
    // would reintroduce gap #7's blocker — the reason feature 033 was killed.
    // Everything under the SDK's `./experimental/` (protocol v2, http-client,
    // ws-client, server) is where a network hop would have to come from.
    for (const file of walk(ACP_DIR)) {
      const source = code(file);
      expect(source).not.toContain('@agentclientprotocol/sdk/experimental');
      expect(source).not.toMatch(/\bnew WebSocket\b/);
      expect(source).not.toMatch(/from ['"]node:http['"]|from ['"]node:https['"]|from ['"]node:net['"]/);
      expect(source).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it('the ONE file that could break it is the one that holds the transport', () => {
    // `connect.ts`'s split exists so "which transports Edge uses" is one short
    // file a reviewer can read whole. Asserted so a later edit that scatters
    // stream construction back across the proxy fails here.
    const proxy = code(join(ACP_DIR, 'proxy.ts'));
    expect(proxy).not.toContain('ndJsonStream');
    expect(proxy).not.toContain('spawn');
    expect(code(join(ACP_DIR, 'connect.ts'))).toContain('ndJsonStream');
  });

  it('the SDK is pinned to the stable "." entrypoint at an exact version', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      landfall: { acpSdk: { pin: string; entrypoint: string } };
    };
    expect(pkg.dependencies['@agentclientprotocol/sdk']).toBe('1.4.0');
    expect(pkg.landfall.acpSdk.entrypoint).toBe('.');
  });
});

describe('§8 — Edge never modifies the prompt or the agent output (FR-035)', () => {
  it("forwards `session/update` to the editor UNCHANGED", async () => {
    // The agent's output passes through byte-identical. Capture is a SIDE
    // EFFECT (§4) and must never sit in the forwarding path — asserted by
    // comparing what the editor received against what the adapter sent.
    const update = {
      sessionUpdate: 'agent_message_chunk' as const,
      content: { type: 'text' as const, text: 'the origin is 5xx-ing' },
    };
    const harness = wireHarness({ onCapture: () => undefined }, { updates: [update] });
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });
    await harness.editor.agent.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: 'go' }] });

    expect(harness.editor.observed.updates).toHaveLength(1);
    expect(harness.editor.observed.updates[0]!.update).toEqual(update);
    harness.destroy();
  });

  it('adds a resource block and never rewrites an existing one', async () => {
    const own = [
      { type: 'text' as const, text: 'first' },
      { type: 'text' as const, text: 'second' },
    ];
    const harness = wireHarness({
      drainForNextTurn: () => [
        {
          seq: 1,
          tier: 'next-turn',
          trigger: 'exclusionary',
          ruleId: 'r',
          attribution: { displayName: 'Dana R.', actorKind: 'member' },
          entry: { type: 'note', text: 'context' },
        } as never,
      ],
    });
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });
    await harness.editor.agent.prompt({ sessionId: session.sessionId, prompt: own });

    const received = harness.adapter.observed.prompts.at(-1)!.prompt;
    // Exactly one block ADDED, and the investigator's own two arrive in order
    // and unmodified after a full serialize/parse round trip.
    expect(received).toHaveLength(3);
    expect(received[1]).toEqual(own[0]);
    expect(received[2]).toEqual(own[1]);
    harness.destroy();
  });
});

describe("§8 — Edge never alters the agent's PRE-EXISTING tools or configuration (FR-036, as qualified)", () => {
  it('forwards the investigator\'s own declared MCP servers unchanged, and appends its own', async () => {
    // ⚠️ THE QUALIFIED READING, WHICH IS THE ONE THE CONTRACT ASKS FOR. Read
    // absolutely, FR-036 would forbid the DEFAULT tier's own mechanism —
    // registering a capture hook in the harness's config — which is precisely
    // why the change journal and the exact-reversal requirement exist. What is
    // asserted here is that nothing PRE-EXISTING is touched.
    const own = [
      { name: 'their-server', command: '/usr/bin/their-mcp', args: [], env: [] },
      { name: 'another', command: '/usr/bin/another', args: ['--x'], env: [{ name: 'A', value: 'b' }] },
    ];
    const harness = wireHarness({});
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: own });

    const received = harness.adapter.observed.newSession.at(-1)!.mcpServers;
    expect(received).toHaveLength(3);
    expect(received[0]).toEqual(own[0]);
    expect(received[1]).toEqual(own[1]);
    // Landfall's goes LAST — ours is the addition, so ours does not push the
    // investigator's tooling down every listing.
    expect(received[2]!.name).toBe(LANDFALL_MCP_SERVER_NAME);
    harness.destroy();
  });

  it('is idempotent, so a `session/load` replay cannot produce two Landfall servers', () => {
    const server = landfallMcpServer({
      command: '/x',
      incidentId: 'inc-1',
      slug: 'acme',
      socketPath: '/tmp/s.sock',
    });
    const once = withLandfallMcpServer([], server);
    expect(withLandfallMcpServer(once, server)).toHaveLength(1);
  });

  it('the Full tier writes NOTHING to disk to wire its tools (A1 "zero-config")', () => {
    // This is how FR-036 is satisfied BY CONSTRUCTION rather than by promise:
    // the tools arrive on `session/new` and vanish with the session. Nothing to
    // journal, nothing to reverse, nothing a crash can leave behind.
    for (const file of walk(ACP_DIR)) {
      expect(code(file)).not.toMatch(/writeFileSync|appendFileSync|createWriteStream|\bmkdirSync\b/);
    }
  });

  it('carries NO credential in the MCP server declaration', () => {
    // The subprocess authenticates by being able to open a `0600` socket in a
    // `0700` directory, exactly as the panel does. A token in `env` would be a
    // token in the process table of every child the harness spawns.
    const server = landfallMcpServer({
      command: '/x',
      incidentId: 'inc-1',
      slug: 'acme',
      socketPath: '/tmp/s.sock',
    }) as { env: Array<{ name: string; value: string }> };
    for (const entry of server.env) {
      expect(entry.name).not.toMatch(/TOKEN|SECRET|KEY|PASSWORD|BEARER/i);
    }
  });
});

describe('§8 — Edge never forks or vendors an adapter (A4)', () => {
  it('every pinned adapter package is from the ACP org, and none is vendored in-tree', () => {
    for (const pin of ADAPTER_PINS) {
      if (pin.package) expect(pin.package.startsWith(ADAPTER_SCOPE)).toBe(true);
    }
    for (const file of walk(SRC)) {
      // A vendored adapter would show up as a relative import of adapter source
      // rather than a package one.
      expect(code(file)).not.toMatch(/from ['"]\.[^'"]*claude-agent-acp/);
      expect(code(file)).not.toMatch(/from ['"]\.[^'"]*codex-acp/);
    }
  });
});

describe("§8 — no agent-callable surface reaches remediation approve's corroboration override", () => {
  it('the IPC verb surface contains nothing that approves, permits or allows an action', () => {
    // Principle V, constraint 2, carried from plan.md: the human-only approval
    // path must stay unreachable from anything an agent can invoke on its own
    // initiative. `FORBIDDEN_VERBS` names the shapes; this asserts none of them
    // is a real verb.
    for (const forbidden of FORBIDDEN_VERBS) {
      expect(IPC_VERBS as readonly string[]).not.toContain(forbidden);
    }
    expect(IPC_VERBS as readonly string[]).not.toContain('approve');
    expect(IPC_VERBS as readonly string[]).not.toContain('allowAction');
  });

  it('`installComponent` is the recorded widening, and it is boxed in (self-install §3)', () => {
    // specs/20260914-090029-edge-desktop-parity: the one panel-callable verb
    // that downloads a binary and spawns the CLI's installer. Admitted with
    // its reason beside the constant; boxed in by these four properties.
    expect(IPC_VERBS as readonly string[]).toContain('installComponent');
    expect(FORBIDDEN_VERBS as readonly string[]).not.toContain('installComponent');
    // 1. A closed enum of what can be installed.
    expect([...INSTALLABLE_COMPONENTS]).toEqual(['landfall-cli']);
    const install = code(join(SRC, 'daemon', 'harness', 'cli-install.ts'));
    // 2. The release origin, the version and the checksum source are compiled in.
    expect(install).toContain("LANDFALL_CLI_RELEASES = 'https://github.com/landfalls-ai/landfall-cli/releases/download'");
    expect(install).toMatch(/LANDFALL_CLI_VERSION = '\d+\.\d+\.\d+'/);
    expect(install).toContain("'checksums.txt'");
    // 3. The verb hands the installer a harness id and nothing else; no path,
    //    URL or argument from the renderer reaches a spawn.
    const verbs = code(join(SRC, 'daemon', 'ipc', 'write-verbs.ts'));
    expect(verbs).toMatch(/deps\.installComponent\(id as InstallableComponent, harnessId\)/);
    expect(verbs).not.toMatch(/params\.(url|path|command|args)/);
    // 4. The spawned command is the CLI's own installer with a fixed argv.
    expect(install).toContain("['install', '--yes', '--only', harnessId]");
  });

  it('nothing in src/ calls a remediation approval or a corroboration override', () => {
    for (const file of walk(SRC)) {
      const source = code(file);
      expect(source).not.toMatch(/corroborationOverride|overrideCorroboration/);
      expect(source).not.toMatch(/remediation\/.*\/approve/);
    }
  });

  it('a `require-human` guardrail routes to a human and NEVER auto-approves', () => {
    // Principle V, in the one place an automated approval would be easiest to
    // write: `pdp.ts` has no branch that answers a permission request with an
    // allow on a rule's behalf.
    const pdp = code(join(SRC, 'daemon', 'guardrails', 'pdp.ts'));
    expect(pdp).not.toMatch(/outcome:\s*['"]auto-approve['"]/);
    const proxy = code(join(ACP_DIR, 'proxy.ts'));
    // The only option the proxy ever SELECTS itself is a reject.
    expect(proxy).toMatch(/pickOption\(params,\s*'reject'\)/);
    expect(proxy).not.toMatch(/pickOption\(params,\s*'allow'\)/);
  });
});

describe('T149 — the Full tier is its own PROCESS, and it starts without the daemon', () => {
  const entry = code(join(SRC, 'acp-agent', 'main.ts'));

  it('imports no part of the daemon\'s entrypoint', () => {
    // ⚠️ IN ACP THE CLIENT SPAWNS THE AGENT. Edge presents itself as an AGENT
    // toward the editor (§0 Correction 1), so the EDITOR spawns this — launchd
    // spawns the daemon, and the two lifecycles are independent. Importing
    // `daemon/main.ts` would pull the mirror, the lock and the reaper into a
    // process the editor starts and stops, and a second `EdgeDaemon` would fight
    // the first for the single-instance lock.
    expect(entry).not.toMatch(/from ['"][^'"]*daemon\/main['"]/);
    expect(entry).not.toContain('EdgeDaemon');
  });

  it('does not open the local mirror — the daemon is its single owner', () => {
    // `data-model.md` §10, and the CLI's own spool comment: a store that
    // "assumes a single owner per file and takes no cross-process lock" must
    // have exactly one writer. The rules arrive over the daemon's SOCKET instead.
    expect(entry).not.toContain('MirrorStore');
    expect(entry).not.toContain('KeychainMirrorKeyStore');
    expect(entry).toContain("call<Aged<unknown>>('guardrails')");
  });

  it('degrades — loudly — rather than failing when the daemon is absent (FR-040, SC-012)', () => {
    // ⚠️ FAIL OPEN ON ABSENCE, AND SAY SO. This process has no panel to show a
    // guardrail-inactive badge in, so the sentence goes to stderr where the
    // editor shows it. A guardrail whose absence is silent is the one lie T171
    // exists to prevent.
    expect(entry).toContain('DaemonUnavailableError');
    expect(entry).toContain('GUARDRAILS ARE OFF');
  });

  it('is a real build entry, not just a file', () => {
    const config = readFileSync(join(__dirname, '..', 'electron.vite.config.ts'), 'utf8');
    expect(config).toContain("'acp-agent': r('src/acp-agent/main.ts')");
  });

  it('mcp-serve opens stdio and the daemon socket, and NEVER an HTTP or WebSocket transport (T031)', () => {
    // The tool server is declared on every Full-tier session. If it ever grew
    // a network transport, an ACP session would have a network hop beside it
    // that §0's boundary forbids — and the SDK ships HTTP transports one import
    // away, which is why this is asserted rather than assumed.
    const source = code(join(SRC, 'mcp-serve', 'main.ts'));
    expect(source).toContain('@modelcontextprotocol/sdk/server/stdio.js');
    expect(source).not.toMatch(/streamableHttp|sse\.js|WebSocket|node:http|node:https|\bfetch\s*\(/);
    // No zod either: the SDK's own request schemas are the only validation.
    expect(source).not.toMatch(/from ['"]zod['"]/);
    // And no token ever crosses it: it holds a DaemonRpcClient, not a session.
    expect(source).not.toMatch(/accessToken|Bearer/);
  });

  it('and so is mcp-serve, the tool server session/new declares (T019)', () => {
    // `daemon/acp/mcp-servers.ts` has declared `<edge binary> mcp-serve` on
    // every Full-tier session since T168; until the Buzz integration nothing
    // built it. The entry existing is what makes the declaration honest.
    const config = readFileSync(join(__dirname, '..', 'electron.vite.config.ts'), 'utf8');
    expect(config).toContain("'mcp-serve': r('src/mcp-serve/main.ts')");
    expect(code(join(SRC, 'mcp-serve', 'main.ts'))).not.toMatch(/from ['"][^'"]*daemon\/main['"]/);
  });
});

describe('§4 — capture is a SIDE EFFECT and never sits in the forwarding path (FR-013)', () => {
  it('a throwing capture sink does not break the forward', async () => {
    const update = {
      sessionUpdate: 'tool_call_update' as const,
      toolCallId: 't1',
      status: 'completed' as const,
      name: 'Bash',
      rawInput: { command: 'grep -r origin .' },
    };
    const harness = wireHarness(
      {
        onCapture: () => {
          throw new Error('capture blew up');
        },
      },
      { updates: [update] },
    );
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });
    const result = await harness.editor.agent.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: 'text', text: 'go' }],
    });

    // The investigator's turn completed and the editor still saw the update.
    expect(result.stopReason).toBe('end_turn');
    expect(harness.editor.observed.updates).toHaveLength(1);
    harness.destroy();
  });
});
