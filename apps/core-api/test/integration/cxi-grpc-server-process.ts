// cxi-grpc-server-process.ts — spawn/health-check/teardown for a REAL,
// separate OS process running cxi-grpc-server.main.ts (feature 118,
// research.md R8). A spawn / wait-for-readiness / clean-teardown harness (the
// deleted `mcp-bridge.ts` once had the same shape; the edge specs now join over
// HTTP via `edge-join.ts` instead of a child process) that spawns via `ts-node --project
// apps/core-api/tsconfig.app.json -r tsconfig-paths/register` — the EXACT
// command apps/core-api/project.json's own `serve` target already uses for
// core-api's normal HTTP server — rather than a prebuilt bundle, since
// cxi-grpc-server.main.ts has no build artifact in the fast test loop (M1 is
// a separate, later task: a real production webpack build).
//
// This is deliberately a REAL separate process, not an in-process gRPC
// server bound to a local socket within the same Jest worker (spec.md's own
// Clarifications session, Q2) — the whole point of this feature is proving
// the OUT-OF-PROCESS form's actual failure modes (a crashed/slow process, a
// stale socket file, connection-refused), which an in-process shortcut
// cannot exercise.
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';
import { once } from 'node:events';
import { existsSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const MAIN_TS = resolve(REPO_ROOT, 'apps', 'core-api', 'src', 'edge', 'cxi-grpc-server.main.ts');

export class CxiGrpcServerProcess {
  readonly stderr: string[] = [];
  readonly stdout: string[] = [];

  private constructor(
    private readonly child: ChildProcessByStdio<null, Readable, Readable>,
    readonly endpoint: string,
    private readonly socketPath: string,
  ) {}

  /** Spawns the real server process, waits for its socket file to appear
   * (proof the gRPC server is bound and listening), and returns a handle.
   * `socketPath`, when supplied, lets a caller restart a server at the SAME
   * path a client already has a channel open against — the recovery-after-
   * restart scenario spec.md's own Edge Cases names ("a transient outage
   * must not require a core-api restart"), otherwise untestable since every
   * default-path spawn would otherwise get a fresh, never-before-seen
   * endpoint. */
  static async start(env: Record<string, string> = {}, socketPath?: string): Promise<CxiGrpcServerProcess> {
    const resolvedSocketPath = socketPath ?? resolve(tmpdir(), `cxi-grpc-test-${randomUUID()}.sock`);
    const endpoint = `unix://${resolvedSocketPath}`;

    const child = spawn(
      'pnpm',
      ['exec', 'ts-node', '--project', 'apps/core-api/tsconfig.app.json', '-r', 'tsconfig-paths/register', MAIN_TS],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          ...env,
          CONTEXT_DRIVER: 'grpc',
          CXI_ENDPOINT: endpoint,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const proc = new CxiGrpcServerProcess(child, endpoint, resolvedSocketPath);
    child.stdout.on('data', (chunk: Buffer) => proc.stdout.push(chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => proc.stderr.push(chunk.toString('utf8')));

    await proc.waitForSocket(30_000);
    return proc;
  }

  private async waitForSocket(timeoutMs: number): Promise<void> {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      if (this.child.exitCode !== null) {
        throw new Error(
          `cxi-grpc-server exited early (code ${this.child.exitCode}) before its socket appeared.\n` +
            `stdout:\n${this.stdout.join('')}\nstderr:\n${this.stderr.join('')}`,
        );
      }
      if (existsSync(this.socketPath)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    // Found by Fable review (post-merge): without this, a slow boot on a
    // loaded CI machine both fails the suite AND orphans a live server
    // process — one still holding the tmpdir socket, a Postgres connection,
    // and (EventsModule starts it unconditionally) a running
    // OutboxRelayWorker that keeps relaying against the ephemeral test
    // database for the rest of the container's life, able to interfere with
    // later specs in the same run.
    await this.stop();
    throw new Error(
      `cxi-grpc-server socket did not appear at ${this.socketPath} within ${timeoutMs}ms.\n` +
        `stdout:\n${this.stdout.join('')}\nstderr:\n${this.stderr.join('')}`,
    );
  }

  /** Kills the process (SIGTERM, escalating to SIGKILL) and unlinks the
   * socket file — mirrors what the real server's own stale-socket cleanup
   * does on its NEXT start, done here so a test run leaves nothing behind. */
  async stop(): Promise<void> {
    if (this.child.exitCode === null) {
      this.child.kill('SIGTERM');
      await Promise.race([once(this.child, 'exit'), new Promise((r) => setTimeout(r, 3_000))]);
      if (this.child.exitCode === null) this.child.kill('SIGKILL');
    }
    if (existsSync(this.socketPath)) {
      try {
        unlinkSync(this.socketPath);
      } catch {
        /* already gone */
      }
    }
  }
}
