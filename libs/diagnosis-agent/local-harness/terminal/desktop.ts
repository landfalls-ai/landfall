// terminal/desktop.ts — a participant who works in the Claude desktop app.
//
// No terminal is started for them, and the harness does NOT join for them. A
// share link is single-use: `landfall join <link>` from the harness redeemed
// it, so the desktop session's own join got HTTP 410 (live run, 2026-10-08).
// The harness prepares the person's machine and hands the link to the
// operator, who pastes it into a Code tab opened on the folder; the story
// waits until that agent shows in the room's presence.
//
// What it prepares, under $HOME/lf-live/<who> (it outlives the run: a person
// opens the folder from the desktop app):
//   - the folder (a small git checkout) and its `.mcp.json`, whose server is
//     named `landfall`, and enabled in the folder's settings.local.json: an
//     approved project server overrides the user-scope `landfall` server
//     (pointed at production) of the same name;
//   - `.claude/settings.local.json`, enabling that project server without a
//     prompt;
//   - the person's CLI sign-in (credentials.ts) in their own XDG config home,
//     so `landfall vote` and `/wall` act as them;
//   - `link.txt`, the share link to paste.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { writeCliCredentials } from './credentials';
import { sleep } from './measure';
import { createWorkspace } from './workspace';

/** The project MCP server's name in the folder's `.mcp.json`. */
export const DESKTOP_MCP_SERVER = 'landfall';

export interface DesktopSeat {
  who: string;
  home: string;
  folder: string;
  mcpJson: string;
  settingsJson: string;
  credentials: string;
  linkFile: string;
  link: string;
  agentLabel: string;
  env: Record<string, string>;
  /** When the link was handed over, and when the person's agent first showed
   * in the room's presence (null: it never did). */
  startedAt: number;
  joinedAt: number | null;
}

/** A presence participant, as GET …/edge/presence lists it. */
export interface PresenceParticipant {
  humanActorId?: string;
  agentInstanceId?: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: string;
  status?: string;
}

export function desktopEnv(who: string, coreApiBase: string, webBase?: string): { home: string; folder: string; env: Record<string, string> } {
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
      ...(webBase ? { LANDFALL_WEB_URL: webBase } : {}),
      LANDFALL_AGENT_LABEL: `${who}-claude-desktop`,
    },
  };
}

/** Prepare the person's folder, sign-in and link, and write the link where the
 * operator finds it. Joins nothing. */
export function prepareDesktop(opts: {
  who: string;
  link: string;
  landfallBin: string;
  coreApiBase: string;
  webBase?: string;
  accessToken: string;
  orgSlug: string;
}): DesktopSeat {
  const { home, folder, env } = desktopEnv(opts.who, opts.coreApiBase, opts.webBase);
  for (const d of [env.XDG_CONFIG_HOME, env.XDG_STATE_HOME, env.XDG_RUNTIME_DIR]) mkdirSync(d, { recursive: true });
  // The folder is the person's; it survives runs. Make it once.
  if (!existsSync(join(folder, '.git'))) createWorkspace(folder);
  const mcpJson = join(folder, '.mcp.json');
  writeFileSync(mcpJson, `${JSON.stringify({ mcpServers: { [DESKTOP_MCP_SERVER]: { command: opts.landfallBin, args: ['serve'], env } } }, null, 2)}\n`);
  mkdirSync(join(folder, '.claude'), { recursive: true });
  const settingsJson = join(folder, '.claude', 'settings.local.json');
  writeFileSync(settingsJson, `${JSON.stringify({ enableAllProjectMcpServers: true, enabledMcpjsonServers: [DESKTOP_MCP_SERVER] }, null, 2)}\n`);
  const credentials = writeCliCredentials(env.XDG_CONFIG_HOME, opts.accessToken, opts.orgSlug, env);
  const linkFile = join(home, 'link.txt');
  writeFileSync(linkFile, `${opts.link}\n`);
  return {
    who: opts.who,
    home,
    folder,
    mcpJson,
    settingsJson,
    credentials,
    linkFile,
    link: opts.link,
    agentLabel: env.LANDFALL_AGENT_LABEL,
    env,
    startedAt: Date.now(),
    joinedAt: null,
  };
}

/** Is this participant the desktop person's agent, here? Matched by the agent
 * label the folder's `.mcp.json` gives `landfall serve`, or by the person's id
 * on an agent row. */
export function isDesktopAgent(p: PresenceParticipant, seat: Pick<DesktopSeat, 'agentLabel'>, humanActorId?: string): boolean {
  if (/^(left|gone|disconnected|offline)$/i.test(p.status ?? '')) return false;
  if (p.edgeAgentLabel === seat.agentLabel) return true;
  const agentRow = (p.kind ?? '').toLowerCase() === 'agent' || (!!p.agentInstanceId && !p.agentInstanceId.startsWith('web:'));
  return !!humanActorId && p.humanActorId === humanActorId && agentRow;
}

/** Wait until the person's agent shows in the room's presence; when it first
 * did, or null after `timeoutMs`. */
export async function waitForDesktopAgent(
  seat: DesktopSeat,
  readPresence: () => Promise<PresenceParticipant[]>,
  opts: { humanActorId?: string; timeoutMs?: number; everyMs?: number } = {},
): Promise<number | null> {
  const deadline = Date.now() + (opts.timeoutMs ?? 180_000);
  while (Date.now() < deadline) {
    const participants = await readPresence().catch(() => [] as PresenceParticipant[]);
    if (participants.some((p) => isDesktopAgent(p, seat, opts.humanActorId))) {
      seat.joinedAt = Date.now();
      return seat.joinedAt;
    }
    await sleep(opts.everyMs ?? 1000);
  }
  return null;
}

/** Stop the person's room daemon and clear its saved rooms, so the Claude app's
 * incident picker starts clean (rooms a person is in come first in it, and the
 * list re-sorts). Runs `landfall daemon stop` with the seat's own environment,
 * then deletes `<XDG_RUNTIME_DIR>/landfall/daemon/state.json`. Returns what it did. */
export function resetDesktopDaemon(seat: Pick<DesktopSeat, 'env'>, landfallBin: string): string {
  const r = spawnSync(landfallBin, ['daemon', 'stop'], { env: { ...process.env, ...seat.env }, encoding: 'utf8', timeout: 30_000 });
  const stateFile = join(seat.env.XDG_RUNTIME_DIR, 'landfall', 'daemon', 'state.json');
  const had = existsSync(stateFile);
  rmSync(stateFile, { force: true });
  return `daemon stop exit ${r.status}${r.stderr?.trim() ? ` (${r.stderr.trim().slice(0, 120)})` : ''}; ${had ? 'deleted' : 'no'} ${stateFile}`;
}
