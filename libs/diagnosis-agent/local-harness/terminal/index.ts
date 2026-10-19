// terminal/index.ts — the investigator-terminal UX harness.
//
//   pnpm nx run diagnosis-agent:terminal-harness -- [flags]
//
// One run = one real incident, Beacon investigating, two scripted teammates
// in the room, and ONE real interactive coding-agent session at an
// investigator's keyboard, driven by a typist through a choreographed script
// and recorded keystroke by keystroke. The output is an interruption ledger:
// how often the room made that person stop, and how long the room's news took
// to reach them. Run it before and after a CLI or product change and diff.
//
//   --scenario=<key>        simulation scenario for the room (default cache-stampede)
//   --incident=<id>         join an existing room instead
//   --script=busy|idle|hold|smoke  the typist's choreography (default busy); hold asks the
//                           agent to share something that names the repository, which the
//                           daemon must hold until the person allows it
//   --permissions=auto|default|skip   Claude Code permission mode (default auto)
//   --agent=claude          the agent host (only Claude Code today)
//   --model=<alias>         passed to the agent as --model
//   --no-beacon             do not start Beacon on the room
//   --browser               also record the war room in a headless browser
//   --no-video              keep the cast, skip the mp4
//   --org=<slug>            organization (default collab-harness)
//   --users-file=<path>     existing members (remote runs), first is owner. The whole file is
//                           seated and must have alice, bob and carol by name: the scripts
//                           name them, and a run fails before any room opens when one is missing
//   --idle-timeout=ms       wait budget for one agent turn (default 240000)
//   --helper                after the join, start a scripted agent of the SAME
//                           person in the SAME workspace that calls get_updates
//                           every 5 s: the stand-in for a helper the person's
//                           agent spawned, sharing their room daemon
//   --kill-daemon-at=N      run `landfall daemon stop` right before script step N
//                           (0-based), to measure a restart mid-run
//   --no-daemon             LANDFALL_DAEMON=0 for the agent's serve: the per-process
//                           fallback, for a before/after against the daemon
//   --mod=<dir>             load a Claude Code mod for the session (--plugin-dir),
//                           e.g. external/landfall-cli/plugins/claude-code at the pinned
//                           tag (v0.10.0 at the current pin); an older tag has an earlier
//                           version of that plugin, so take the path from a v0.10.x checkout
//                           or an installed v0.10.x CLI
//   --snap-ms=N             background pane snapshot interval (default 5000); the
//                           passive-channel timings are only as fine as this
//   --keep-room             leave the scenario room open at the end of the run; by default
//                           it is resolved, so the next run is not folded into it by alert dedup
//
// Environment: CORE_API_BASE_URL (default http://localhost:3001), WEB_BASE_URL
// (default http://localhost:5173), LANDFALL_BIN, CLAUDE_BIN. A LANDFALL_BIN
// named `landfall` also leads the agent's PATH, so the settings hooks and the
// status line (registered as bare `landfall`) run the same build as `serve`.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { checkCoreApiHealth, CORE_API_BASE_URL, resolveLandfallCliBin } from '../bootstrap';
import { ensureInvestigators, spawnAgent, stopAgents } from '../collab/fleet';
import { assertIncidentExists, ensureAdmissionGate } from '../collab/incident';
import type { AgentHandle } from '../collab/types';
import { acquireLock, releaseLock } from '../lock';
import { startBrowserRecording, type BrowserRecorder } from './browser';
import { buildLedger, countLandfallLines, countLandfallRows, renderMarkdown } from './ledger';
import { freshenSessions, headSeq, injectChat, injectFinding, knownIncidentIds, mintShareLink, resolveIncident, roomLeaks, startBeacon } from './room';
import { SCRIPTS } from './scripts';
import { Terminal, sleep, which } from './tmux';
import { deliveries, findSessionFile, parseSession } from './transcript';
import type { Injection, Ledger, PermissionMode } from './types';
import { composite, renderCast } from './video';
import { createWorkspace, WORKSPACE_FINGERPRINTS } from './workspace';

export const RUNS_DIR = join(__dirname, '..', '.runs', 'terminal');

/** The people every script names: alice at the terminal, bob and carol as scripted teammates. */
const CAST = ['alice', 'bob', 'carol'] as const;

function flag(args: string[], name: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const idx = args.indexOf(name);
  return idx >= 0 && !args[idx + 1]?.startsWith('--') ? args[idx + 1] : undefined;
}

function version(bin: string, arg = '--version'): string {
  try {
    const out = execFileSync(bin, [arg], { stdio: 'pipe' }).toString().trim().split('\n')[0];
    if (out) return out;
  } catch {
    /* fall through */
  }
  return 'unknown';
}

/** The binary's own version, as `landfall serve` reports it in the MCP
 * `serverInfo.version` (the only place the Go CLI records its release). The
 * probe runs `serve` without the daemon for one `initialize` round trip. A run
 * used to be labelled with the SUBMODULE's tag instead, which is the pin, not
 * the binary on PATH: two "v0.8.7" runs on 2026-09-21 were in fact made on a
 * 0.8.6 cask whose upgrade had not relinked. The submodule tag stays as the
 * last resort, marked as such. */
function landfallVersion(bin: string): string {
  const direct = version(bin);
  if (direct !== 'unknown') return direct;
  try {
    const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'terminal-harness', version: '0' } } });
    const r = spawnSync(bin, ['serve'], { input: `${init}\n`, encoding: 'utf8', timeout: 5000, env: { ...process.env, LANDFALL_DAEMON: '0' } });
    const m = /"version":"([^"]+)"/.exec(r.stdout ?? '');
    if (m?.[1]) return `v${m[1].replace(/^v/, '')}`;
  } catch {
    /* fall through */
  }
  try {
    const sub = join(__dirname, '..', '..', '..', '..', 'external', 'landfall-cli');
    return `submodule ${execFileSync('git', ['-C', sub, 'describe', '--tags', '--always'], { stdio: 'pipe' }).toString().trim()} (the pin, not the binary)`;
  } catch {
    return 'unknown';
  }
}

/** The agent's launch command as argv; `Terminal` quotes each token for the
 * shells it passes through, so a `--model` value (or a path) with a space or
 * shell metacharacters stays one argument. */
function claudeArgv(bin: string, mcpConfig: string, mode: PermissionMode, model?: string, modDir?: string, landfallBin?: string): string[] {
  const argv = [bin, '--mcp-config', mcpConfig, '--strict-mcp-config'];
  if (mode === 'default') argv.push('--permission-mode', 'default');
  if (mode === 'skip') argv.push('--dangerously-skip-permissions');
  if (model) argv.push('--model', model);
  if (modDir) argv.push('--plugin-dir', modDir);
  // The hooks and status line in ~/.claude/settings.json run bare `landfall`.
  // Without this they run whatever release is installed while `serve` runs
  // LANDFALL_BIN, and a run measures two builds at once.
  if (landfallBin && basename(landfallBin) === 'landfall' && dirname(landfallBin) !== '.') {
    return ['env', `PATH=${dirname(landfallBin)}:${process.env.PATH ?? ''}`, ...argv];
  }
  return argv;
}

/** `landfall rooms --json`, or [] when this CLI has no room daemon. */
function readRooms(landfallBin: string, log: (l: string) => void): Ledger['readers'] {
  try {
    const out = execFileSync(landfallBin, ['rooms', '--json'], { stdio: 'pipe', timeout: 5_000 }).toString();
    if (!out.trim().startsWith('[')) return [];
    return JSON.parse(out) as Ledger['readers'];
  } catch (err) {
    log(`rooms: not available (${String(err).split('\n')[0]})`);
    return [];
  }
}

/** Resolve once `path` has not grown for three seconds, or after `maxMs`. */
async function settled(path: string, maxMs: number): Promise<void> {
  const deadline = Date.now() + maxMs;
  let last = -1;
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    const size = statSync(path).size;
    if (size !== last) {
      last = size;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= 3_000) {
      return;
    }
    await sleep(500);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const scenarioKey = flag(args, '--scenario') ?? (flag(args, '--incident') ? undefined : 'cache-stampede');
  const existingIncident = flag(args, '--incident');
  const scriptName = flag(args, '--script') ?? 'busy';
  const permissionMode = (flag(args, '--permissions') ?? 'auto') as PermissionMode;
  if (!['auto', 'default', 'skip'].includes(permissionMode)) throw new Error(`--permissions must be auto, default or skip`);
  const agentName = flag(args, '--agent') ?? 'claude';
  if (agentName !== 'claude') throw new Error(`--agent=${agentName} is not supported yet (only claude)`);
  const model = flag(args, '--model');
  const beacon = !args.includes('--no-beacon');
  const browser = args.includes('--browser');
  const video = !args.includes('--no-video');
  const orgSlug = flag(args, '--org') ?? 'collab-harness';
  const usersFile = flag(args, '--users-file');
  const idleTimeoutMs = Number(flag(args, '--idle-timeout') ?? 240_000);
  const helper = args.includes('--helper');
  const noDaemon = args.includes('--no-daemon');
  const killDaemonAt = flag(args, '--kill-daemon-at') !== undefined ? Number(flag(args, '--kill-daemon-at')) : -1;
  // Absolute: the agent starts in the run's own workspace, not here.
  const modDir = flag(args, '--mod') ? resolve(flag(args, '--mod')!) : undefined;
  const snapMs = flag(args, '--snap-ms') !== undefined ? Number(flag(args, '--snap-ms')) : undefined;
  const script = SCRIPTS[scriptName];
  if (!script) throw new Error(`unknown --script=${scriptName}; have ${Object.keys(SCRIPTS).join(', ')}`);

  const startedAt = Date.now();
  const runId = `terminal-${startedAt}`;
  const runDir = join(RUNS_DIR, runId);
  mkdirSync(runDir, { recursive: true });
  const logPath = join(runDir, 'run.log');
  const log = (line: string): void => {
    const stamped = `${new Date().toISOString()} ${line}`;
    process.stdout.write(`${stamped}\n`);
    appendFileSync(logPath, `${stamped}\n`);
  };

  // Preflight: the API, the CLI, the agent host, tmux and asciinema.
  await checkCoreApiHealth();
  const landfallBin = resolveLandfallCliBin();
  const claudeBin = process.env.CLAUDE_BIN ?? which('claude');
  if (!claudeBin) throw new Error('claude is not on PATH (set CLAUDE_BIN)');
  for (const tool of ['tmux', 'asciinema']) if (!which(tool)) throw new Error(`${tool} is not installed (brew install ${tool})`);
  const cliVersion = landfallVersion(landfallBin);
  const agentVersion = version(claudeBin);
  log(`run ${runId}: core-api ${CORE_API_BASE_URL}; landfall ${landfallBin} (${cliVersion}); ${agentVersion}; permissions=${permissionMode}; script=${scriptName}${modDir ? `; mod=${modDir}` : ''}`);
  if (scenarioKey) acquireLock();

  // People and room. Three members: alice at the terminal, bob and carol as
  // scripted teammates whose agents give the room presence and inject findings.
  // A users file is seated whole and the three are picked by name (pair.ts does the
  // same): taking its first three entries seated alice, adam and bob from a personas
  // file and failed on carol only after the room was open.
  const members = await ensureInvestigators({ count: usersFile ? undefined : 3, orgSlug, orgName: 'Collab Harness', usersFile, log });
  const seated = new Map(members.map((i) => [i.name, i]));
  const absent = CAST.filter((who) => !seated.has(who));
  if (absent.length) throw new Error(`${usersFile ?? 'the fleet'} has no investigator named ${absent.join(', ')}: the ${scriptName} script needs ${CAST.join(', ')} by name`);
  const investigators = CAST.map((who) => seated.get(who)!);
  await freshenSessions(investigators, orgSlug, log);
  const alice = investigators[0];
  const byName = new Map(investigators.map((i) => [i.name, i]));
  const gate = await ensureAdmissionGate(alice, orgSlug, log);

  let incidentId: string;
  if (existingIncident) {
    incidentId = existingIncident;
    log(`joining existing incident ${incidentId} ("${await assertIncidentExists(alice, orgSlug, incidentId)}")`);
  } else {
    const { materializeScenario } = await import('../collab/scenario');
    // Alert dedup folds a re-fired scenario into a still-open room from an
    // earlier run. A run needs a fresh room: remember what exists, and if the
    // trigger lands in one of those, resolve it and fire again.
    const before = await knownIncidentIds(alice, orgSlug);
    incidentId = (await materializeScenario(alice, orgSlug, scenarioKey!, log)).incidentId;
    if (before.has(incidentId)) {
      log(`room: the alert was folded into already-open incident ${incidentId} — resolving it and firing again`);
      await resolveIncident(alice, orgSlug, incidentId, log);
      incidentId = (await materializeScenario(alice, orgSlug, scenarioKey!, log)).incidentId;
      if (before.has(incidentId)) throw new Error(`the scenario keeps folding into incident ${incidentId}; resolve it in the web UI and retry`);
    }
  }
  const webBase = (process.env.WEB_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  log(`war room: ${webBase}/o/${orgSlug}/incidents/${incidentId}`);

  const agents: AgentHandle[] = [];
  const agentOf = (name: string): AgentHandle => {
    const a = agents.find((x) => x.investigator.name === name);
    if (!a) throw new Error(`no scripted agent for ${name}`);
    return a;
  };
  let term: Terminal | null = null;
  let finalScrollback: string | null = null;
  let camera: BrowserRecorder | null = null;
  const injections: Injection[] = [];

  try {
    for (const inv of investigators.slice(1)) {
      agents.push(await spawnAgent({ investigator: inv, label: `${inv.name}-1`, orgSlug, incidentId, runDir, joinMode: 'link', log }));
    }
    if (beacon) await startBeacon(alice, orgSlug, incidentId, log);
    const seqBeforeAlice = await headSeq(alice.accessToken, orgSlug, incidentId);
    const shareUrl = await mintShareLink(alice, orgSlug, incidentId);
    log(`alice's share link minted`);

    // The investigator's own project and agent config.
    const workspace = join(runDir, 'workspace');
    const commit = createWorkspace(workspace);
    log(`workspace: ${workspace} (commit ${commit})`);
    const mcpConfig = join(runDir, 'mcp.json');
    writeFileSync(
      mcpConfig,
      JSON.stringify(
        { mcpServers: { landfall: { command: landfallBin, args: ['serve'], env: { LANDFALL_BASE_URL: CORE_API_BASE_URL, LANDFALL_AGENT_LABEL: 'claude-code', ...(noDaemon ? { LANDFALL_DAEMON: '0' } : {}) } } } },
        null,
        2,
      ),
    );

    if (browser) {
      camera = await startBrowserRecording({ webBase, orgSlug, incidentId, accessToken: alice.accessToken, outDir: runDir, log });
    }

    const castPath = join(runDir, 'terminal.cast');
    term = new Terminal({
      session: `lf-${startedAt.toString(36)}`,
      cwd: workspace,
      argv: claudeArgv(claudeBin, mcpConfig, permissionMode, model, modDir, landfallBin),
      castPath,
      runDir,
      log,
      snapMs,
    });
    const terminalStartedAt = Date.now();
    term.start();
    log('terminal: agent launching');
    if (await term.acceptTrustDialog()) log('terminal: trust dialog accepted');
    const first = await term.waitIdle(60_000);
    if (first !== 'idle') throw new Error(`the agent never showed its prompt (${first}); pane:\n${term.capture()}`);
    log('terminal: prompt ready');

    // The script.
    let helperAgent: AgentHandle | null = null;
    let helperTimer: NodeJS.Timeout | null = null;
    for (const [stepIndex, step] of script.steps.entries()) {
      if (stepIndex === killDaemonAt) {
        try {
          execFileSync(landfallBin, ['daemon', 'stop'], { stdio: 'pipe' });
          log(`daemon: stopped before step ${stepIndex} (${step.kind}); the next tool call or hook respawns it`);
          term.note('daemon stopped');
        } catch (err) {
          log(`daemon: stop failed (${String(err)})`);
        }
      }
      if (helper && !helperAgent && stepIndex > 0 && script.steps[stepIndex - 1].kind === 'paste-link') {
        // The person's agent has joined; now their "helper" appears alongside it.
        helperAgent = await spawnAgent({ investigator: alice, label: 'alice-helper', orgSlug, incidentId, runDir, joinMode: 'link', log, shareWorkspace: workspace });
        agents.push(helperAgent);
        const proc = helperAgent.proc;
        helperTimer = setInterval(() => {
          proc.call('get_updates').catch(() => undefined);
        }, 5_000);
        log('helper: joined in the same workspace, reading the room every 5 s');
        term.note('helper started');
      }
      switch (step.kind) {
        case 'paste-link':
          term.type(shareUrl);
          log('typist: pasted the share link');
          break;
        case 'type':
          term.type(step.text);
          log(`typist: "${step.text}"`);
          break;
        case 'wait-idle': {
          const r = await term.waitIdle(step.timeoutMs ?? idleTimeoutMs);
          log(`terminal: ${r}`);
          if (r === 'gone') throw new Error('the terminal session died mid-run');
          break;
        }
        case 'idle':
          log(`typist: idle for ${step.seconds}s`);
          term.note(`idle ${step.seconds}s`);
          await sleep(step.seconds * 1000);
          break;
        case 'inject-chat': {
          const inv = byName.get(step.as);
          if (!inv) throw new Error(`inject-chat as unknown investigator ${step.as}`);
          const inj = await injectChat(inv, orgSlug, incidentId, step.id, step.text);
          injections.push(inj);
          term.note(`inject chat ${step.id} seq ${inj.seq}`);
          log(`room: ${step.as} said (seq ${inj.seq}) "${step.text.slice(0, 60)}…"`);
          break;
        }
        case 'inject-finding': {
          const unlock = step.unlockBy ? byName.get(step.unlockBy) : undefined;
          if (step.unlockBy && !unlock) throw new Error(`inject-finding unlockBy unknown investigator ${step.unlockBy}`);
          const inj = await injectFinding(agentOf(step.as), step.id, step.text, unlock, orgSlug, incidentId, log);
          injections.push(inj);
          term.note(`inject finding ${step.id}`);
          log(`room: ${step.as}'s agent shared "${step.text.slice(0, 60)}…"`);
          break;
        }
        case 'snap':
          term.snap(step.note);
          break;
        case 'exit':
          // What the person could scroll back through, before the session ends.
          finalScrollback = term.capture(10_000);
          term.type('/exit');
          log('typist: /exit');
          if (!(await term.waitRecordingEnded())) log('terminal: recording did not report ending; continuing');
          break;
        default:
          throw new Error(`unknown step ${JSON.stringify(step)}`);
      }
    }

    if (helperTimer) clearInterval(helperTimer);

    // Score it.
    const browserVideo = camera ? await camera.stop() : null;
    const browserStartedAt = camera?.startedAt ?? null;
    camera = null;
    const endedAt = Date.now();
    const sessionFile = findSessionFile(workspace, terminalStartedAt);
    if (!sessionFile) throw new Error(`no Claude Code session transcript found for ${workspace}`);
    // The host flushes its last rows a moment after /exit; parsing too early
    // lost the final prompt once (an idle run scored one turn instead of two).
    await settled(sessionFile, 15_000);
    const parsed = parseSession(sessionFile);
    const leaks = await roomLeaks(alice.accessToken, orgSlug, incidentId, WORKSPACE_FINGERPRINTS, seqBeforeAlice, 'claude-code');
    const readers = readRooms(landfallBin, log);
    const files: Record<string, string> = { cast: castPath, transcript: sessionFile, typist: join(runDir, 'typist.events.jsonl'), log: logPath };
    if (video) {
      const mp4 = renderCast(castPath, join(runDir, 'terminal.mp4'), log);
      if (mp4) files['video'] = mp4;
      if (mp4 && browserVideo && browserStartedAt) {
        const both = composite(mp4, browserVideo, browserStartedAt - terminalStartedAt, join(runDir, 'side-by-side.mp4'), log);
        if (both) files['sideBySide'] = both;
      }
    }
    if (browserVideo) files['warroom'] = browserVideo;
    const ledger = buildLedger({
      runId,
      agent: `Claude Code (${agentName})`,
      permissionMode,
      script: scriptName,
      scenarioKey: scenarioKey ?? 'existing-incident',
      orgSlug,
      incidentId,
      cliVersion,
      agentVersion,
      startedAt,
      endedAt,
      turns: parsed.turns,
      injections: deliveries(injections, parsed),
      permissionPrompts: term.permissionPromptsSeen,
      landfallLinesOnScreen: finalScrollback !== null ? countLandfallRows(finalScrollback) : countLandfallLines(castPath),
      handoffMs: parsed.handoffMs,
      handoffToSubagent: parsed.handoffToSubagent,
      statusLine: term.statusLineHistory(),
      readers,
      files,
    });
    writeFileSync(join(runDir, 'ledger.json'), JSON.stringify({ gate, injections, leaks, ledger }, null, 2));
    const md = renderMarkdown(ledger, leaks);
    writeFileSync(join(runDir, 'report.md'), md);
    process.stdout.write(`\n${md}\n`);
    process.stdout.write(`ledger: ${join(runDir, 'ledger.json')}\nreport: ${join(runDir, 'report.md')}\n`);
  } finally {
    if (camera) await camera.stop().catch(() => null);
    term?.stop();
    await stopAgents(agents);
    // A scenario room is this run's; resolve it so the next run gets a fresh
    // one instead of being folded into this one by alert dedup. An existing
    // incident the caller pointed at is left as it is.
    if (!existingIncident && !args.includes('--keep-room')) await resolveIncident(alice, orgSlug, incidentId, log).catch(() => undefined);
    if (scenarioKey) releaseLock();
  }
}

process.on('exit', releaseLock);

main().catch((error: unknown) => {
  process.stderr.write(`terminal-harness failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
