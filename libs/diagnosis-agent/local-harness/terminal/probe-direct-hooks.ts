// probe-direct-hooks.ts — proves a hook process answers from the room daemon
// ALONE (feature 20260922-local-room-daemon, T014/T016; CLI v0.8.7+).
//
// Recipe: alice's `landfall serve` joins a fresh scenario room from a scratch
// workspace on this machine's own runtime dir, so the daemon holds the room
// with an agent reader and a terminal reader for that workspace. The serve is
// then STOPPED, which removes its per-pid socket; the daemon keeps the room for
// a minute. Bob posts a chat message. `landfall hooks stop` and `landfall hooks
// user-prompt-submit` run from the workspace: with no per-pid socket left, any
// answer they give can only have come from the daemon, and the prompt hook's
// consume must move the terminal reader there.
//
//   pnpm nx run diagnosis-agent:terminal-harness-probe
//   (ts-node ... libs/diagnosis-agent/local-harness/terminal/probe-direct-hooks.ts)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { checkCoreApiHealth, resolveLandfallCliBin } from '../bootstrap';
import { ensureInvestigators, spawnAgent, stopAgents } from '../collab/fleet';
import { headSeq, injectChat, resolveIncident, freshenSessions, knownIncidentIds } from './room';
import { createWorkspace } from './workspace';
import { sleep } from './tmux';

const RUNS_DIR = join(__dirname, '..', '.runs', 'terminal');

async function main(): Promise<void> {
  const log = (line: string): void => {
    process.stdout.write(`${new Date().toISOString()} ${line}\n`);
  };
  await checkCoreApiHealth();
  const landfall = resolveLandfallCliBin();
  const orgSlug = 'collab-harness';
  const runId = `probe-${Date.now()}`;
  const runDir = join(RUNS_DIR, runId);
  mkdirSync(runDir, { recursive: true });

  const investigators = await ensureInvestigators({ count: 3, orgSlug, orgName: 'Collab Harness', log });
  await freshenSessions(investigators, orgSlug, log);
  const [alice, bob] = investigators;
  const { materializeScenario } = await import('../collab/scenario');
  const before = await knownIncidentIds(alice!, orgSlug);
  let incidentId = (await materializeScenario(alice!, orgSlug, 'cache-stampede', log)).incidentId;
  if (before.has(incidentId)) {
    await resolveIncident(alice!, orgSlug, incidentId, log);
    incidentId = (await materializeScenario(alice!, orgSlug, 'cache-stampede', log)).incidentId;
  }
  log(`incident ${incidentId}`);

  const workspace = join(runDir, 'workspace');
  createWorkspace(workspace);
  const cli = (args: string[], input?: string): { code: number; out: string; err: string } => {
    const r = spawnSync(landfall, args, { cwd: workspace, input, encoding: 'utf8', env: { ...process.env, LANDFALL_BASE_URL: process.env['CORE_API_BASE_URL'] ?? 'http://localhost:3001' } });
    return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  // The CLI's `hooks.WorkspaceKey`: the first 16 hex chars of sha256(realpath(cwd)).
  // Derived here independently, so it is cross-checked below against the reader
  // name the daemon itself prints (`terminal:<key>`); a drift in the CLI's
  // algorithm fails the probe loudly instead of making it look at an empty dir.
  const wsKey = execFileSync('shasum', ['-a', '256'], { input: realpathSync(workspace), encoding: 'utf8' }).slice(0, 16);
  const runtimeDir = process.env['XDG_RUNTIME_DIR'] ? join(process.env['XDG_RUNTIME_DIR'], 'landfall') : join(process.env['HOME']!, '.local', 'state', 'landfall', 'run');
  const perPidSockets = (): string[] => (existsSync(join(runtimeDir, wsKey)) ? readdirSync(join(runtimeDir, wsKey)).filter((f) => f.endsWith('.sock')) : []);

  // 1. alice's serve joins from the workspace, on the machine's own runtime dir.
  const agent = await spawnAgent({ investigator: alice!, label: 'alice-probe', orgSlug, incidentId, runDir, joinMode: 'link', log, shareWorkspace: workspace });
  await sleep(3000);
  const roomsAlive = cli(['rooms']).out;
  log(`rooms while the front end is alive:\n${roomsAlive}`);
  if (!roomsAlive.includes(`terminal:${wsKey}`)) {
    throw new Error(`the daemon lists no reader terminal:${wsKey}; either the front end did not attach or the workspace-key derivation drifted from the CLI's:\n${roomsAlive}`);
  }
  log(`per-pid sockets for ${wsKey}: ${perPidSockets().join(', ') || 'none'}`);

  // 2. the front end goes away; the daemon keeps the room for a minute.
  await stopAgents([agent]);
  await sleep(1500);
  const socketsAfter = perPidSockets();
  log(`per-pid sockets after the front end exited: ${socketsAfter.join(', ') || 'none'}`);

  // 3. bob speaks; nothing but the daemon can have heard it for this workspace.
  const seqBefore = await headSeq(alice!.accessToken, orgSlug, incidentId);
  await injectChat(bob!, orgSlug, incidentId, 'probe-chat', '@alice rolling back the cache deploy now, shout if you object');
  await sleep(3000);

  // 4. the hooks.
  const stop1 = cli(['hooks', 'stop'], JSON.stringify({ session_id: 'probe', stop_hook_active: false, cwd: workspace, hook_event_name: 'Stop' }));
  log(`hooks stop (1): exit ${stop1.code}\n${(stop1.err || stop1.out).trim()}`);
  const prompt = cli(['hooks', 'user-prompt-submit'], JSON.stringify({ session_id: 'probe', prompt: 'anything new?', cwd: workspace, hook_event_name: 'UserPromptSubmit' }));
  log(`hooks user-prompt-submit: exit ${prompt.code}\n${prompt.out.trim()}`);
  const stop2 = cli(['hooks', 'stop'], JSON.stringify({ session_id: 'probe', stop_hook_active: false, cwd: workspace, hook_event_name: 'Stop' }));
  log(`hooks stop (2, after the prompt hook consumed): exit ${stop2.code} ${(stop2.err || stop2.out).trim() || '(allowed, nothing owed)'}`);
  log(`status line: ${cli(['status']).out}`);
  log(`rooms after the hooks:\n${cli(['rooms']).out}`);

  const cursorOf = (rooms: string, reader: string): number => {
    const m = new RegExp(`${reader}[^\\n]*cursor (\\d+)`).exec(rooms);
    return m ? Number(m[1]) : -1;
  };
  const after = cli(['rooms']).out;
  const verdict = {
    perPidSocketsGone: socketsAfter.length === 0,
    // The Stop hook is asked first and, having blocked, consumes; the prompt
    // hook then finds nothing owed. Either hook delivering bob's line is the
    // proof; both are recorded.
    stopBlockedFromDaemon: stop1.code !== 0 && /rolling back/.test(stop1.err + stop1.out),
    promptDelivered: /rolling back/.test(prompt.out),
    stopAllowedAfterConsume: stop2.code === 0,
    terminalCursorAdvanced: cursorOf(after, 'terminal:') >= seqBefore,
    seqBefore,
  };
  log(`verdict ${JSON.stringify(verdict)}`);
  await resolveIncident(alice!, orgSlug, incidentId, log);
  const delivered = verdict.stopBlockedFromDaemon || verdict.promptDelivered;
  if (!(verdict.perPidSocketsGone && delivered && verdict.stopAllowedAfterConsume && verdict.terminalCursorAdvanced)) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
