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
//   --story=aws-trio|cache-pair|edge-live|edge-console  the incident to play (default aws-trio)
//   --permissions=default|auto   Claude Code permission mode (default: default)
//   --mod=<dir>             load a mod with --plugin-dir (not needed once installed)
//   --landfall-bin=<path>   the landfall binary (same as LANDFALL_BIN)
//   --speed=N               speed of the fast cut (default 3)
//   --keep-room             leave the room open at the end
//   --compose=<runDir>      rebuild a finished run's film and stop
//   --help                  print this and stop
//
// Environment: CORE_API_BASE_URL, WEB_BASE_URL, LANDFALL_BIN, CLAUDE_BIN. For
// Beacon to investigate, CORE_API_BASE_URL must be a core-api that can reach a
// model (BACKGROUND_ROLES including diagnosis); the start call runs it there.
//
// `edge-live` measures the edge components (specs/20261008-150000-edge-
// components/live.md): alice in a terminal with the mod, bob on "desktop" (no
// terminal: ~/lf-live/bob/checkout-service with his own XDG homes, his CLI
// signed in, and a .mcp.json for a Claude desktop Code tab; the harness writes
// his share link to ~/lf-live/bob/link.txt and waits up to 180 s for the
// operator's desktop session to paste it, see desktop.ts), carol in the war
// room. Every `expect` step is a row in the report's latency table (report.md
// and latency.json): appended at, seen at, latency ms.
//
// Every person's CLI is signed in as them (credentials.ts), the way
// `landfall login` would have left it, so the mod's key 5 votes as the
// person, not as whoever minted the link.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { checkCoreApiHealth, CORE_API_BASE_URL, resolveLandfallCliBin } from '../bootstrap';
import { ensureInvestigators } from '../collab/fleet';
import { corroborate, ensureAdmissionGate, readPresence, readTimeline } from '../collab/incident';
import type { Investigator } from '../collab/types';
import { acquireLock, releaseLock } from '../lock';
import { startBrowserRecording, type BrowserRecorder } from './browser';
import { writeCliCredentials } from './credentials';
import { prepareDesktop, waitForDesktopAgent, type DesktopSeat } from './desktop';
import { countLandfallRows } from './ledger';
import {
  headSeqOf,
  matcher,
  measure,
  measuresMarkdown,
  occurredAtMs,
  pickTimelineAnchor,
  timelineRows as readRows,
  waitForScreen,
  type Anchor,
  type ExpectAnchor,
  type Measure,
} from './measure';
import { changeSeverity, changeStatus, freshenSessions, injectChat, knownIncidentIds, mintShareLink, resolveIncident, stageClaim, startBeacon } from './room';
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
  /** Pastes the share link into the person's terminal; records anchor `join:<who>`. */
  | { kind: 'join'; who: Who }
  | { kind: 'type'; who: Who; text: string; anchor?: string }
  | { kind: 'wait'; who: Who | 'all'; timeoutMs?: number }
  | { kind: 'press'; who: Who; key: string; note: string; anchor?: string }
  /** A participant with no terminal: prepares their desktop folder and
   * sign-in, writes their link to link.txt for the operator's desktop session
   * to paste, and waits up to 180 s for their agent in presence (desktop.ts). */
  | { kind: 'desktop-join'; who: Who }
  /** A person stages a finding through the claims route with their own session. */
  | { kind: 'stage-claim'; who: Who; statement: string; claimClass?: string; anchor: string }
  /** carol sets the room's status through the API. */
  | { kind: 'status'; status: string; note: string; anchor: string }
  | { kind: 'severity'; severity: string; note: string }
  /** Wait for text in a person's pane and record the latency from `after`.
   * `background` starts it and moves on; `settle-expects` collects it. With
   * `changed`, what the regex matches on screen when the step starts does not
   * count: the step waits for a different match (a NEW Beacon step, not the
   * one already drawn). */
  | { kind: 'expect'; who: Who; text?: string; regex?: RegExp; timeoutMs: number; label: string; after?: ExpectAnchor; background?: boolean; snap?: boolean; changed?: boolean }
  /** The last staged claim, read as carol: when its corroboration and its
   * admission reach the room (API), and when the war room's page shows it. */
  | { kind: 'expect-web'; label: string; after: string; timeoutMs: number }
  | { kind: 'settle-expects' }
  /** Escape, only while a mod pane is open. */
  | { kind: 'close-pane'; who: Who }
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

/** A slash command that opens a mod pane: type it, let it draw, snap it, close it. */
function pane(who: Who, command: string, note: string, settleSeconds = 4): Step[] {
  return [
    { kind: 'type', who, text: command },
    { kind: 'pause', seconds: settleSeconds },
    { kind: 'snap', who, note },
    { kind: 'close-pane', who },
  ];
}

/** Widget-shaping events that put a new widget on the wall. */
const NEW_WIDGET_EVENTS = ['agent.widget.rendered', 'edge.widget'];
const DEPLOY_FINDING = 'Edge 5xx in eu-west-1 began at 14:32, the same minute web-edge v2.3.1 finished deploying.';

/** The edge components, live and measured (specs/20261008-150000-edge-components/live.md):
 * alice in Claude Code with the mod, bob on desktop, carol in the war room, Beacon. */
const EDGE_LIVE: Story = {
  scenario: 'cloudfront-5xx',
  cast: ['alice'],
  steps: [
    { kind: 'beacon' },
    { kind: 'desktop-join', who: 'bob' },
    {
      kind: 'chat',
      note: 'carol pages both',
      text: 'Paging @alice and @bob: CloudFront 5xx is up to about 6%, mostly eu-west-1. Alice, the edge, from your terminal. Bob, what changed, from Claude desktop.',
    },
    { kind: 'join', who: 'alice' },
    // Verification 1: the time from the paste to the room showing. A band is
    // drawn only once there is news; what a join visibly does at once is the
    // status line turning from "landfall: 🔴 landfall" to the room's title
    // and head count (run pair-1791465795925's snaps), so that is the mark.
    // It includes Claude Code's own turn: reading the link and calling
    // join_war_room.
    { kind: 'expect', who: 'alice', regex: /landfall: \S+ [^\n]*· \d+ here/, label: "alice's status line shows the room after pasting the link", after: 'join:alice', timeoutMs: 120_000, background: true },
    { kind: 'wait', who: 'alice' },
    { kind: 'settle-expects' },
    { kind: 'snap', who: 'alice', note: 'alice in the room' },
    // Beacon's step line: the next step drawn after this point, from the
    // latest agent.step before it was seen. `changed`: the step already on the
    // band when this starts is not the measurement (run pair-1791465795925
    // started this after a 120 s wait and timed a line drawn 10 s earlier).
    {
      kind: 'expect',
      who: 'alice',
      regex: /Beacon step \d+/,
      label: "Beacon's step line in alice's band",
      after: { timeline: ['agent.step'], pick: 'latest-before-seen', baseline: 'start' },
      timeoutMs: 180_000,
      background: true,
      snap: true,
      changed: true,
    },
    { kind: 'type', who: 'alice', text: "Read the CloudFront 5xx error rate by edge region for the incident window from the room's signals. Short answer." },
    { kind: 'wait', who: 'alice' },
    // Room to mod: bob's finding becomes alice's vote card.
    { kind: 'stage-claim', who: 'bob', statement: DEPLOY_FINDING, claimClass: 'observation', anchor: 'claim:bob' },
    { kind: 'expect', who: 'alice', text: DEPLOY_FINDING.slice(0, 34), label: "bob's finding as alice's vote card", after: 'claim:bob', timeoutMs: 30_000, snap: true },
    // Mod to room: key 5 records alice's vote as alice.
    { kind: 'press', who: 'alice', key: '5', note: 'alice presses 5: corroborate', anchor: 'vote:alice' },
    { kind: 'expect-web', label: "alice's key-5 vote", after: 'vote:alice', timeoutMs: 30_000 },
    { kind: 'pause', seconds: 3 },
    // A new widget toasts: measured from the first widget event after this point
    // (Beacon's, or the chart alice adds with key 4).
    { kind: 'expect', who: 'alice', regex: /New on the wall/, label: 'a new widget toasts in alice\'s terminal', after: { timeline: NEW_WIDGET_EVENTS, pick: 'first' }, timeoutMs: 300_000, background: true, snap: true },
    { kind: 'pin', who: 'alice' },
    ...pane('alice', '/who', 'alice: /who'),
    // Widget data refresh: the open wall re-reads every 15 s; its footer's age moves.
    { kind: 'type', who: 'alice', text: '/wall' },
    { kind: 'pause', seconds: 4 },
    { kind: 'snap', who: 'alice', note: 'alice: /wall' },
    { kind: 'expect', who: 'alice', regex: /live · updated/, label: 'the open wall says it is live', after: 'none', timeoutMs: 10_000 },
    { kind: 'pause', seconds: 16, note: 'the open wall re-reads on its own (15 s)' },
    { kind: 'snap', who: 'alice', note: 'alice: /wall 16 s later' },
    { kind: 'close-pane', who: 'alice' },
    { kind: 'settle-expects' },
    // cloudfront-5xx has an ALB origin (its healthy host count drops), so /lb has something to read.
    ...pane('alice', '/lb', 'alice: /lb (the scenario has an ALB origin)', 6),
    ...pane('alice', '/timeline', 'alice: /timeline'),
    // Room to mod: a status change reaches alice's status line and a toast.
    { kind: 'status', status: 'mitigated', note: 'carol sets the room to mitigated', anchor: 'status:mitigated' },
    { kind: 'expect', who: 'alice', regex: /is now mitigated|mitigated/i, label: "the status change reaches alice's terminal", after: 'status:mitigated', timeoutMs: 30_000, snap: true },
    ...pane('alice', '/incidents', 'alice: /incidents'),
    { kind: 'chat', note: 'carol closes', text: 'Rolled web-edge back to v2.3.0. 5xx is at baseline. Resolving. Thanks, both.' },
    { kind: 'pause', seconds: 6 },
    { kind: 'resolve' },
    { kind: 'pause', seconds: 8, note: 'the resolve reaches the status line' },
    { kind: 'snap', who: 'alice', note: 'alice after the resolve' },
    { kind: 'exit' },
  ],
};

/** The /landfall console against a live room (CONSOLE-SPEC, 2026-10-09): alice signs in already,
 * opens `/landfall`, lands on the incident picker, joins with Enter (no link pasted), and her
 * agent gets the room's shared context with no turn started. Then every tab is read live:
 * Home, Vote (bob's finding, key 5), Context, People, Wall, Timeline, LB, Incidents. */
const EDGE_CONSOLE: Story = {
  scenario: 'cloudfront-5xx',
  cast: ['alice'],
  steps: [
    { kind: 'beacon' },
    { kind: 'severity', severity: 'sev1', note: 'carol sets the incident to SEV1' },
    { kind: 'chat', note: 'carol pages alice', text: 'Paging @alice: CloudFront 5xx is up to about 6%, mostly eu-west-1. Can you take the edge from your terminal?' },
    { kind: 'pause', seconds: 6 },
    // The walkaround: signed in, no room, so /landfall lands on the picker.
    { kind: 'type', who: 'alice', text: '/landfall' },
    { kind: 'expect', who: 'alice', regex: /cloudfront-5xx/i, label: "alice's picker lists the new incident", after: 'none', timeoutMs: 20_000 },
    { kind: 'snap', who: 'alice', note: 'alice: /landfall lands on the picker' },
    { kind: 'press', who: 'alice', key: 'Enter', note: 'alice presses Enter: join', anchor: 'join:alice' },
    { kind: 'expect', who: 'alice', regex: /landfall: \S+ [^\n]*· \d+ here/, label: "alice's status line shows the room after Enter in the picker", after: 'join:alice', timeoutMs: 60_000, snap: true },
    { kind: 'pause', seconds: 4 },
    { kind: 'snap', who: 'alice', note: 'alice in the room: Home, shared context added' },
    { kind: 'close-pane', who: 'alice' },
    // The shared context reached the conversation on join: her agent answers without a tool.
    { kind: 'type', who: 'alice', text: 'From the shared context you were just given, and without calling any tool: what is the incident and its status? One line.' },
    { kind: 'wait', who: 'alice' },
    { kind: 'snap', who: 'alice', note: "alice's agent answers from the shared context" },
    {
      kind: 'expect',
      who: 'alice',
      regex: /Beacon step \d+/,
      label: "Beacon's step line in alice's band",
      after: { timeline: ['agent.step'], pick: 'latest-before-seen', baseline: 'start' },
      timeoutMs: 180_000,
      background: true,
      snap: true,
      changed: true,
    },
    { kind: 'type', who: 'alice', text: "Read the CloudFront 5xx error rate by edge region for the incident window from the room's signals. Short answer." },
    { kind: 'wait', who: 'alice' },
    { kind: 'stage-claim', who: 'bob', statement: DEPLOY_FINDING, claimClass: 'observation', anchor: 'claim:bob' },
    { kind: 'expect', who: 'alice', text: DEPLOY_FINDING.slice(0, 34), label: "bob's finding as alice's vote card", after: 'claim:bob', timeoutMs: 30_000, snap: true },
    ...pane('alice', '/landfall vote', 'alice: /landfall vote'),
    { kind: 'press', who: 'alice', key: '5', note: 'alice presses 5: corroborate', anchor: 'vote:alice' },
    { kind: 'expect-web', label: "alice's key-5 vote", after: 'vote:alice', timeoutMs: 30_000 },
    { kind: 'pause', seconds: 3 },
    { kind: 'expect', who: 'alice', regex: /New on the wall/, label: "a new widget toasts in alice's terminal", after: { timeline: NEW_WIDGET_EVENTS, pick: 'first' }, timeoutMs: 300_000, background: true, snap: true },
    { kind: 'pin', who: 'alice' },
    ...pane('alice', '/landfall context', 'alice: /landfall context', 6),
    ...pane('alice', '/landfall people', 'alice: /landfall people'),
    { kind: 'type', who: 'alice', text: '/landfall wall' },
    { kind: 'pause', seconds: 5 },
    { kind: 'snap', who: 'alice', note: 'alice: /landfall wall' },
    { kind: 'expect', who: 'alice', regex: /live · updated/, label: 'the open wall says it is live', after: 'none', timeoutMs: 10_000 },
    { kind: 'pause', seconds: 16, note: 'the open wall re-reads on its own (15 s)' },
    { kind: 'snap', who: 'alice', note: 'alice: /landfall wall 16 s later' },
    { kind: 'close-pane', who: 'alice' },
    { kind: 'settle-expects' },
    ...pane('alice', '/landfall timeline', 'alice: /landfall timeline'),
    ...pane('alice', '/landfall lb', 'alice: /landfall lb', 6),
    { kind: 'status', status: 'mitigated', note: 'carol sets the room to mitigated', anchor: 'status:mitigated' },
    { kind: 'expect', who: 'alice', regex: /is now mitigated|mitigated/i, label: "the status change reaches alice's terminal", after: 'status:mitigated', timeoutMs: 30_000, snap: true },
    ...pane('alice', '/landfall', 'alice: /landfall Home after mitigated'),
    ...pane('alice', '/landfall incidents', 'alice: /landfall incidents'),
    { kind: 'chat', note: 'carol closes', text: 'Rolled web-edge back to v2.3.0. 5xx is at baseline. Resolving. Thanks.' },
    { kind: 'pause', seconds: 6 },
    { kind: 'resolve' },
    { kind: 'pause', seconds: 8, note: 'the resolve reaches the status line' },
    { kind: 'snap', who: 'alice', note: 'alice after the resolve' },
    { kind: 'exit' },
  ],
};

const STORIES: Record<string, Story> = { 'aws-trio': AWS_TRIO, 'cache-pair': CACHE_PAIR, 'edge-live': EDGE_LIVE, 'edge-console': EDGE_CONSOLE };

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
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const binFlag = flag(args, '--landfall-bin');
  if (binFlag) process.env.LANDFALL_BIN = resolve(binFlag);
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
  const storyName = flag(args, '--story') ?? 'aws-trio';
  const story = STORIES[storyName];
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
  // Latency: named moments the room got something, and what each screen saw.
  const anchors = new Map<string, Anchor>();
  let lastAnchor: string | undefined;
  const setAnchor = (name: string, at: number, seq?: number): void => {
    anchors.set(name, { at, ...(seq !== undefined ? { seq } : {}) });
    lastAnchor = name;
  };
  const measures: Measure[] = [];
  const pending: Array<Promise<void>> = [];
  const desktops: DesktopSeat[] = [];
  let lastClaim: { seq: number; statement: string } | null = null;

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
      // Signed in as themselves, as `landfall login` would leave it. The
      // addresses go in the session's environment too: a signed-in CLI's
      // hooks and person reads go to LANDFALL_BASE_URL, and with none set
      // that is the hosted Landfall, which never minted this token.
      const instanceEnv = { LANDFALL_BASE_URL: CORE_API_BASE_URL, LANDFALL_WEB_URL: webBase };
      log(`${who}: CLI signed in (${writeCliCredentials(join(home, 'config'), inv.accessToken, orgSlug, instanceEnv)})`);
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
        `LANDFALL_BASE_URL=${CORE_API_BASE_URL}`,
        `LANDFALL_WEB_URL=${webBase}`,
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

    const runExpect = async (step: Extract<Step, { kind: 'expect' }>): Promise<void> => {
      const term = people[step.who]?.term;
      if (!term) {
        measures.push(measure(step.label, step.who, 'no terminal', null, null, step.timeoutMs, `${step.who} has no terminal in this story`));
        return;
      }
      const after = step.after ?? lastAnchor ?? 'none';
      // A timeline anchor is read after the fact; its baseline is now.
      let baseline = -1;
      if (typeof after === 'object' && (after.baseline ?? 'now') === 'now') baseline = headSeqOf(await readRows(carol.accessToken, orgSlug, incidentId));
      let matches = matcher(step.text, step.regex);
      if (step.changed && step.regex) {
        const regex = step.regex;
        const already = regex.exec(term.capture())?.[0];
        matches = (screen) => {
          const m = regex.exec(screen)?.[0];
          return m !== undefined && m !== already;
        };
      }
      const seenAt = await waitForScreen(term, matches, step.timeoutMs);
      if (seenAt !== null && step.snap) term.snap(`seen: ${step.label}`);
      let appendedAt: number | null = null;
      let anchorName = 'none';
      let detail: string | undefined;
      if (typeof after === 'object') {
        const rows = await readRows(carol.accessToken, orgSlug, incidentId).catch(() => []);
        const ev = pickTimelineAnchor(rows, after.timeline, baseline, after.pick ?? 'first', seenAt);
        anchorName = ev ? `${ev.type} #${ev.seq}` : `${after.timeline.join('|')} (none appended)`;
        appendedAt = ev ? occurredAtMs(ev, Date.now()) : null;
        const title = ev?.payload?.['title'] ?? (ev?.payload?.['widget'] as { title?: unknown } | undefined)?.title;
        if (title) detail = String(title).slice(0, 60);
      } else if (after !== 'none') {
        const a = anchors.get(after);
        anchorName = a ? `${after}${a.seq !== undefined ? ` #${a.seq}` : ''}` : `${after} (never recorded)`;
        appendedAt = a?.at ?? null;
      }
      const m = measure(step.label, step.who, anchorName, appendedAt, seenAt, step.timeoutMs, detail);
      measures.push(m);
      mark(step.who, seenAt === null ? `did not see "${step.label}" within ${Math.round(step.timeoutMs / 1000)} s` : `sees "${step.label}"${m.latencyMs !== null ? ` (${m.latencyMs} ms after ${anchorName})` : ''}`);
    };

    const runExpectWeb = async (step: Extract<Step, { kind: 'expect-web' }>): Promise<void> => {
      const a = anchors.get(step.after);
      const appendedAt = a?.at ?? null;
      if (!lastClaim) {
        measures.push(measure(step.label, 'carol', step.after, appendedAt, null, step.timeoutMs, 'no claim was staged'));
        return;
      }
      const claim = lastClaim;
      const prefix = claim.statement.slice(0, 34);
      const deadline = Date.now() + step.timeoutMs;
      let corroboratedAt: number | null = null;
      let admittedAt: number | null = null;
      let pageAt: number | null = null;
      let corroboratedSeq: number | undefined;
      while (Date.now() < deadline && (corroboratedAt === null || admittedAt === null || (camera && pageAt === null))) {
        if (corroboratedAt === null || admittedAt === null) {
          const rows = await readRows(carol.accessToken, orgSlug, incidentId).catch(() => []);
          const about = (type: string) => rows.find((e) => e.type === type && Number(e.payload?.['claimSeq']) === claim.seq);
          const c = about('claim.corroborated');
          if (c && corroboratedAt === null) {
            corroboratedAt = Date.now();
            corroboratedSeq = c.seq;
          }
          if (about('claim.admitted') && admittedAt === null) admittedAt = Date.now();
        }
        if (camera && pageAt === null) {
          // A heuristic: the finding's text, with a corroborated or admitted
          // mark near it, in the war room's visible text.
          const text = (await camera.bodyText()).replace(/\s+/g, ' ');
          const at = text.indexOf(prefix);
          if (at >= 0 && /admitted|corroborat/i.test(text.slice(Math.max(0, at - 400), at + 600))) pageAt = Date.now();
        }
        await sleep(300);
      }
      measures.push(measure(`${step.label}: corroboration on the timeline (API read as carol)`, 'carol', step.after, appendedAt, corroboratedAt, step.timeoutMs, corroboratedSeq !== undefined ? `claim ${claim.seq}, event ${corroboratedSeq}` : `claim ${claim.seq}`));
      measures.push(measure(`${step.label}: claim admitted (API read as carol)`, 'carol', step.after, appendedAt, admittedAt, step.timeoutMs, `claim ${claim.seq}`));
      if (camera) measures.push(measure(`${step.label}: shown in carol's war room (page text heuristic)`, 'carol', step.after, appendedAt, pageAt, step.timeoutMs, `claim ${claim.seq}`));
      mark('carol (war room)', `${step.label}: corroborated ${corroboratedAt !== null ? 'yes' : 'no'}, admitted ${admittedAt !== null ? 'yes' : 'no'}${camera ? `, on the page ${pageAt !== null ? 'yes' : 'no'}` : ''}`);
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
          setAnchor(`join:${step.who}`, Date.now());
          mark(step.who, 'pastes their share link');
          break;
        case 'type':
          await people[step.who].term.typeLikeAPerson(step.text);
          if (step.anchor) setAnchor(step.anchor, Date.now());
          mark(step.who, `types "${step.text}"`);
          break;
        case 'desktop-join': {
          const inv = byName.get(step.who);
          if (!inv) throw new Error(`no investigator named ${step.who}`);
          const link = await mintShareLink(inv, orgSlug, incidentId);
          const seat = prepareDesktop({ who: step.who, link, landfallBin, coreApiBase: CORE_API_BASE_URL, webBase, accessToken: inv.accessToken, orgSlug });
          desktops.push(seat);
          mark(step.who, `is handed their link for the desktop: ${link} (written to ${seat.linkFile})`);
          log(`${step.who}: open ${seat.folder} in the Claude desktop app's Code tab and paste ${link}; ${seat.mcpJson} runs landfall serve as "${seat.agentLabel}" (server ${'"'}landfall${'"'}), ${seat.settingsJson} enables it, ${seat.credentials} signs the CLI in`);
          log(`${step.who}: env ${Object.entries(seat.env).map(([k, v]) => `${k}=${v}`).join(' ')}`);
          log(`${step.who}: waiting up to 180 s for ${seat.agentLabel} in the room's presence`);
          const joinedAt = await waitForDesktopAgent(
            seat,
            async () => (await readPresence(carol.accessToken, orgSlug, incidentId)).participants,
            { humanActorId: inv.userId, timeoutMs: 180_000 },
          );
          measures.push(measure(`${step.who}'s desktop agent in the room's presence`, step.who, 'link handed over', seat.startedAt, joinedAt, 180_000, seat.agentLabel));
          mark(step.who, joinedAt !== null ? `their desktop agent is in the room (${Math.round((joinedAt - seat.startedAt) / 1000)} s after the link was handed over)` : 'never showed in the room within 180 s; the story goes on without them');
          break;
        }
        case 'stage-claim': {
          const inv = byName.get(step.who);
          if (!inv) throw new Error(`no investigator named ${step.who}`);
          const seq = await stageClaim(inv, orgSlug, incidentId, step.statement, step.claimClass);
          const returned = Date.now();
          const row = (await readRows(carol.accessToken, orgSlug, incidentId).catch(() => [])).find((e) => e.seq === seq);
          setAnchor(step.anchor, occurredAtMs(row, returned), seq);
          lastClaim = { seq, statement: step.statement };
          mark(step.who, `stages a finding through the API (claim ${seq}): "${step.statement}"`);
          break;
        }
        case 'severity':
          await changeSeverity(carol, orgSlug, incidentId, step.severity, log);
          mark('carol (war room)', step.note);
          break;
        case 'status': {
          const seq = await changeStatus(carol, orgSlug, incidentId, step.status, step.note, log);
          const returned = Date.now();
          const row = seq === null ? undefined : (await readRows(carol.accessToken, orgSlug, incidentId).catch(() => [])).find((e) => e.seq === seq);
          if (seq !== null) setAnchor(step.anchor, occurredAtMs(row, returned), seq);
          mark('carol (war room)', seq !== null ? `${step.note} (event ${seq})` : `${step.note}: refused`);
          break;
        }
        case 'expect':
          if (step.background) pending.push(runExpect(step).catch((err: unknown) => log(`expect "${step.label}" failed: ${String(err)}`)));
          else await runExpect(step);
          break;
        case 'expect-web':
          await runExpectWeb(step);
          break;
        case 'settle-expects':
          await Promise.all(pending.splice(0));
          break;
        case 'close-pane':
          for (let i = 0; i < 3 && /close \(esc\)/.test(people[step.who].term.capture()); i += 1) {
            people[step.who].term.keys('Escape');
            mark(step.who, 'closes the pane');
            await sleep(900);
          }
          break;
        case 'wait':
          await waitFor(step.who, step.timeoutMs);
          break;
        case 'press':
          people[step.who].term.keys(step.key);
          if (step.anchor) setAnchor(step.anchor, Date.now());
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
          await Promise.all(pending.splice(0));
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
      ...(measures.length
        ? ['## Measured', '', ...measuresMarkdown(measures), '']
        : []),
      ...(desktops.length
        ? [
            '## Desktop participants',
            '',
            ...desktops.flatMap((d) => [
              `- **${d.who}**: folder \`${d.folder}\` (open it in the Claude desktop app's Code tab; \`.mcp.json\` runs \`landfall serve\` as server \`landfall\`, enabled by \`.claude/settings.local.json\`)`,
              `  - share link: ${d.link} (in \`${d.linkFile}\`; the operator's desktop session pastes it, the harness redeems nothing)`,
              `  - CLI sign-in: \`${d.credentials}\``,
              `  - environment: ${Object.entries(d.env).map(([k, v]) => `\`${k}=${v}\``).join(' ')}`,
              `  - agent \`${d.agentLabel}\` in presence: ${d.joinedAt !== null ? `${Math.round((d.joinedAt - d.startedAt) / 1000)} s after the link was handed over` : 'never, within 180 s'}`,
            ]),
            '',
          ]
        : []),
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
    const desktopRecord = desktops.map((d) => ({ who: d.who, folder: d.folder, mcpJson: d.mcpJson, settingsJson: d.settingsJson, credentials: d.credentials, linkFile: d.linkFile, link: d.link, agentLabel: d.agentLabel, env: d.env, startedAt: d.startedAt, joinedAt: d.joinedAt }));
    writeFileSync(join(runDir, 'latency.json'), JSON.stringify({ runId, incidentId, story: storyName, measures, desktops: desktopRecord }, null, 2));
    writeFileSync(join(runDir, 'events.json'), JSON.stringify({ runId, incidentId, startedAt, browserStartedAt, cast: story.cast, events, files, measures, desktops: desktopRecord }, null, 2));
    process.stdout.write(`\n${report}\nreport: ${join(runDir, 'report.md')}\n`);
  } finally {
    if (camera) await camera.stop().catch(() => null);
    for (const p of Object.values(people)) p.term.stop();
    // A run that stopped part way still keeps what it measured.
    if (measures.length && !existsSync(join(runDir, 'latency.json'))) {
      writeFileSync(join(runDir, 'latency.json'), JSON.stringify({ runId, incidentId, story: storyName, partial: true, measures }, null, 2));
    }
    if (!args.includes('--keep-room')) await resolveIncident(carol, orgSlug, incidentId, log).catch(() => undefined);
    releaseLock();
  }
}

/** The header comment's usage block, as `--help` prints it. */
function usage(): string {
  const lines = readFileSync(__filename, 'utf8').split('\n');
  const out: string[] = [];
  for (const l of lines) {
    if (!l.startsWith('//')) break;
    out.push(l.replace(/^\/\/ ?/, ''));
  }
  return out.join('\n');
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
  if (cast.length === 1) {
    filters.push('[l0][rl]hstack=inputs=2,scale=1600:-2,format=yuv420p[v]');
  } else if (cast.length === 3) {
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
