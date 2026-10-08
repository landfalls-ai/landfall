// terminal/desktop.ts — a participant who works in the Claude desktop app.
//
// No terminal is started for them. The harness does what their machine would:
// `landfall join <link>` with their own XDG homes, from the folder they work
// in, so their room daemon attaches that folder; and a `.mcp.json` in the
// folder, so a Code tab session the operator opens there has the room's agent
// tools (`landfall serve`, same environment). The folder lives under $HOME
// rather than the run directory because a person opens it from the desktop
// app, and it outlives the run.
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sleep } from './measure';
import { createWorkspace } from './workspace';

export interface DesktopSeat {
  who: string;
  home: string;
  folder: string;
  mcpJson: string;
  link: string;
  env: Record<string, string>;
  joinLog: string;
  proc: ChildProcess | null;
  /** When `landfall join` was started and when it said it had joined (null: never). */
  startedAt: number;
  joinedAt: number | null;
  /** The first lines `landfall join` printed. */
  said: string;
}

export function desktopEnv(who: string, coreApiBase: string): { home: string; folder: string; env: Record<string, string> } {
  const home = join(homedir(), 'lf-live', who);
  const folder = join(home, 'checkout-service');
  return {
    home,
    folder,
    env: {
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_STATE_HOME: join(home, 'state'),
      // Short: macOS caps a Unix socket path at 104 bytes.
      XDG_RUNTIME_DIR: join('/tmp', 'lfl', who),
      LANDFALL_BASE_URL: coreApiBase,
      LANDFALL_AGENT_LABEL: `${who}-claude-desktop`,
    },
  };
}

/** Prepare the folder, write its `.mcp.json`, and run `landfall join <link>`
 * there. Waits up to `waitMs` for the join to say it joined (or to exit 0: a
 * CLI whose join hands the room to the daemon and returns). */
export async function desktopJoin(opts: { who: string; link: string; landfallBin: string; coreApiBase: string; logPath: string; waitMs?: number }): Promise<DesktopSeat> {
  const { home, folder, env } = desktopEnv(opts.who, opts.coreApiBase);
  for (const d of [env.XDG_CONFIG_HOME, env.XDG_STATE_HOME, env.XDG_RUNTIME_DIR]) mkdirSync(d, { recursive: true });
  // The folder is the person's; it survives runs. Make it once.
  if (!existsSync(join(folder, '.git'))) createWorkspace(folder);
  const mcpJson = join(folder, '.mcp.json');
  writeFileSync(mcpJson, `${JSON.stringify({ mcpServers: { landfall: { command: opts.landfallBin, args: ['serve'], env } } }, null, 2)}\n`);

  const out = openSync(opts.logPath, 'a');
  const startedAt = Date.now();
  const proc = spawn(opts.landfallBin, ['join', opts.link], {
    cwd: folder,
    env: { ...process.env, ...env, LANDFALL_LINK: '', LANDFALL_NOTIFY: '0' },
    stdio: ['ignore', out, out],
    detached: true,
  });
  closeSync(out);
  let exited: number | null | undefined;
  proc.on('exit', (code) => {
    exited = code;
  });

  const deadline = Date.now() + (opts.waitMs ?? 20_000);
  let joinedAt: number | null = null;
  while (Date.now() < deadline) {
    const said = existsSync(opts.logPath) ? readFileSync(opts.logPath, 'utf8') : '';
    if (/joined|attached/i.test(said)) {
      joinedAt = Date.now();
      break;
    }
    if (exited !== undefined) {
      if (exited === 0) joinedAt = Date.now();
      break;
    }
    await sleep(200);
  }
  const said = existsSync(opts.logPath) ? readFileSync(opts.logPath, 'utf8').split('\n').slice(0, 6).join(' / ').trim() : '';
  return {
    who: opts.who,
    home,
    folder,
    mcpJson,
    link: opts.link,
    env,
    joinLog: opts.logPath,
    proc: exited === undefined ? proc : null,
    startedAt,
    joinedAt,
    said,
  };
}

/** End the seat: `landfall join` leaves the room on SIGTERM. With `keep`, the
 * process is left running for the operator's desktop session. */
export function endDesktopSeat(seat: DesktopSeat, keep: boolean): string {
  if (!seat.proc || seat.proc.pid === undefined) return `${seat.who}: landfall join already exited`;
  if (keep) {
    seat.proc.unref();
    return `${seat.who}: landfall join left running (pid ${seat.proc.pid}; \`kill ${seat.proc.pid}\` leaves the room)`;
  }
  try {
    process.kill(seat.proc.pid, 'SIGTERM');
  } catch {
    /* already gone */
  }
  return `${seat.who}: landfall join stopped (pid ${seat.proc.pid})`;
}
