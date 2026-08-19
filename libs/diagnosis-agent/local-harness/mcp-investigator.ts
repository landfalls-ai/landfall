// mcp-investigator.ts — User Story 4 (feature 119, T029): the "additional
// investigator" is the real, installed `landfall-cli` binary (`landfall serve`),
// spawned as a child process and driven over stdio JSON-RPC MCP — reusing the same
// pattern `apps/core-api/test/integration/mcp-bridge.ts` already implements
// (research.md R4), not a spawned Claude Code agent (which would violate SC-001's
// "single command, no manual steps").
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { dirname, resolve } from 'node:path';
import { api, CORE_API_BASE_URL } from './bootstrap';
import { resolveLandfallCliBin } from './bootstrap';

/** Drive a spawned `landfall serve` over newline-delimited JSON-RPC (stdio MCP) —
 * identical wire protocol to `apps/core-api/test/integration/mcp-bridge.ts`'s
 * `McpProcess`, reimplemented here (not imported) since that file lives under
 * `apps/core-api/test/` and isn't published as a library this lib can depend on;
 * the mechanism is reused, the code is duplicated by necessity, not by choice. */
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
    const bin = resolveLandfallCliBin();
    const child = spawn(process.execPath, [bin, 'serve'], {
      cwd: dirname(bin),
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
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
