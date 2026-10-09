// terminal/pair.ts — several people, real Claude Code sessions, one war room.
//
//   pnpm nx run diagnosis-agent:pair-harness -- [flags]
//
// The one-terminal harness (index.ts) measures how a room reaches ONE person
// while scripted agents play the teammates. This plays a whole incident with
// real interactive sessions instead: every responder has their own machine
// (their own XDG directories, so their own room daemon, spool and cursors),
// their own checkout, and their own share link. The incident commander, carol,
// works in the web war room, which is recorded too. Nobody skips permissions:
// every prompt Claude Code shows is answered the way a person at the keyboard
// would, after a moment to read it, and counted.
//
// What gets made: one recording per terminal, the war room from the browser,
// and one film (the terminals and the war room on one clock) in real time and
// sped up, plus a report of what each person did and saw, and every widget the
// room's canvas got, by author.
//
//   --story=aws-trio|cache-pair  the incident to play (default aws-trio)
//   --permissions=default|auto   Claude Code permission mode (default: default)
//   --mod=<dir>             load a mod with --plugin-dir (not needed once installed)
//   --speed=N               speed of the fast cut (default 3)
//   --keep-room             leave the room open at the end
//   --compose=<runDir>      rebuild a finished run's film and stop
//
// Environment: CORE_API_BASE_URL, WEB_BASE_URL, LANDFALL_BIN, CLAUDE_BIN. For
// Beacon to investigate, CORE_API_BASE_URL must be a core-api that can reach a
// model (BACKGROUND_ROLES including diagnosis); the start call runs it there.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { checkCoreApiHealth, CORE_API_BASE_URL, resolveLandfallCliBin } from '../bootstrap';
import { ensureInvestigators } from '../collab/fleet';
import { corroborate, ensureAdmissionGate, readTimeline } from '../collab/incident';
import type { Investigator } from '../collab/types';
import { acquireLock, releaseLock } from '../lock';
import { startBrowserRecording, type BrowserRecorder } from './browser';
import { countLandfallRows } from './ledger';
import { freshenSessions, injectChat, knownIncidentIds, mintShareLink, resolveIncident, startBeacon } from './room';
import { Terminal, sleep, which } from './tmux';
import { findSessionFile, parseSession } from './transcript';
import { createWorkspace } from './workspace';

const RUNS_DIR = join(__dirname, '..', '.runs', 'pair');
const COLS = 118;
const ROWS = 38;

type Who = 'alice' | 'bob' | 'dave';
type Step =
  | { kind: 'chat'; text: string; note: string }
  | { kind: 'beacon' }
  | { kind: 'join'; who: Who }
  | { kind: 'type'; who: Who; text: string }
  | { kind: 'wait'; who: Who | 'all'; timeoutMs?: number }
  | { kind: 'press'; who: Who; key: string; note: string }
  | { kind: 'pin'; who: Who }
  | { kind: 'pause'; seconds: number; note?: string }
  | { kind: 'snap'; who: Who; note: string }
  | { kind: 'release-held'; who: Who }
  | { kind: 'corroborate'; who: Who; matching: RegExp; note: string }
  | { kind: 'wait-beacon'; charts: number; seconds: number }
  | { kind: 'resolve' }
  | { kind: 'exit' };

interface Story {
  scenario: string;
  cast: Who[];
  steps: Step[];
}

/** An AWS incident worked by three responders, the incident commander and Beacon. */
const AWS_TRIO: Story = {
  scenario: 'cloudfront-5xx',
  cast: ['alice', 'bob', 'dave'],
  steps: [
    { kind: 'beacon' },
    {
      kind: 'chat',
      note: 'carol pages the three',
      text: 'Paging @alice @bob @dave: CloudFront 5xx is up to about 6%, mostly eu-west-1. Alice, the edge. Bob, the origin and its ALB. Dave, what changed. Join from your terminals.',
    },
    { kind: 'join', who: 'alice' },
    { kind: 'join', who: 'bob' },
    { kind: 'join', who: 'dave' },
    { kind: 'wait', who: 'all' },
    { kind: 'type', who: 'alice', text: "Read the CloudFront 5xx error rate by edge region for the incident window from the room's signals. Short answer." },
    { kind: 'type', who: 'bob', text: "Read the ALB healthy host count and the origin latency for the incident window from the room's signals. Short answer." },
    { kind: 'type', who: 'dave', text: 'What changed around the start of the incident? Check the deployment log group and deployment count in the room. Short answer.' },
    { kind: 'wait', who: 'all' },
    { kind: 'pin', who: 'alice' },
    { kind: 'pin', who: 'bob' },
    { kind: 'pause', seconds: 4, note: 'two charts land on the canvas from two keypresses' },
    {
      kind: 'type',
      who: 'dave',
      text: 'Chart the deployment count for the incident window in the room, and share as a finding that the 14:32 web-edge v2.3.1 deploy lines up with the 5xx onset.',
    },
    { kind: 'wait', who: 'dave' },
    { kind: 'release-held', who: 'dave' },
    {
      kind: 'chat',
      note: 'carol asks alice',
      text: "@alice Dave's agent says the 14:32 web-edge deploy lines up with the 5xx onset. Does the edge error rate jump at the same minute?",
    },
    { kind: 'wait', who: 'alice' },
    { kind: 'pause', seconds: 6, note: "alice is not typing; carol's question is on her screen" },
    { kind: 'snap', who: 'alice', note: 'alice sees carol' },
    { kind: 'press', who: 'alice', key: '1', note: 'alice presses 1: catch up' },
    { kind: 'pause', seconds: 3 },
    { kind: 'press', who: 'alice', key: 'Enter', note: 'alice sends the drafted catch-up' },
    { kind: 'wait', who: 'alice' },
    { kind: 'corroborate', who: 'alice', matching: /deploy|v2\.3\.1/i, note: "alice corroborates dave's finding in the war room" },
    { kind: 'pause', seconds: 6, note: 'the admitted finding reaches every screen' },
    {
      kind: 'type',
      who: 'bob',
      text: 'Suggest in the room rolling web-edge back from v2.3.1 to v2.3.0, with the healthy host drop as evidence. A suggestion only; a person applies it.',
    },
    { kind: 'wait', who: 'bob' },
    { kind: 'wait', who: 'dave' },
    { kind: 'pause', seconds: 6, note: "bob's suggestion reaches dave" },
    { kind: 'press', who: 'dave', key: '2', note: 'dave presses 2: show the room' },
    { kind: 'pause', seconds: 5 },
    { kind: 'snap', who: 'dave', note: 'dave room pane' },
    { kind: 'press', who: 'dave', key: 'Escape', note: 'dave closes the pane' },
    { kind: 'wait-beacon', charts: 2, seconds: 240 },
    { kind: 'chat', note: 'carol closes', text: 'Rolled web-edge back to v2.3.0. Healthy hosts are back at 6 of 6 and 5xx is at baseline. Resolving. Thanks, all.' },
    { kind: 'pause', seconds: 8 },
    { kind: 'resolve' },
    { kind: 'pause', seconds: 10, note: 'the resolve reaches every status line' },
    { kind: 'snap', who: 'alice', note: 'alice after the resolve' },
    { kind: 'exit' },
  ],
};

/** The 2026-10-06 two-person cache incident, kept as it was recorded. */
const CACHE_PAIR: Story = {
  scenario: 'cache-stampede',
  cast: ['alice', 'bob'],
  steps: [
    {
      kind: 'chat',
      note: 'carol pages both',
      text: 'Paging @alice and @bob: checkout is returning 5xx and the core-api database is at 95% CPU. Alice, take the database. Bob, take the catalog cache. Join from your terminals.',
    },
    { kind: 'join', who: 'alice' },
    { kind: 'join', who: 'bob' },
    { kind: 'wait', who: 'all' },
    { kind: 'type', who: 'alice', text: "What do the room's signals show for database CPU and connections over the last hour? Three short lines." },
    { kind: 'type', who: 'bob', text: 'Look at src/cache.js: how is the TTL set, and is there any jitter or coalescing of concurrent misses?' },
    { kind: 'wait', who: 'all' },
    { kind: 'pin', who: 'alice' },
    {
      kind: 'type',
      who: 'bob',
      text: 'Share this with the room as a finding: the catalog cache gives every key the same fixed 60 second TTL with no jitter, so keys expire together and every miss hits the database at once.',
    },
    { kind: 'wait', who: 'bob' },
    { kind: 'release-held', who: 'bob' },
    { kind: 'pause', seconds: 6 },
    { kind: 'chat', note: 'carol asks alice', text: "@alice Bob's agent says the cache TTL has no jitter. Does the database CPU spike line up with a burst of cache expiries?" },
    { kind: 'wait', who: 'alice' },
    { kind: 'pause', seconds: 6, note: "alice is not typing; carol's message is on her screen" },
    { kind: 'snap', who: 'alice', note: 'alice sees carol' },
    { kind: 'press', who: 'alice', key: '1', note: 'alice presses 1: catch up' },
    { kind: 'pause', seconds: 3 },
    { kind: 'press', who: 'alice', key: 'Enter', note: 'alice sends the drafted catch-up' },
    { kind: 'wait', who: 'alice' },
    { kind: 'corroborate', who: 'alice', matching: /jitter|TTL/i, note: "alice corroborates bob's finding in the war room" },
    { kind: 'pause', seconds: 8 },
    { kind: 'resolve' },
    { kind: 'pause', seconds: 6 },
    { kind: 'exit' },
  ],
};

const STORIES: Record<string, Story> = { 'aws-trio': AWS_TRIO, 'cache-pair': CACHE_PAIR };

function flag(args: string[], name: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  return eq ? eq.slice(name.length + 1) : undefined;
}

interface Person {
  who: Who;
  inv: Investigator;
  term: Terminal;
  workspace: string;
  castPath: string;
  startedAt: number;
  shareUrl: string;
  scrollback: string | null;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const composeDir = flag(args, '--compose');
  if (composeDir) {
    const dir = resolve(composeDir);
    const meta = existsSync(join(dir, 'events.json'))
      ? (JSON.parse(readFileSync(join(dir, 'events.json'), 'utf8')) as { browserStartedAt?: number; cast?: Who[] })
      : {};
    const opened = /^(\S+) browser: war room open/m.exec(readFileSync(join(dir, 'run.log'), 'utf8'));
    const browserAt = meta.browserStartedAt ?? (opened ? Date.parse(opened[1]) : 0);
    const cast = meta.cast ?? (['alice', 'bob', 'dave'] as Who[]).filter((w) => existsSync(join(dir, w, 'terminal.cast')));
    const made = composeFilm(dir, cast, browserAt, Number(flag(args, '--speed') ?? 3), (l) => process.stdout.write(`${l}\n`));
    process.stdout.write(`${JSON.stringify(made, null, 2)}\n`);
    return;
  }
  const story = STORIES[flag(args, '--story') ?? 'aws-trio'];
  if (!story) throw new Error(`--story must be one of ${Object.keys(STORIES).join(', ')}`);
  const permissionMode = flag(args, '--permissions') ?? 'default';
  if (!['default', 'auto'].includes(permissionMode)) throw new Error('--permissions must be default or auto: this harness never skips permissions');
  const modDir = flag(args, '--mod') ? resolve(flag(args, '--mod')!) : undefined;
  const speed = Number(flag(args, '--speed') ?? 3);
  const orgSlug = 'collab-harness';

  const startedAt = Date.now();
  const runId = `pair-${startedAt}`;
  const runDir = join(RUNS_DIR, runId);
  mkdirSync(runDir, { recursive: true });
  const logPath = join(runDir, 'run.log');
  const log = (line: string): void => {
    const stamped = `${new Date().toISOString()} ${line}`;
    process.stdout.write(`${stamped}\n`);
    appendFileSync(logPath, `${stamped}\n`);
  };
  const events: Array<{ t: number; who: string; what: string }> = [];
  const mark = (who: string, what: string): void => {
    events.push({ t: Date.now(), who, what });
    log(`${who}: ${what}`);
  };

  await checkCoreApiHealth();
  const landfallBin = resolveLandfallCliBin();
  const claudeBin = process.env.CLAUDE_BIN ?? which('claude');
  if (!claudeBin) throw new Error('claude is not on PATH (set CLAUDE_BIN)');
  for (const tool of ['tmux', 'asciinema', 'agg', 'ffmpeg']) if (!which(tool)) throw new Error(`${tool} is not installed`);
  const agentVersion = execFileSync(claudeBin, ['--version']).toString().trim();
  log(`run ${runId}: core-api ${CORE_API_BASE_URL}; landfall ${landfallBin}; ${agentVersion}; permissions=${permissionMode}; scenario=${story.scenario}; cast=${story.cast.join(',')}${modDir ? `; mod=${modDir}` : ''}`);
  acquireLock();

  // Investigators come in fleet order (alice, bob, carol, dave): carol is the
  // incident commander in the browser, everyone in the cast has a terminal.
  const fleet = await ensureInvestigators({ count: 4, orgSlug, orgName: 'Collab Harness', log });
  const byName = new Map(fleet.map((i) => [i.name, i]));
  const carol = byName.get('carol')!;
  await freshenSessions(fleet, orgSlug, log);
  await ensureAdmissionGate(fleet[0], orgSlug, log);

  // The org's owner (the first in the fleet) wires the scenario's AWS
  // connection; only an owner may configure an integration.
  const owner = fleet[0];
  const { materializeScenario } = await import('../collab/scenario');
  const before = await knownIncidentIds(owner, orgSlug);
  let incidentId = (await materializeScenario(owner, orgSlug, story.scenario, log)).incidentId;
  if (before.has(incidentId)) {
    await resolveIncident(owner, orgSlug, incidentId, log);
    incidentId = (await materializeScenario(owner, orgSlug, story.scenario, log)).incidentId;
  }
  mark('room', `the alert opened incident ${incidentId}`);

  const webBase = (process.env.WEB_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  const people = {} as Record<Who, Person>;
  let camera: BrowserRecorder | null = null;
  let browserStartedAt = startedAt;

  try {
    camera = await startBrowserRecording({ webBase, orgSlug, incidentId, accessToken: carol.accessToken, outDir: runDir, log });
    browserStartedAt = camera?.startedAt ?? startedAt;

    for (const who of story.cast) {
      const inv = byName.get(who);
      if (!inv) throw new Error(`no investigator named ${who}`);
      // Each person's own machine: their own XDG homes (so their own room
      // daemon, spool and cursors) and their own checkout. The runtime dir is
      // short because macOS caps a Unix socket path at 104 bytes.
      const home = join(runDir, who);
      const workspace = join(home, 'checkout-service');
      createWorkspace(workspace);
      const runtime = join(tmpdir(), 'lfp', String(process.pid), who);
      for (const d of [join(home, 'config'), join(home, 'state'), runtime]) mkdirSync(d, { recursive: true });
      const mcpConfig = join(home, 'mcp.json');
      writeFileSync(
        mcpConfig,
        JSON.stringify({ mcpServers: { landfall: { command: landfallBin, args: ['serve'], env: { LANDFALL_BASE_URL: CORE_API_BASE_URL, LANDFALL_AGENT_LABEL: `${who}-claude-code` } } } }, null, 2),
      );
      const env = [
        `PATH=${basename(landfallBin) === 'landfall' && dirname(landfallBin) !== '.' ? `${dirname(landfallBin)}:` : ''}${process.env.PATH ?? ''}`,
        `XDG_CONFIG_HOME=${join(home, 'config')}`,
        `XDG_STATE_HOME=${join(home, 'state')}`,
        `XDG_RUNTIME_DIR=${runtime}`,
        'LANDFALL_LINK=',
        'LANDFALL_NOTIFY=0',
      ];
      const argv = ['env', ...env, claudeBin, '--mcp-config', mcpConfig, '--strict-mcp-config', '--permission-mode', permissionMode];
      if (modDir) argv.push('--plugin-dir', modDir);
      const castPath = join(home, 'terminal.cast');
      const term = new Terminal({ session: `lfp-${who}-${startedAt.toString(36)}`, cwd: workspace, argv, castPath, runDir: home, log, cols: COLS, rows: ROWS, snapMs: 1000, approveDelayMs: 2500 });
      people[who] = { who, inv, term, workspace, castPath, startedAt: Date.now(), shareUrl: await mintShareLink(inv, orgSlug, incidentId), scrollback: null };
      term.start();
      if (await term.acceptTrustDialog()) log(`${who}: trust dialog accepted`);
      const first = await term.waitIdle(60_000);
      if (first !== 'idle') throw new Error(`${who}'s Claude Code never showed its prompt (${first})`);
      mark(who, 'Claude Code is open in their own checkout');
    }

    const waitFor = async (who: Who | 'all', timeoutMs = 360_000): Promise<void> => {
      const list: Who[] = who === 'all' ? story.cast : [who];
      const results = await Promise.all(list.map((w) => people[w].term.waitIdle(timeoutMs)));
      list.forEach((w, i) => log(`${w}: ${results[i]}`));
      if (results.includes('gone')) throw new Error('a terminal died mid-run');
    };

    for (const step of story.steps) {
      switch (step.kind) {
        case 'beacon':
          if (await startBeacon(owner, orgSlug, incidentId, log)) mark('Beacon', 'starts investigating the room');
          break;
        case 'chat':
          await injectChat(carol, orgSlug, incidentId, step.note, step.text);
          mark('carol (war room)', step.text);
          break;
        case 'join':
          await people[step.who].term.typeLikeAPerson(people[step.who].shareUrl);
          mark(step.who, 'pastes their share link');
          break;
        case 'type':
          await people[step.who].term.typeLikeAPerson(step.text);
          mark(step.who, `types "${step.text}"`);
          break;
        case 'wait':
          await waitFor(step.who, step.timeoutMs);
          break;
        case 'press':
          people[step.who].term.keys(step.key);
          mark(step.who, step.note);
          if (step.key === 'Escape') {
            // A person whose pane is still up presses Escape again.
            for (let i = 0; i < 2 && /close \(esc\)/.test(people[step.who].term.capture()); i += 1) {
              await sleep(800);
              people[step.who].term.keys('Escape');
            }
          }
          break;
        case 'pin': {
          // Key 4 is offered only once the agent read a metric; pressing it on
          // a band without the offer would type "4" into the prompt.
          const screen = people[step.who].term.capture();
          const offer = /Chart ready: ([^\n]*?)\s{2,}4: add it to the room/.exec(screen) ?? /Chart ready: ([^\n]*)/.exec(screen);
          if (offer) {
            people[step.who].term.keys('4');
            mark(step.who, `presses 4: adds "${offer[1].trim()}" to the room as a chart`);
            await sleep(2000);
          } else {
            mark(step.who, 'was offered no chart (the agent read no metric)');
          }
          break;
        }
        case 'pause':
          if (step.note) mark('-', step.note);
          await sleep(step.seconds * 1000);
          break;
        case 'snap':
          people[step.who].term.snap(step.note);
          break;
        case 'release-held': {
          // The CLI holds a share that names the person's own code until they
          // allow it. A person who asked for the share releases it.
          const screen = people[step.who].term.capture();
          if (/\b\d+ held\b|held it|is held|was held/i.test(screen)) {
            await people[step.who].term.typeLikeAPerson('! landfall allow-cwd');
            mark(step.who, 'releases the held share with `! landfall allow-cwd`');
            await sleep(4000);
          } else {
            mark(step.who, 'nothing was held');
          }
          break;
        }
        case 'corroborate': {
          const timeline = (await readTimeline(people[step.who].inv.accessToken, orgSlug, incidentId)) as Array<{ seq?: number; type?: string; payload?: Record<string, unknown> }>;
          const claim = [...timeline].reverse().find((e) => e.type === 'claim.staged' && step.matching.test(JSON.stringify(e.payload ?? {})));
          if (claim?.seq === undefined) {
            mark(step.who, 'found no staged finding to corroborate');
            break;
          }
          await corroborate(people[step.who].inv, orgSlug, incidentId, claim.seq, 'The edge 5xx jumps in the same minute as the deploy.');
          mark(step.who, `${step.note} (claim ${claim.seq})`);
          break;
        }
        case 'wait-beacon': {
          // An incident commander does not close the room while Beacon is
          // still drawing the picture: wait for its charts, up to a limit.
          const deadline = Date.now() + step.seconds * 1000;
          let charts = 0;
          while (Date.now() < deadline) {
            const timeline = (await readTimeline(carol.accessToken, orgSlug, incidentId)) as Array<{ type?: string; payload?: Record<string, unknown> }>;
            charts = timeline.filter((e) => e.type === 'agent.widget.rendered').length;
            if (charts >= step.charts) break;
            await sleep(5000);
          }
          mark('Beacon', charts >= step.charts ? `has drawn ${charts} charts on the canvas` : `drew ${charts} charts before the wait ran out`);
          break;
        }
        case 'resolve':
          await resolveIncident(carol, orgSlug, incidentId, log);
          mark('carol (war room)', 'resolves the incident');
          break;
        case 'exit':
          for (const w of story.cast) {
            people[w].scrollback = people[w].term.capture(10_000);
            people[w].term.type('/exit');
          }
          for (const w of story.cast) await people[w].term.waitRecordingEnded();
          mark('all', '/exit');
          break;
      }
    }

    const browserVideo = camera ? await camera.stop() : null;
    camera = null;

    // The canvas: every widget the room got, by author.
    const timeline = (await readTimeline(carol.accessToken, orgSlug, incidentId)) as Array<{ seq?: number; type?: string; actor?: Record<string, unknown>; payload?: Record<string, unknown> }>;
    // One row per widget: Beacon's are `agent.widget.requested` (its build
    // steps follow as their own events), a responder's agent's is `edge.widget`.
    const widgetRows = timeline
      .filter((e) => e.type === 'agent.widget.requested' || e.type === 'edge.widget')
      .map((e) => {
        const p = e.payload ?? {};
        const author = e.type === 'edge.widget' ? String(p['edgeAgentLabel'] ?? 'an agent') : 'Beacon';
        const title = String(p['title'] ?? (p['widget'] as { title?: string } | undefined)?.title ?? '');
        const type = String(p['widgetType'] ?? p['type'] ?? (p['widget'] as { widgetType?: string } | undefined)?.widgetType ?? '');
        return `| ${e.seq} | ${author} | ${type} | ${title.replace(/\|/g, '\\|').slice(0, 80)} |`;
      });

    const summary: string[] = [];
    for (const w of story.cast) {
      const p = people[w];
      const file = findSessionFile(p.workspace, p.startedAt);
      const parsed = file ? parseSession(file) : null;
      summary.push(
        `## ${w}`,
        '',
        `| measure | value |`,
        `|---|---|`,
        `| prompts typed | ${parsed?.turns.length ?? '?'} |`,
        `| permission prompts answered | ${p.term.permissionPromptsSeen} |`,
        `| room digests delivered with a message | ${parsed ? parsed.turns.reduce((n, t) => n + t.digests.length, 0) : '?'} |`,
        `| Landfall tool calls | ${parsed ? parsed.turns.reduce((n, t) => n + t.landfallCalls, 0) : '?'} |`,
        `| Landfall lines in the final scrollback | ${p.scrollback ? countLandfallRows(p.scrollback) : '?'} |`,
        '',
        `transcript: \`${file ?? 'not found'}\``,
        '',
      );
    }

    const files: Record<string, string> = {};
    for (const w of story.cast) {
      const mp4 = realtimeVideo(runDir, w);
      if (mp4) files[w] = mp4;
    }
    if (browserVideo) files['warRoom'] = browserVideo;
    if (browserVideo && story.cast.every((w) => files[w])) Object.assign(files, composeFilm(runDir, story.cast, browserStartedAt, speed, log));

    const timelineRows = events.map((e) => `| ${Math.round((e.t - startedAt) / 1000)} s | ${e.who} | ${e.what.replace(/\|/g, '\\|')} |`);
    const report = [
      `# Incident run ${runId}`,
      '',
      `${agentVersion} · permissions **${permissionMode}** · scenario ${story.scenario} · incident ${incidentId} (${orgSlug}) · cast ${story.cast.join(', ')}, carol in the war room`,
      '',
      '## What happened',
      '',
      '| at | who | what |',
      '|---|---|---|',
      ...timelineRows,
      '',
      '## Widgets on the canvas',
      '',
      widgetRows.length ? '| seq | author | type | title |' : 'No widget events on the timeline.',
      widgetRows.length ? '|---|---|---|---|' : '',
      ...widgetRows,
      '',
      ...summary,
      '## Files',
      '',
      ...Object.entries(files).map(([k, v]) => `- ${k}: \`${v}\``),
      '',
    ].join('\n');
    writeFileSync(join(runDir, 'report.md'), report);
    writeFileSync(join(runDir, 'events.json'), JSON.stringify({ runId, incidentId, startedAt, browserStartedAt, cast: story.cast, events, files }, null, 2));
    process.stdout.write(`\n${report}\nreport: ${join(runDir, 'report.md')}\n`);
  } finally {
    if (camera) await camera.stop().catch(() => null);
    for (const p of Object.values(people)) p.term.stop();
    if (!args.includes('--keep-room')) await resolveIncident(carol, orgSlug, incidentId, log).catch(() => undefined);
    releaseLock();
  }
}

/** One terminal's cast as a video in real time, so terminals share one clock. */
function realtimeVideo(runDir: string, who: Who): string | null {
  const gif = join(runDir, `${who}.gif`);
  const mp4 = join(runDir, `${who}.mp4`);
  const a = spawnSync('agg', ['--idle-time-limit', '100000', '--font-size', '14', join(runDir, who, 'terminal.cast'), gif], { stdio: 'pipe' });
  if (a.status !== 0) return null;
  const f = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', gif, '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', mp4], { stdio: 'pipe' });
  return f.status === 0 && existsSync(mp4) ? mp4 : null;
}

/** When a cast started, in ms: asciinema writes it into the header line. */
function castStartedAt(castPath: string): number {
  const header = JSON.parse(readFileSync(castPath, 'utf8').split('\n')[0]) as { timestamp?: number };
  return (header.timestamp ?? 0) * 1000;
}

/** The film: every terminal and the war room on one clock, then the same sped
 * up. Two people: their terminals side by side over the room. Three: a 2x2
 * grid, the room in the last cell. Each terminal plays from its own cast's
 * start and the room from the browser's, so a message posted in the room and
 * the band it raises in a terminal are on screen at the same moment. */
function composeFilm(runDir: string, cast: Who[], browserStartedAt: number, speed: number, log: (l: string) => void): Record<string, string> {
  const labels = join(runDir, 'labels');
  mkdirSync(labels, { recursive: true });
  makeLabels(labels);
  const starts = cast.map((w) => castStartedAt(join(runDir, w, 'terminal.cast')));
  const t0 = Math.min(...starts, browserStartedAt);
  const off = (t: number): string => (Math.max(0, t - t0) / 1000).toFixed(3);
  const inputs: string[] = [];
  cast.forEach((w, i) => inputs.push('-itsoffset', off(starts[i]), '-i', join(runDir, `${w}.mp4`)));
  inputs.push('-itsoffset', off(browserStartedAt), '-i', join(runDir, 'warroom.webm'));
  const room = cast.length;
  cast.forEach((w) => inputs.push('-i', join(labels, `${w}.png`)));
  inputs.push('-i', join(labels, 'room.png'));
  const labelOf = (i: number): number => room + 1 + i;
  const roomLabel = room + 1 + cast.length;
  // Every cell 960x726 (even sizes, as libx264 requires).
  const filters: string[] = [];
  cast.forEach((_, i) => {
    filters.push(`[${i}:v]scale=960:726:force_original_aspect_ratio=decrease,pad=960:726:(ow-iw)/2:0:color=0x1e2029,setsar=1[t${i}]`);
    filters.push(`[t${i}][${labelOf(i)}:v]overlay=W-w-12:H-h-10[l${i}]`);
  });
  filters.push(`[${room}:v]scale=960:726:force_original_aspect_ratio=decrease,pad=960:726:(ow-iw)/2:(oh-ih)/2:color=0x14161e,setsar=1[r]`);
  filters.push(`[r][${roomLabel}:v]overlay=W-w-12:8[rl]`);
  if (cast.length === 3) {
    filters.push('[l0][l1]hstack=inputs=2[top]', '[l2][rl]hstack=inputs=2[bottom]', '[top][bottom]vstack=inputs=2,scale=1600:-2,format=yuv420p[v]');
  } else {
    filters.push('[l0][l1]hstack=inputs=2[top]', '[rl]pad=1920:726:480:0:color=0x14161e[rp]', '[top][rp]vstack=inputs=2,scale=1600:-2,format=yuv420p[v]');
  }
  const film = join(runDir, 'incident.mp4');
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filters.join(';'), '-map', '[v]', '-r', '25', '-movflags', 'faststart', film], { stdio: 'pipe' });
  if (r.status !== 0) {
    log(`video: composite failed: ${r.stderr.toString().slice(-400)}`);
    return {};
  }
  const out: Record<string, string> = { film };
  const fast = join(runDir, `incident-x${speed}.mp4`);
  const s = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', film, '-vf', `setpts=PTS/${speed}`, '-r', '25', '-an', '-movflags', 'faststart', fast], { stdio: 'pipe' });
  if (s.status === 0) out['filmFast'] = fast;
  return out;
}

/** One small name tag per pane, drawn with Pillow (this ffmpeg has no drawtext). */
function makeLabels(dir: string): void {
  const py = `
from PIL import Image, ImageFont, ImageDraw
import sys
d = sys.argv[1]
font = None
for f in ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf']:
    try:
        font = ImageFont.truetype(f, 26)
        break
    except Exception:
        pass
tags = [
    ('alice', 'Alice  ·  edge', (138, 168, 255)),
    ('bob', 'Bob  ·  origin', (95, 211, 154)),
    ('dave', 'Dave  ·  deploys', (230, 140, 220)),
    ('room', 'War room  ·  Carol, incident commander', (255, 196, 92)),
]
for name, text, color in tags:
    w = int(font.getlength(text)) + 36
    im = Image.new('RGBA', (w, 46), (20, 22, 30, 225))
    dr = ImageDraw.Draw(im)
    dr.rectangle([0, 0, 6, 46], fill=color + (255,))
    dr.text((18, 8), text, font=font, fill=(235, 238, 245, 255))
    im.save(f'{d}/{name}.png')
`;
  execFileSync('python3', ['-c', py, dir]);
}

process.on('exit', releaseLock);

main().catch((error: unknown) => {
  process.stderr.write(`pair-harness failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
