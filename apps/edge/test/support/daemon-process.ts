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

/**
 * How long the spawned daemon may take to bind its socket.
 *
 * This is a STARTUP budget, not a liveness one. The child below runs through
 * `ts-node`, so before it can bind anything it type-compiles the whole daemon
 * from cold — and that cost is set by how busy the machine is, not by whether
 * the daemon works.
 *
 * A flat 30s was right for a free machine and wrong for a loaded one, which is
 * how this suite came to fail on `dev` while passing on every pull request and
 * locally. CI runs `nx affected` on a PR and `nx run-many` on a push
 * (`.github/workflows/ci.yml`), so a merge lints, typechecks and tests all 49
 * projects at once; a docs-only merge runs them from a cold Nx cache, because
 * its PR ran nothing worth caching. Under that, the compile alone outran the
 * deadline: both red runs threw "socket never appeared" and NOT "exited early",
 * so the daemon was alive and still starting each time.
 *
 * 90s on CI, well inside this suite's own 90s-and-up Jest budgets, and the old
 * 30s locally so a genuinely stuck daemon still fails fast in the edit loop.
 * The real proof of a broken daemon is the exit check below, which is immediate
 * and which no amount of load can make late.
 */
export const SOCKET_TIMEOUT_MS = process.env.CI ? 90_000 : 30_000;

/**
 * The refusal path spawns a SECOND daemon of its own, through `execFileSync`,
 * so it pays the cold compile a second time and needs its own budget.
 *
 * Never below the flat 60s it carried before these constants existed. Locally
 * `SOCKET_TIMEOUT_MS` is 30s, and handing a cold compile on a loaded laptop half
 * the slack it used to have would be this file's own bug pointed the other way:
 * a deadline that measures the machine rather than the daemon.
 */
export const SECOND_DAEMON_TIMEOUT_MS = Math.max(SOCKET_TIMEOUT_MS, 60_000);

/**
 * A Jest budget that CONTAINS a startup deadline, with room for the test's own
 * work after the daemon is up.
 *
 * It takes the deadline rather than a count of daemons because those are not the
 * same question: the refusal test starts one daemon in its body and waits
 * `SECOND_DAEMON_TIMEOUT_MS` for it, which a "two daemons" argument would
 * describe wrongly in both directions.
 *
 * The derivation is the point. A budget smaller than the deadline it contains
 * means Jest kills the test first and prints a bare timeout where the diagnosis
 * above should be, which is half of why one slow start read as six failures.
 */
export const budgetFor = (startupMs: number): number => startupMs + 30_000;

/** Waits for the socket file to exist — proof the daemon is bound and
 * listening, rather than a sleep that is either flaky or slow. */
async function waitForSocket(path: string, child: ChildProcess, timeoutMs = SOCKET_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const started = Date.now();
  for (;;) {
    if (existsSync(path)) return;
    if (child.exitCode !== null) {
      throw new Error(`daemon exited early with code ${child.exitCode}`);
    }
    if (Date.now() > deadline) {
      // Say how long was actually waited: "never appeared" alone cannot tell a
      // stuck daemon from a slow machine, which is the distinction that cost a
      // red `dev` twice.
      throw new Error(`daemon socket never appeared at ${path} after ${Math.round((Date.now() - started) / 1000)}s`);
    }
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
