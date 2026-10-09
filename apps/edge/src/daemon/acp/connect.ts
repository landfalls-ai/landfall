// connect.ts — the one place the ACP SDK's connection classes are constructed
// (Landfall Edge T149's composition seam; `contracts/acp-extension.md` §0
// Correction 1).
//
// ⚠️ SEPARATE FROM `proxy.ts` ON PURPOSE, AND THE SPLIT IS LOAD-BEARING TWICE.
//
//   1. `proxy.ts` holds the forwarding RULES and imports the SDK for TYPES
//      ONLY. That is what lets `us6-*.spec.ts` drive the whole rule set against
//      a fake adapter — no subprocess, no model credential, no network — while
//      still exercising the real code the daemon runs.
//   2. This file holds the TRANSPORT, so "which transports Edge uses" is one
//      short file a reviewer can read whole. §0's hard constraint is that no ACP
//      frame ever crosses the network; the way to keep that checkable is to have
//      exactly one file that could break it.
//
// ⚠️ STABLE `"."` ENTRYPOINT ONLY. Everything under the SDK's `./experimental/`
// — protocol v2, `./experimental/http-client`, `./experimental/ws-client`,
// `./experimental/server` — is out of scope for v1 and is what a network hop
// would have to come from. `us6-contract-prohibited.spec.ts` asserts no file
// under `src/` imports any of them.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { Readable, Writable } from 'node:stream';

import { AgentSideConnection, ClientSideConnection, ndJsonStream, type Stream } from '@agentclientprotocol/sdk';

import type { AdapterLaunch } from './adapters';
import type { AcpProxy } from './proxy';

/**
 * A bidirectional byte pipe, in Node terms.
 *
 * `output` is what Edge WRITES to (the peer's input); `input` is what Edge
 * READS from. Named this way round because `ndJsonStream(output, input)` takes
 * them in that order and the two are trivially swappable — a swap produces a
 * connection that hangs with no error, which is the worst possible failure mode
 * for a transport.
 */
export interface BytePipe {
  output: NodeJS.WritableStream;
  input: NodeJS.ReadableStream;
}

/** Turn a Node duplex pair into the SDK's Web-streams `Stream`. */
export function ndJsonStreamFrom(pipe: BytePipe): Stream {
  return ndJsonStream(
    Writable.toWeb(pipe.output as Writable) as WritableStream<Uint8Array>,
    Readable.toWeb(pipe.input as Readable) as ReadableStream<Uint8Array>,
  );
}

export interface ConnectedProxy {
  /** Edge as an AGENT toward the editor. */
  editorConnection: AgentSideConnection;
  /** Edge as a CLIENT toward the adapter. */
  adapterConnection: ClientSideConnection;
}

/**
 * Wire a proxy between two byte pipes.
 *
 * ⚠️ THE ADAPTER CONNECTION IS BUILT FIRST, AND THAT ORDER IS NOT COSMETIC. The
 * editor-facing `Agent` handlers forward INTO the adapter, so binding the editor
 * side first would leave a window in which the editor could send `initialize`
 * and Edge would have nothing to forward it to — a race that only shows up when
 * an editor is fast, which is to say in production and not in a test.
 */
export function connectProxy(
  proxy: AcpProxy,
  pipes: { editor: BytePipe; adapter: BytePipe },
): ConnectedProxy {
  const adapterConnection = new ClientSideConnection(
    () => proxy.clientHandlers(),
    ndJsonStreamFrom(pipes.adapter),
  );
  proxy.bind({ adapter: adapterConnection });

  const editorConnection = new AgentSideConnection(
    () => proxy.agentHandlers(),
    ndJsonStreamFrom(pipes.editor),
  );
  proxy.bind({ editor: editorConnection });

  return { editorConnection, adapterConnection };
}

/**
 * Spawn a pinned adapter (`adapters.ts`) as a stdio subprocess.
 *
 * ⚠️ `stdio: ['pipe','pipe','pipe']` — THE ADAPTER'S STDERR IS NOT INHERITED.
 * An adapter that writes a warning to a shared stderr would interleave with the
 * daemon's own log under launchd, and worse, an adapter that wrote to stdout
 * outside the protocol would corrupt the ndjson frame stream. Keeping all three
 * piped means the protocol channel is exactly one stream and nothing else can
 * land in it.
 *
 * ⚠️ AND `env` IS THE PARENT'S, UNFILTERED. The adapter needs the investigator's
 * own model credentials to do its job (FR-034: Edge never holds them, and the
 * corollary is that Edge must not filter the environment that carries them
 * either — a stripped env is an adapter that cannot authenticate, presented to
 * the investigator as "Landfall broke my harness"). `adapterEnv` ADDS to it
 * and touches exactly one existing variable, `ELECTRON_RUN_AS_NODE`, which is
 * Electron's and not the investigator's: set for a bundled adapter (the app's
 * own binary must run it as Node), removed for anything else (a native
 * adapter such as `cursor agent acp` is not Electron, and a daemon started by
 * launchd carries the variable in its environment).
 */
export function spawnAdapter(launch: Pick<AdapterLaunch, 'command' | 'args' | 'kind' | 'env'>): ChildProcessWithoutNullStreams {
  return spawn(launch.command, launch.args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: adapterEnv(launch),
  });
}

/** The adapter's environment, as data (T083; `us6-fallback.spec.ts`). */
export function adapterEnv(
  launch: Pick<AdapterLaunch, 'kind' | 'env'>,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, ...launch.env };
  if (launch.kind === 'bundled') env.ELECTRON_RUN_AS_NODE = '1';
  else delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

/** The byte pipe for a spawned adapter: write to its stdin, read from its
 * stdout. */
export function pipeFor(child: ChildProcessWithoutNullStreams): BytePipe {
  return { output: child.stdin, input: child.stdout };
}
