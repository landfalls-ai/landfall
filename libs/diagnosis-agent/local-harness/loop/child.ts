// loop/child.ts — running one existing harness as a child process.
//
// The loop never reimplements a harness: it spawns the same ts-node command the
// project.json target runs (read from project.json, so the two cannot drift),
// tees stdout and stderr to the iteration's run.log as they arrive (a Beacon run
// prints for ten minutes; nothing is buffered whole), and keeps only the few
// lines it needs: the `report:` / `ledger:` paths the harness prints at the end
// and a short tail for the error message when a run dies.
//
// The child gets its own process group so a timeout, Ctrl+C or SIGTERM stops it
// AND the `landfall serve` agents it started, by group id. Never by name: the
// operator's own Claude Code MCP server is also called `landfall serve`.
import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export const REPO_ROOT = join(__dirname, '..', '..', '..', '..');
const PROJECT_JSON = join(__dirname, '..', '..', 'project.json');

/** The harnesses log `war room: <url>` as soon as the room exists (the web deep link
 * `?incident=<id>`, or the older `/incidents/<id>` path). A child that dies later never
 * writes its report, but this line says which room it left open. */
export const ROOM_LINE = /war room: \S*(?:incidents\/|incident=)([0-9a-f]{8}-[0-9a-f-]{27})/;

/** Core-api answers 429 `limit_reached` when an organization has spent a cap that is a
 * limit, not a delay: ten incidents declared by hand per rolling day (a T0 room is one),
 * two organizations per person. The harness exits with that JSON in its error; this
 * pulls the sentence out so the loop can say what happened and stop. */
export function limitRefusal(lines: string[]): string | null {
  const m = /"code":"limit_reached","message":"([^"]+)"/.exec(lines.join('\n'));
  return m ? m[1] : null;
}

/** The target's command, split into argv: `ts-node --project <tsconfig> -r tsconfig-paths/register <entry>`.
 * None of the harness targets quote anything, so a whitespace split is exact. */
export function harnessCommand(target: string, projectJson: string = PROJECT_JSON): string[] {
  const project = JSON.parse(readFileSync(projectJson, 'utf8')) as { targets?: Record<string, { options?: { command?: string } }> };
  const command = project.targets?.[target]?.options?.command;
  if (!command) throw new Error(`${projectJson} has no "${target}" target with a command`);
  return command.split(/\s+/).filter(Boolean);
}

/** Splits a stream into lines without holding it: remembers the last few lines
 * and the most recent line matching each named pattern (group 1 is the value). */
export class LineScanner {
  readonly captured: Record<string, string> = {};
  private readonly lines: string[] = [];
  private rest = '';

  constructor(
    private readonly patterns: Record<string, RegExp>,
    private readonly tailSize = 25,
  ) {}

  feed(chunk: string): void {
    const parts = (this.rest + chunk).split('\n');
    this.rest = parts.pop() ?? '';
    // A stream with no newline for 64 KB is not a log line; do not grow forever.
    if (this.rest.length > 65_536) this.rest = this.rest.slice(-65_536);
    for (const line of parts) this.line(line);
  }

  end(): void {
    if (this.rest) this.line(this.rest);
    this.rest = '';
  }

  tail(): string[] {
    return [...this.lines];
  }

  private line(raw: string): void {
    const line = raw.replace(/\r$/, '');
    this.lines.push(line);
    if (this.lines.length > this.tailSize) this.lines.shift();
    for (const [name, re] of Object.entries(this.patterns)) {
      const m = re.exec(line);
      if (m?.[1]) this.captured[name] = m[1].trim();
    }
  }
}

export interface ChildSpec {
  label: string;
  /** A project.json target: `collab-harness`, `terminal-harness`. */
  target: string;
  args: string[];
  logPath: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  patterns: Record<string, RegExp>;
  log: (line: string) => void;
  heartbeatMs?: number;
}

export interface ChildResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  wallMs: number;
  captured: Record<string, string>;
  tail: string[];
  spawnError: string | null;
}

let current: ChildProcess | null = null;

function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
      try {
        child.kill(signal);
      } catch {
        /* already gone */
      }
    }
  }
}

/** Stop the child that is running now, if any (the runner's SIGINT/SIGTERM path). */
export function stopCurrentChild(): void {
  if (current) killGroup(current, 'SIGTERM');
}

export function runChild(spec: ChildSpec): Promise<ChildResult> {
  const [bin, ...base] = harnessCommand(spec.target);
  const env: NodeJS.ProcessEnv = { ...spec.env, PATH: `${join(REPO_ROOT, 'node_modules', '.bin')}${delimiter}${spec.env.PATH ?? ''}` };
  const startedAt = Date.now();
  const out = new LineScanner(spec.patterns);
  const err = new LineScanner(spec.patterns);
  const logStream = createWriteStream(spec.logPath, { flags: 'a' });

  return new Promise<ChildResult>((resolve) => {
    let timedOut = false;
    let spawnError: string | null = null;
    const child = spawn(bin, [...base, ...spec.args], { cwd: REPO_ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    current = child;

    child.on('error', (e) => {
      spawnError = String(e);
    });
    for (const [stream, scanner] of [
      [child.stdout, out],
      [child.stderr, err],
    ] as const) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        logStream.write(chunk);
        scanner.feed(chunk);
      });
    }

    const heartbeat = setInterval(() => spec.log(`${spec.label}: still running (${Math.round((Date.now() - startedAt) / 1000)} s)`), spec.heartbeatMs ?? 30_000);
    const timer = setTimeout(() => {
      timedOut = true;
      spec.log(`${spec.label}: no result after ${Math.round(spec.timeoutMs / 1000)} s; stopping its process group`);
      killGroup(child, 'SIGTERM');
      setTimeout(() => killGroup(child, 'SIGKILL'), 10_000).unref();
    }, spec.timeoutMs);

    child.on('close', (exitCode, signal) => {
      clearInterval(heartbeat);
      clearTimeout(timer);
      out.end();
      err.end();
      if (current === child) current = null;
      logStream.end(() =>
        resolve({
          exitCode,
          signal,
          timedOut,
          wallMs: Date.now() - startedAt,
          // stdout wins over stderr for the same name: the harnesses print their result lines there.
          captured: { ...err.captured, ...out.captured },
          tail: [...err.tail(), ...out.tail()].slice(-25),
          spawnError,
        }),
      );
    });
  });
}
