// terminal/pair.ts — two people, two real Claude Code sessions, one war room.
//
//   pnpm nx run diagnosis-agent:pair-harness -- [flags]
//
// The one-terminal harness (index.ts) measures how a room reaches ONE person
// while scripted agents play the teammates. This plays the whole incident with
// two real interactive sessions instead: alice and bob each have their own
// machine (their own XDG directories, so their own room daemon, spool and
// cursors), their own checkout of the service, and their own share link. The
// incident commander, carol, works in the web war room, which is recorded too.
// Nobody skips permissions: every prompt Claude Code shows is answered the way
// a person at the keyboard would, after a moment to read it, and counted.
//
// What gets made: one recording per terminal, the war room from the browser,
// and one composite video (alice and bob side by side over the war room) in
// real time and sped up, plus a report of what each person saw and when.
//
//   --scenario=<key>        simulation scenario that opens the room (default cache-stampede)
//   --permissions=default|auto   Claude Code permission mode (default: default)
//   --mod=<dir>             load a mod with --plugin-dir (not needed once installed)
//   --beacon                also start Beacon on the room
//   --speed=N               speed of the fast cut (default 3)
//   --keep-room             leave the room open at the end
//
// Environment: CORE_API_BASE_URL, WEB_BASE_URL, LANDFALL_BIN, CLAUDE_BIN.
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

type Who = 'alice' | 'bob';
type Step =
  | { kind: 'chat'; text: string; note: string }
  | { kind: 'join'; who: Who }
  | { kind: 'type'; who: Who; text: string }
  | { kind: 'wait'; who: Who | 'both'; timeoutMs?: number }
  | { kind: 'press'; who: Who; key: string; note: string }
  | { kind: 'pause'; seconds: number; note?: string }
  | { kind: 'snap'; who: Who; note: string }
  | { kind: 'release-held'; who: Who }
  | { kind: 'corroborate'; who: Who; matching: RegExp; note: string }
  | { kind: 'resolve' }
  | { kind: 'exit' };

/** The incident, as two people would work it. */
const STORY: Step[] = [
  {
    kind: 'chat',
    note: 'carol pages both',
    text: 'Paging @alice and @bob: checkout is returning 5xx and the core-api database is at 95% CPU. Alice, take the database. Bob, take the catalog cache. Join from your terminals.',
  },
  { kind: 'join', who: 'alice' },
  { kind: 'join', who: 'bob' },
  { kind: 'wait', who: 'both' },
  { kind: 'type', who: 'alice', text: "What do the room's signals show for database CPU and connections over the last hour? Three short lines." },
  { kind: 'type', who: 'bob', text: 'Look at src/cache.js: how is the TTL set, and is there any jitter or coalescing of concurrent misses?' },
  { kind: 'wait', who: 'both' },
  {
    kind: 'type',
    who: 'bob',
    text: 'Share this with the room as a finding: the catalog cache gives every key the same fixed 60 second TTL with no jitter, so keys expire together and every miss hits the database at once.',
  },
  { kind: 'wait', who: 'bob' },
  { kind: 'release-held', who: 'bob' },
  { kind: 'pause', seconds: 6 },
  {
    kind: 'chat',
    note: 'carol asks alice',
    text: "@alice Bob's agent says the cache TTL has no jitter. Does the database CPU spike line up with a burst of cache expiries?",
  },
  { kind: 'wait', who: 'alice' },
  { kind: 'pause', seconds: 6, note: "alice is not typing; carol's message is on her screen" },
  { kind: 'snap', who: 'alice', note: 'alice sees carol' },
  { kind: 'press', who: 'alice', key: '1', note: 'alice presses 1: catch up' },
  { kind: 'pause', seconds: 3 },
  { kind: 'press', who: 'alice', key: 'Enter', note: 'alice sends the drafted catch-up' },
  { kind: 'wait', who: 'alice' },
  { kind: 'type', who: 'alice', text: 'Check whether the CPU spike starts when the cache misses jump. Keep it short.' },
  { kind: 'wait', who: 'alice' },
  { kind: 'corroborate', who: 'alice', matching: /jitter|TTL/i, note: "alice corroborates bob's finding in the war room" },
  { kind: 'pause', seconds: 8, note: "the admitted finding reaches bob's screen" },
  { kind: 'snap', who: 'bob', note: 'bob sees it admitted' },
  {
    kind: 'type',
    who: 'alice',
    text: 'Suggest the fix in the room: add random jitter to the cache TTL and coalesce concurrent misses for the same key. A suggestion only; a person applies it.',
  },
  { kind: 'wait', who: 'alice' },
  { kind: 'wait', who: 'bob' },
  { kind: 'pause', seconds: 6, note: "alice's suggestion reaches bob" },
  { kind: 'press', who: 'bob', key: '2', note: 'bob presses 2: show the room' },
  { kind: 'pause', seconds: 5 },
  { kind: 'snap', who: 'bob', note: 'bob room pane' },
  { kind: 'press', who: 'bob', key: 'Escape', note: 'bob closes the pane' },
  { kind: 'type', who: 'bob', text: 'Apply that suggestion to src/cache.js: add jitter to the TTL and coalesce concurrent misses per key. Then run the tests.' },
  { kind: 'wait', who: 'bob' },
  { kind: 'chat', note: 'carol closes', text: 'The jitter fix is rolling out and database CPU is coming down. Resolving the incident. Thanks, both of you.' },
  { kind: 'pause', seconds: 8 },
  { kind: 'resolve' },
  { kind: 'pause', seconds: 6 },
  { kind: 'exit' },
];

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
  // --compose=<runDir>: rebuild a finished run's film from its recordings.
  const composeDir = flag(args, '--compose');
  if (composeDir) {
    const dir = resolve(composeDir);
    const meta = existsSync(join(dir, 'events.json')) ? (JSON.parse(readFileSync(join(dir, 'events.json'), 'utf8')) as { browserStartedAt?: number }) : {};
    const opened = /^(\S+) browser: war room open/m.exec(readFileSync(join(dir, 'run.log'), 'utf8'));
    const browserAt = meta.browserStartedAt ?? (opened ? Date.parse(opened[1]) : 0);
    const made = composeFilm(dir, browserAt, Number(flag(args, '--speed') ?? 3), (l) => process.stdout.write(`${l}\n`));
    process.stdout.write(`${JSON.stringify(made, null, 2)}\n`);
    return;
  }
  const scenarioKey = flag(args, '--scenario') ?? 'cache-stampede';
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
  log(`run ${runId}: core-api ${CORE_API_BASE_URL}; landfall ${landfallBin}; ${agentVersion}; permissions=${permissionMode}${modDir ? `; mod=${modDir}` : ''}`);
  acquireLock();

  const [alice, bob, carol] = await ensureInvestigators({ count: 3, orgSlug, orgName: 'Collab Harness', log });
  await freshenSessions([alice, bob, carol], orgSlug, log);
  await ensureAdmissionGate(alice, orgSlug, log);

  const { materializeScenario } = await import('../collab/scenario');
  const before = await knownIncidentIds(alice, orgSlug);
  let incidentId = (await materializeScenario(alice, orgSlug, scenarioKey, log)).incidentId;
  if (before.has(incidentId)) {
    await resolveIncident(alice, orgSlug, incidentId, log);
    incidentId = (await materializeScenario(alice, orgSlug, scenarioKey, log)).incidentId;
  }
  mark('room', `the alert opened incident ${incidentId}`);
  if (args.includes('--beacon')) await startBeacon(alice, orgSlug, incidentId, log);

  const webBase = (process.env.WEB_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  const people: Record<Who, Person> = {} as Record<Who, Person>;
  let camera: BrowserRecorder | null = null;

  try {
    camera = await startBrowserRecording({ webBase, orgSlug, incidentId, accessToken: carol.accessToken, outDir: runDir, log });

    for (const [who, inv] of [['alice', alice], ['bob', bob]] as const) {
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

    const waitFor = async (who: Who | 'both', timeoutMs = 300_000): Promise<void> => {
      const list: Who[] = who === 'both' ? ['alice', 'bob'] : [who];
      const results = await Promise.all(list.map((w) => people[w].term.waitIdle(timeoutMs)));
      list.forEach((w, i) => log(`${w}: ${results[i]}`));
      if (results.includes('gone')) throw new Error('a terminal died mid-run');
    };

    for (const step of STORY) {
      switch (step.kind) {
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
          const events2 = (await readTimeline(people[step.who].inv.accessToken, orgSlug, incidentId)) as Array<{ seq?: number; type?: string; payload?: Record<string, unknown> }>;
          const claim = [...events2].reverse().find((e) => e.type === 'claim.staged' && step.matching.test(JSON.stringify(e.payload ?? {})));
          if (claim?.seq === undefined) {
            mark(step.who, 'found no staged finding to corroborate');
            break;
          }
          await corroborate(people[step.who].inv, orgSlug, incidentId, claim.seq, 'The CPU spike starts with the cache miss burst.');
          mark(step.who, `${step.note} (claim ${claim.seq})`);
          break;
        }
        case 'resolve':
          await resolveIncident(carol, orgSlug, incidentId, log);
          mark('carol (war room)', 'resolves the incident');
          break;
        case 'exit':
          for (const w of ['alice', 'bob'] as const) {
            people[w].scrollback = people[w].term.capture(10_000);
            people[w].term.type('/exit');
          }
          for (const w of ['alice', 'bob'] as const) await people[w].term.waitRecordingEnded();
          mark('both', '/exit');
          break;
      }
    }

    const browserVideo = camera ? await camera.stop() : null;
    const browserStartedAt = camera?.startedAt ?? startedAt;
    camera = null;

    // Score each person.
    const summary: string[] = [];
    for (const w of ['alice', 'bob'] as const) {
      const p = people[w];
      const file = findSessionFile(p.workspace, p.startedAt);
      const parsed = file ? parseSession(file) : null;
      const passive = p.term.statusLineHistory();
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
        '| at | Landfall on screen |',
        '|---|---|',
        ...passive.map((s) => `| ${Math.round((s.t - startedAt) / 1000)} s | ${s.text.replace(/\|/g, '\\|').replace(/\s{3,}.*$/, '') || '(none)'} |`),
        '',
        `transcript: \`${file ?? 'not found'}\``,
        '',
      );
    }

    // The film: alice | bob over the war room, on one clock.
    const files: Record<string, string> = {};
    const realtime = (who: Who): string | null => {
      const gif = join(runDir, `${who}.gif`);
      const mp4 = join(runDir, `${who}.mp4`);
      const a = spawnSync('agg', ['--idle-time-limit', '100000', '--font-size', '14', people[who].castPath, gif], { stdio: 'pipe' });
      if (a.status !== 0) return null;
      const f = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', gif, '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', mp4], { stdio: 'pipe' });
      return f.status === 0 && existsSync(mp4) ? mp4 : null;
    };
    const aliceMp4 = realtime('alice');
    const bobMp4 = realtime('bob');
    if (aliceMp4) files['alice'] = aliceMp4;
    if (bobMp4) files['bob'] = bobMp4;
    if (browserVideo) files['warRoom'] = browserVideo;
    if (aliceMp4 && bobMp4 && browserVideo) {
      Object.assign(files, composeFilm(runDir, browserStartedAt, speed, log));
    }

    const timeline = events.map((e) => `| ${Math.round((e.t - startedAt) / 1000)} s | ${e.who} | ${e.what.replace(/\|/g, '\\|')} |`);
    const report = [
      `# Two-person incident run ${runId}`,
      '',
      `${agentVersion} · permissions **${permissionMode}** · scenario ${scenarioKey} · incident ${incidentId} (${orgSlug})`,
      '',
      '## What happened',
      '',
      '| at | who | what |',
      '|---|---|---|',
      ...timeline,
      '',
      ...summary,
      '## Files',
      '',
      ...Object.entries(files).map(([k, v]) => `- ${k}: \`${v}\``),
      '',
    ].join('\n');
    writeFileSync(join(runDir, 'report.md'), report);
    writeFileSync(join(runDir, 'events.json'), JSON.stringify({ runId, incidentId, startedAt, browserStartedAt, events, files }, null, 2));
    process.stdout.write(`\n${report}\nreport: ${join(runDir, 'report.md')}\n`);
  } finally {
    if (camera) await camera.stop().catch(() => null);
    for (const p of Object.values(people)) p.term.stop();
    if (!args.includes('--keep-room')) await resolveIncident(carol, orgSlug, incidentId, log).catch(() => undefined);
    releaseLock();
  }
}

/** When a cast started, in ms: asciinema writes it into the header line. */
function castStartedAt(castPath: string): number {
  const header = JSON.parse(readFileSync(castPath, 'utf8').split('\n')[0]) as { timestamp?: number };
  return (header.timestamp ?? 0) * 1000;
}

/** The film: alice and bob side by side over the war room, on one clock, then
 * the same sped up. Each terminal plays from its own cast's start, the war room
 * from the browser's, so a message posted in the room and the band it raises
 * in a terminal are on screen at the same moment. */
function composeFilm(runDir: string, browserStartedAt: number, speed: number, log: (l: string) => void): Record<string, string> {
  const labels = join(runDir, 'labels');
  mkdirSync(labels, { recursive: true });
  makeLabels(labels);
  const aliceAt = castStartedAt(join(runDir, 'alice', 'terminal.cast'));
  const bobAt = castStartedAt(join(runDir, 'bob', 'terminal.cast'));
  const t0 = Math.min(aliceAt, bobAt, browserStartedAt);
  const off = (t: number): string => (Math.max(0, t - t0) / 1000).toFixed(3);
  const film = join(runDir, 'incident.mp4');
  // Terminals 960 wide each (one row, 1920); the war room under them at the
  // same height, centred. Every size is even, as libx264 requires.
  const r = spawnSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-itsoffset', off(aliceAt), '-i', join(runDir, 'alice.mp4'),
      '-itsoffset', off(bobAt), '-i', join(runDir, 'bob.mp4'),
      '-itsoffset', off(browserStartedAt), '-i', join(runDir, 'warroom.webm'),
      '-i', join(labels, 'alice.png'), '-i', join(labels, 'bob.png'), '-i', join(labels, 'room.png'),
      '-filter_complex',
      [
        '[0:v]scale=960:-2,setsar=1[a]',
        '[1:v]scale=960:-2,setsar=1[b]',
        '[a][3:v]overlay=W-w-12:H-h-10[al]',
        '[b][4:v]overlay=W-w-12:H-h-10[bl]',
        '[al][bl]hstack=inputs=2[top]',
        '[2:v]scale=-2:726,setsar=1,pad=1920:726:(ow-iw)/2:0:color=0x14161e[room]',
        '[room][5:v]overlay=(W-w)/2+350:8[rl]',
        '[top]scale=1920:726[t2]',
        '[t2][rl]vstack=inputs=2,scale=1600:-2,format=yuv420p[v]',
      ].join(';'),
      '-map', '[v]', '-r', '25', '-movflags', 'faststart', film,
    ],
    { stdio: 'pipe' },
  );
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
from PIL import Image, ImageDraw, ImageFont
import sys
d = sys.argv[1]
font = None
for f in ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf']:
    try:
        font = ImageFont.truetype(f, 26)
        break
    except Exception:
        pass
for name, text, color in [('alice', 'Alice  ·  her Claude Code', (138, 168, 255)), ('bob', 'Bob  ·  his Claude Code', (95, 211, 154)), ('room', 'War room  ·  Carol, incident commander', (255, 196, 92))]:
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

