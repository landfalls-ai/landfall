// daemon-process.ts — spawn the Edge daemon as a REAL, separate OS process.
//
// The dev in-process mode (`panel/main.ts`'s `startInProcessDaemonForDev`)
// structurally cannot prove what T026 has to prove: that killing the panel
// leaves the daemon untouched. If the daemon lives inside the panel, killing
// the panel kills the daemon, and a test written against that configuration
// would assert the opposite of the requirement while passing.
//
// Spawned via `ts-node --project apps/edge/tsconfig.app.json`, the same shape
// `apps/core-api/test/integration/cxi-grpc-server-process.ts` already uses for
// the same reason (no build artifact in the fast test loop).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const RUNNER = resolve(__dirname, 'daemon-runner.ts');

export interface SpawnedDaemon {
  child: ChildProcess;
  socketPath: string;
  stderr: string[];
  stop(): Promise<void>;
}

/** Waits for the socket file to exist — proof the daemon is bound and
 * listening, rather than a sleep that is either flaky or slow. */
async function waitForSocket(path: string, child: ChildProcess, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (existsSync(path)) return;
    if (child.exitCode !== null) {
      throw new Error(`daemon exited early with code ${child.exitCode}`);
    }
    if (Date.now() > deadline) throw new Error(`daemon socket never appeared at ${path}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export async function startDaemonProcess(stateDir: string, socketPath: string): Promise<SpawnedDaemon> {
  const stderr: string[] = [];
  const child = spawn(
    'pnpm',
    ['exec', 'ts-node', '--project', 'apps/edge/tsconfig.app.json', RUNNER],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        LANDFALL_EDGE_TEST_STATE_DIR: stateDir,
        LANDFALL_EDGE_TEST_SOCKET: socketPath,
        // ts-node under `module: ESNext` needs CommonJS for a plain `node`
        // parent; the app tsconfig is a bundler config, so override just the
        // module system for this spawn.
        TS_NODE_COMPILER_OPTIONS: JSON.stringify({ module: 'commonjs', moduleResolution: 'node' }),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => stderr.push(chunk));
  child.stdout?.resume();

  await waitForSocket(socketPath, child);

  return {
    child,
    socketPath,
    stderr,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await new Promise<void>((r) => {
        const t = setTimeout(() => {
          child.kill('SIGKILL');
          r();
        }, 5_000);
        child.once('exit', () => {
          clearTimeout(t);
          r();
        });
      });
    },
  };
}
