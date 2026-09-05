// fake-buzz-acp.ts — a scripted stand-in for Buzz Desktop's `buzz-acp` harness
// (feature 20260905-104436-buzz-acp-integration, T029; research.md R1).
//
// ⚠️ IT REPRODUCES THE CLIENT SEQUENCE THE REAL HARNESS SENDS, ON THE SDK'S OWN
// CONNECTION CLASS. `buzz-acp` is an ACP client: it calls `initialize`, then
// `session/new` with `cwd = $AGENT_CWD`, an EMPTY `mcpServers` array (unless a
// persona declares some) and `_meta.sessionTitle` when `--session-title` is
// set, then `session/prompt` per @mention with the `[System]` persona prefix
// and the message text. Those three frames, in that order, over `ndJsonStream`
// framing, are what `landfall-edge acp` must handle when Buzz spawns it — so a
// spec drives them through the real `startAcpAgent` rather than through a
// hand-built `AcpProxy`.
//
// ⚠️ WHAT IT DOES NOT DO: model anything Buzz does AFTER the agent replies
// (posting to a relay, threading, presence). Those never reach Edge, so a
// fake that grew them would be testing Buzz, not Landfall.
import { PassThrough } from 'node:stream';

import type { NewSessionResponse, PromptResponse } from '@agentclientprotocol/sdk';

import { ndJsonStreamFrom, type BytePipe } from '../../src/daemon/acp/connect';
import { startAcpAgent, type AcpAgentHandle, type AcpAgentPorts } from '../../src/acp-agent/main';
import { FakeAdapter, FakeEditor, type FakeAdapterOptions } from './acp-harness';

/** Two `BytePipe`s wired back to back — the same crossover `us6-full-tier-
 * records.spec.ts` builds, kept here so every Buzz spec shares one copy. */
export function bytePipePair(): { a: BytePipe; b: BytePipe; destroy(): void } {
  const aToB = new PassThrough();
  const bToA = new PassThrough();
  return {
    a: { output: aToB, input: bToA },
    b: { output: bToA, input: aToB },
    destroy(): void {
      aToB.destroy();
      bToA.destroy();
    },
  };
}

export interface FakeBuzzAcpOptions {
  /** The daemon socket `landfall-edge acp` talks to. A path with nothing
   * listening is the daemon-absent case. */
  socketPath: string;
  /** `buzz-acp --session-title`; rides `session/new._meta`. Set by default,
   * because that is the signal `acp-agent` reads to know Buzz spawned it. */
  sessionTitle?: string | null;
  /** `LANDFALL_EDGE_HOST`. */
  host?: string;
  adapter?: FakeAdapterOptions;
  onHostRefusal?: AcpAgentPorts['onHostRefusal'];
  log?: (message: string, error?: unknown) => void;
}

export interface FakeBuzzAcp {
  editor: FakeEditor;
  adapter: FakeAdapter;
  agent: AcpAgentHandle;
  refusals: string[];
  initialize(): Promise<void>;
  /** `session/new` as `buzz-acp` sends it: cwd, empty mcpServers, the title. */
  newSession(): Promise<NewSessionResponse>;
  /** `session/prompt` as `buzz-acp` sends it: the `[System]` persona prefix is
   * part of the text, not a separate block. */
  prompt(sessionId: string, text: string, persona?: string): Promise<PromptResponse>;
  destroy(): void;
}

/**
 * Spawn `startAcpAgent` the way `buzz-acp` would, with the two pipes injected.
 */
export async function startFakeBuzzAcp(options: FakeBuzzAcpOptions): Promise<FakeBuzzAcp> {
  const adapterPipe = bytePipePair();
  const editorPipe = bytePipePair();
  const refusals: string[] = [];

  const adapter = new FakeAdapter(options.adapter ?? {});
  adapter.connect(ndJsonStreamFrom(adapterPipe.b));

  const agent = await startAcpAgent(
    {
      harnessId: 'claude-code',
      socketPath: options.socketPath,
      edgeBinary: '/usr/local/bin/landfall-edge',
      ...(options.host ? { host: options.host } : {}),
    },
    options.log ?? (() => undefined),
    {
      editor: editorPipe.a,
      openAdapter: () => ({ pipe: adapterPipe.a, stop: () => adapterPipe.destroy() }),
      onHostRefusal: (reason) => {
        refusals.push(reason);
        options.onHostRefusal?.(reason);
      },
    },
  );

  const editor = new FakeEditor();
  editor.connect(ndJsonStreamFrom(editorPipe.b));

  const sessionTitle = options.sessionTitle === undefined ? 'Landfall' : options.sessionTitle;

  return {
    editor,
    adapter,
    agent,
    refusals,
    initialize: async () => {
      await editor.agent.initialize({
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
      });
    },
    newSession: () =>
      editor.agent.newSession({
        cwd: '/tmp/buzz-agent',
        mcpServers: [],
        ...(sessionTitle ? { _meta: { sessionTitle } } : {}),
      }),
    prompt: (sessionId, text, persona) =>
      editor.agent.prompt({
        sessionId,
        prompt: [{ type: 'text', text: persona ? `[System]\n${persona}\n\n${text}` : text }],
      }),
    destroy: () => {
      agent.stop();
      adapterPipe.destroy();
      editorPipe.destroy();
    },
  };
}
