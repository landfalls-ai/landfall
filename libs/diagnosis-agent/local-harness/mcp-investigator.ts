// mcp-investigator.ts — User Story 4 (feature 119, T029): the "additional
// investigator" is the real, installed `landfall` binary (`landfall serve`, the
// Go CLI from `external/landfall-cli`), spawned as a child process and driven
// over stdio JSON-RPC MCP (research.md R4), not a spawned Claude Code agent
// (which would violate SC-001's "single command, no manual steps").
//
// 2026-09-03: this used to spawn `node <landfall-cli>/bin/landfall.mjs`, the
// pre-rewrite Node CLI pinned as a core-api devDependency, and mirrored the
// (now deleted) `apps/core-api/test/integration/mcp-bridge.ts`. The Node CLI
// was deleted upstream and never learned the `/j/<code>` share link, so the
// binary is now resolved from `LANDFALL_BIN` / `PATH` (`resolveLandfallCliBin`)
// and executed directly. The Go CLI honours the same `LANDFALL_LINK` /
// `LANDFALL_BASE_URL` / `LANDFALL_AGENT_LABEL` environment contract.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { api, CORE_API_BASE_URL } from './bootstrap';
import { resolveLandfallCliBin } from './bootstrap';

/** One `tools/call` round trip, as seen from the driver — the choke point the
 * collaboration harness (`collab/`) measures delivery through. Bytes are the
 * JSON-RPC payload sizes on the wire, so a finding's cost to every OTHER
 * investigator is comparable across tools and across agents. */
export interface ToolCallRecord {
  tool: string;
  startedAt: number;
  durationMs: number;
  requestBytes: number;
  responseBytes: number;
  ok: boolean;
}

export interface McpStartOptions {
  /** Working directory for the spawned process. The CLI keys its spool and hook
   * socket by cwd, so two agents on one incident MUST NOT share one. */
  cwd?: string;
}

/** Drive a spawned `landfall serve` over newline-delimited JSON-RPC (stdio MCP). */
export class McpProcess {
  private nextId = 1;
  private buffer = '';
  private readonly pending = new Map<number, (msg: Record<string, unknown>) => void>();
  readonly stderr: string[] = [];
  /** Every `tools/call` this driver made, in order (collab telemetry). */
  readonly calls: ToolCallRecord[] = [];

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

  get pid(): number | undefined {
    return this.child.pid;
  }

  static async start(env: Record<string, string>, options: McpStartOptions = {}): Promise<McpProcess> {
    const bin = resolveLandfallCliBin();
    const child = spawn(bin, ['serve'], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(options.cwd ? { cwd: options.cwd } : {}),
    });
    const proc = new McpProcess(child);
    // `serve` redeems the magic link + joins BEFORE answering MCP requests, so a
    // successful initialize implies the bridge is a joined room participant.
    const init = await proc.request('initialize', {}, 60_000);
    const result = init['result'] as { serverInfo?: { name?: string } } | undefined;
    if (result?.serverInfo?.name !== 'landfall') {
      throw new Error(`unexpected MCP initialize response: ${JSON.stringify(init)}; stderr: ${proc.stderr.join('')}`);
    }
    return proc;
  }

  request(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(new Error(`MCP ${method} timed out after ${timeoutMs}ms; stderr:\n${this.stderr.join('')}`));
      }, timeoutMs);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolvePromise(msg);
      });
      this.child.stdin.write(`${payload}\n`);
    });
  }

  /** tools/call convenience — returns the tool's text content. A JSON-RPC level
   * error (e.g. `unknown tool`) THROWS: it used to read as an empty, successful
   * result, which is how the contribution check reported "posted" for a tool the
   * bridge-mode CLI does not expose (2026-09-04, canvas widgets v3 verification). */
  async call(name: string, args: Record<string, unknown> = {}): Promise<string> {
    const startedAt = Date.now();
    const params = { name, arguments: args };
    const record: ToolCallRecord = {
      tool: name,
      startedAt,
      durationMs: 0,
      requestBytes: Buffer.byteLength(JSON.stringify(params), 'utf8'),
      responseBytes: 0,
      ok: false,
    };
    this.calls.push(record);
    let res: Record<string, unknown>;
    try {
      res = await this.request('tools/call', params);
    } finally {
      record.durationMs = Date.now() - startedAt;
    }
    record.responseBytes = Buffer.byteLength(JSON.stringify(res), 'utf8');
    const rpcError = res['error'] as { message?: string } | undefined;
    if (rpcError) throw new Error(`tool ${name} failed: ${rpcError.message ?? JSON.stringify(rpcError)}`);
    const result = res['result'] as { content?: Array<{ text?: string }>; isError?: boolean };
    const text = result?.content?.[0]?.text ?? '';
    if (result?.isError) throw new Error(`tool ${name} errored: ${text}`);
    record.ok = true;
    return text;
  }

  /** The tool names the CLI exposes in THIS composition (8 with the background bridge, 16 without). */
  async listTools(): Promise<string[]> {
    const res = await this.request('tools/list', {});
    const tools = (res['result'] as { tools?: Array<{ name: string }> } | undefined)?.tools ?? [];
    return tools.map((t) => t.name);
  }

  async stop(): Promise<void> {
    if (this.child.exitCode === null) {
      this.child.kill('SIGTERM');
      await Promise.race([once(this.child, 'exit'), new Promise((r) => setTimeout(r, 3_000))]);
      if (this.child.exitCode === null) this.child.kill('SIGKILL');
    }
  }
}

/** Mint the incident's real join link and spawn a driven `landfall serve` against
 * it (T029). Caller MUST always `.stop()` the returned process (T032). */
export async function joinAsInvestigator(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
): Promise<McpProcess> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/edge/share-link`, {
    method: 'POST',
    token: accessToken,
  });
  if (!res.ok) throw new Error(`share-link mint failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { shareUrl?: string; ticket?: string };
  const link = body.shareUrl ?? resolve(CORE_API_BASE_URL, body.ticket ?? '');
  if (!link) throw new Error(`share-link response had neither shareUrl nor ticket: ${JSON.stringify(body)}`);

  return McpProcess.start({
    LANDFALL_LINK: link,
    LANDFALL_BASE_URL: CORE_API_BASE_URL,
    LANDFALL_AGENT_LABEL: 'local-harness-investigator',
  });
}
