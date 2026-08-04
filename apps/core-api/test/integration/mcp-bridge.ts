// mcp-bridge.ts — drive the REAL `landfall serve` binary from an integration spec.
//
// Extracted from edge-live-investigation.integration-spec.ts (feature 021) when
// a second spec needed the same harness (story #198 / task #247). Both specs
// prove things about what an edge agent actually sees, and neither claim is
// worth much against a hand-rolled HTTP client: the point is that the binary a
// customer installs reads the incident through the surface we think it does.
//
// Feature 050: `landfall-cli` lives in its own public repo, installed here as a
// git-pinned devDependency rather than a monorepo-relative path — see
// specs/050-extract-cli-homebrew/research.md R4 for why (it's a better
// regression gate this way, proving the exact artifact customers install
// actually works, not an internal copy that could silently diverge from it).
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { dirname, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';

export const LANDFALL_BIN = resolve(
  dirname(require.resolve('landfall-cli/package.json')),
  'bin',
  'landfall.mjs',
);

/** The base URL a listening Nest app is reachable on (needs `app.listen()`). */
export function baseUrlOf(app: INestApplication): string {
  const address = app.getHttpServer().address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

/** Drive a spawned `landfall serve` over newline-delimited JSON-RPC (stdio MCP). */
export class McpProcess {
  private nextId = 1;
  private buffer = '';
  private readonly pending = new Map<number, (msg: Record<string, unknown>) => void>();
  readonly stderr: string[] = [];

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      let nl: number;
      while ((nl = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as { id?: number };
          if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
            const done = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            done(msg as Record<string, unknown>);
          }
        } catch {
          /* non-JSON stdout noise — ignore */
        }
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderr.push(chunk.toString('utf8'));
    });
  }

  static async start(env: Record<string, string>): Promise<McpProcess> {
    const child = spawn(process.execPath, [LANDFALL_BIN, 'serve'], {
      cwd: dirname(LANDFALL_BIN),
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const proc = new McpProcess(child);
    // `serve` redeems the magic link + joins BEFORE answering MCP requests, so a
    // successful initialize implies the bridge is a joined room participant.
    const init = await proc.request('initialize', {}, 60_000);
    expect((init['result'] as { serverInfo?: { name?: string } }).serverInfo?.name).toBe('landfall');
    return proc;
  }

  request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 30_000,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(
          new Error(`MCP ${method} timed out after ${timeoutMs}ms; stderr:\n${this.stderr.join('')}`),
        );
      }, timeoutMs);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolvePromise(msg);
      });
      this.child.stdin.write(`${payload}\n`);
    });
  }

  /** tools/call convenience — returns the tool's text content. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<string> {
    const res = await this.request('tools/call', { name, arguments: args });
    const result = res['result'] as { content?: Array<{ text?: string }>; isError?: boolean };
    const text = result?.content?.[0]?.text ?? '';
    if (result?.isError) throw new Error(`tool ${name} errored: ${text}`);
    return text;
  }

  async stop(): Promise<void> {
    if (this.child.exitCode === null) {
      this.child.kill('SIGTERM');
      await Promise.race([once(this.child, 'exit'), new Promise((r) => setTimeout(r, 3_000))]);
      if (this.child.exitCode === null) this.child.kill('SIGKILL');
    }
  }
}
