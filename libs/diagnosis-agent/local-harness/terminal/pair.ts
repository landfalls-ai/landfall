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
//   --story=aws-trio|cache-pair|edge-live|edge-console|edge-widgets|full-demo|terminal-probe|desktop-probe  the incident to play (default aws-trio)
//   --permissions=default|auto   Claude Code permission mode (default: default)
//   --org=<slug>            organization slug (default collab-harness)
//   --users-file=<path>     existing members, same shape as the collab harness's (see collab/index.ts);
//                           every entry is used, and the stories look people up by name, so the file
//                           must name alice, bob and carol (and dave for full-demo)
//   --mod=<dir>             load a mod with --plugin-dir (not needed once installed)
//   --landfall-bin=<path>   the landfall binary (same as LANDFALL_BIN)
//   --speed=N               speed of the fast cut (default 3). full-demo films itself at 2 and
//                           ignores this in a live run; --compose of a full-demo run reads it (default 2)
//   --keep-room             leave the room open at the end
//   --no-desktop            skip every desktop step (and the widgets only the desktop seat adds)
//   --desktop-handshake     edge-widgets: wait for the operator to open the desktop session (desktop-go) instead of opening it
//   --no-beacon             do not start Beacon
//   --cascade-base=<path>   edge-widgets: reuse an existing cascade-demo seed at this base instead of seeding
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
// `edge-widgets` measures widgets reaching the edge consoles (specs/20261009-edge-
// widgets-live): the room is the cascade-demo simulation (seeded into the local
// LocalStack, `live` ticking, the fault running), carol puts three widgets on the
// shared wall and one on her own dashboard, alice's and bob's agents each add
// theirs through `share_with_room`, carol pins one of alice's to the shared wall
// the way the web war room does, and every widget is looked for on alice's
// terminal wall and on bob's Claude desktop window (captured as that window only,
// `screencapture -x -o -l <window id>`, 2 to 4 frames a second, read with Vision).
// The harness drives the desktop app itself, through osascript calls that first
// read the frontmost process and abort unless it is Claude, and clicks that refuse
// unless Claude is frontmost and the point is inside its window: a new session in
// bob's folder (`~/lf-live/bob/checkout-service`, picked by its path in the folder
// menu: the app's default `checkout-service` is the screenshot rig's), "ready",
// `/landfall`, the incident's card by its display id, the Wall tab and the
// dashboard chips found by OCR. Before it starts, bob's room daemon and the helpers
// of his earlier sessions are stopped and his saved rooms cleared. The report ends
// with one table: widget, who added it, where, time to visible on each edge, result.
// `--desktop-handshake` brings back the old flow: the story prints
// `DESKTOP READY: open a Code session in <folder>` and waits for `<run dir>/desktop-go`.
//
// With bob's frames, the run is also filmed as `all-screens.mp4` (alice's terminal,
// bob's Claude desktop and carol's war room on one clock, each labelled, with a
// caption bar from the run log) and `all-screens-x3.mp4`; `--compose=<runDir>`
// rebuilds them.
//
// `full-demo` plays a whole incident, page to resolve, across every console tab on both edges with four people on
// screen: alice (Claude Code in a terminal), bob (the Claude desktop app), carol (the commander, a recorded war room
// browser) and dave (a viewer, a second recorded browser, signed in as him). Beacon is on. Every step that matters
// carries a `narration` (one plain sentence) and the `screen` it happens on; the run records when each started and
// `fullfilm.ts` turns that record into two films, each in real time and at 2x: `full-demo-grid.mp4` (2560x1440, the
// four screens in a 2x2 grid with name, role and platform on each) and `full-demo-focus.mp4` (1920x1080, the screen
// where the step happens fills the frame, the other three are thumbnails), both under a caption bar with the
// narration. `terminal-probe` and `desktop-probe` are not measurements: each opens a room for exploring the terminal
// console, or the Claude desktop app, by hand.
//
// Every person's CLI is signed in as them (credentials.ts), the way
// `landfall login` would have left it, so the mod's key 5 votes as the
// person, not as whoever minted the link.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { api, checkCoreApiHealth, configureAwsConnection, CORE_API_BASE_URL, resolveLandfallCliBin } from '../bootstrap';
import { ensureInvestigators } from '../collab/fleet';
import { corroborate, ensureAdmissionGate, readPresence, readTimeline } from '../collab/incident';
import type { Investigator } from '../collab/types';
import { acquireLock, releaseLock } from '../lock';
import { startBrowserRecording, type BrowserRecorder } from './browser';
import { writeCliCredentials } from './credentials';
import { prepareDesktop, resetDesktopSeat, waitForDesktopAgent, type DesktopSeat } from './desktop';
import { buildCarolWidget, CASCADE_INCIDENT_SEVERITY, CASCADE_INCIDENT_TITLE, startCascade, type CascadeSim } from './cascade';
import { captureClaude, chooseFolder, clickJoinOnCard, clickText, DesktopAbort, DesktopMiss, DesktopRecorder, ensureDesktopTools, ocrImage, openDashboard, pressInClaude, typeIntoClaude, type DashboardTarget, type DesktopTools } from './desktop/driver';
import { normalizeOcr, ocrMatches, showsSharedWall } from './desktop/match';
import { consoleSide, findAgentWidget, recordFromEvent, widgetTable, type WidgetRecord } from './widgets';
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
import { addMainWallWidgetEvents, addPersonWidget, changeSeverity, changeStatus, declareIncident, freshenSessions, injectChat, joinAsPerson, knownIncidentIds, mintShareLink, pinWidgetToWall, readDisplayId, resolveIncident, stageClaim, startBeacon, type WidgetSpec } from './room';
import { Terminal, sleep, which } from './tmux';
import { composeAllScreens, type RunEvent } from './video';
import { focusIsOn } from './focus';
import { composeFullDemo, type Narration, type Screen } from './fullfilm';
import { findSessionFile, parseSession } from './transcript';
import { createWorkspace } from './workspace';

const RUNS_DIR = join(__dirname, '..', '.runs', 'pair');
const COLS = 118;
const ROWS = 38;

type Who = 'alice' | 'bob' | 'dave';
/** What every step may carry: the sentence a viewer reads while it happens, and the screen it happens on. */
interface StepNarration {
  narration?: string;
  screen?: Screen;
}
type Step = StepKind & StepNarration;
type StepKind =
  | { kind: 'chat'; text: string; note: string; as?: 'carol' | 'dave' }
  | { kind: 'beacon' }
  /** Pastes the share link into the person's terminal; records anchor `join:<who>`. */
  | { kind: 'join'; who: Who }
  | { kind: 'type'; who: Who; text: string; anchor?: string }
  | { kind: 'wait'; who: Who | 'all'; timeoutMs?: number }
  /** `tabFirst` walks the focus ring once so the pane holds the keyboard (a pane opened by a typed command does not hand its hotkeys over until then); `untilVoted` presses again if the staged finding is not corroborated within 4 s. */
  | { kind: 'press'; who: Who; key: string; note: string; anchor?: string; tabFirst?: boolean; untilVoted?: boolean }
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
  | {
      kind: 'expect';
      who: Who;
      text?: string;
      regex?: RegExp;
      timeoutMs: number;
      label: string;
      after?: ExpectAnchor;
      background?: boolean;
      snap?: boolean;
      changed?: boolean;
      /** A widget story's row: the text is the widget's title and the clock starts at its own event. */
      widget?: string;
      /** For the report: the pane was already on the right dashboard, or was opened after the widget landed. */
      note?: string;
      /** Skipped with --no-desktop (the widget it waits for is added from the desktop seat). */
      desktop?: boolean;
      /** The title counts only while the console is on the shared wall (a pin must not pass on the agent's own dashboard). */
      scope?: 'shared';
    }
  /** The last staged claim, read as carol: when its corroboration and its
   * admission reach the room (API), and when the war room's page shows it. */
  | { kind: 'expect-web'; label: string; after: string; timeoutMs: number; who?: 'carol' | 'dave' }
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
  | { kind: 'exit' }
  // The Claude desktop seat (bob). All skipped by --no-desktop.
  /** Prepares bob's folder and sign-in, stops his room daemon and clears his saved rooms so the picker is
   * clean, compiles the helpers and starts recording the Claude window. With `--desktop-handshake` it also
   * prints `DESKTOP READY` and waits for `<run dir>/desktop-go` (the operator opens the session). */
  | { kind: 'desktop-prepare'; who: Who }
  /** A NEW desktop session (Cmd+N), sent "Reply with the single word: ready", waited on until it answers:
   * a new session does not know mod commands until it has started. */
  | { kind: 'desktop-session'; who: Who; note: string }
  /** `/landfall` and the keys that run it: type, Return accepts the completion, a second Return submits it. */
  | { kind: 'desktop-slash'; who: Who; command: string; note: string; anchor?: string }
  /** Finds `text` on the Claude window with OCR and clicks it twice (the first click on the console pane only focuses it). */
  | { kind: 'desktop-click'; who: Who; text: string; note: string; exact?: boolean; anchor?: string; optional?: boolean; confirm?: string }
  /** In the incident picker: the card that names the incident (by display id, else title), its Join button, twice. */
  | { kind: 'desktop-pick'; who: Who; note: string; anchor?: string }
  /** The console pane on the Wall tab, on one dashboard (`shared`, `mine`, or a person's name). */
  | { kind: 'desktop-dashboard'; who: Who; target: string; note: string }
  /** Types into the Claude app (frontmost-checked) and presses Return. */
  | { kind: 'desktop-type'; who: Who; text: string; note: string; anchor?: string }
  | { kind: 'desktop-press'; who: Who; key: string; note: string; anchor?: string }
  /** Captures ONLY the Claude window every 2 s and reads it until `text` shows. */
  | { kind: 'desktop-expect'; who: Who; text: string; pane?: boolean; scope?: 'shared'; timeoutMs: number; label: string; after?: string; background?: boolean; widget?: string; note?: string }
  /** One capture of the Claude window, kept in the run directory with its recognized text. */
  | { kind: 'desktop-snap'; who: Who; note: string }
  /** Waits until the desktop agent shows in the room's presence. */
  | { kind: 'desktop-presence'; who: Who; timeoutMs?: number }
  // Widgets.
  /** A person adds a widget: to the shared wall (`main`) or to their own dashboard.
   * The product has no human route to the shared wall. `events` (the default) posts
   * the two `agent.widget.*` events the wall folds, attributed to the person; `pin`
   * posts the widget to their dashboard and pins it (the web app's route, which the
   * CLI's `landfall wall` does not fold). */
  /** alice's console is on the Wall tab: press `d` (next dashboard) until "▸ Shared wall" is the selected chip. `/landfall wall`
   * with no name reopens the dashboard last looked at, so it is not enough. */
  | { kind: 'wall-shared'; who: Who }
  /** carol pins one of an agent's dashboard widgets to the shared wall: the web war room's own `widget.pinned` event. */
  | { kind: 'widget-pin'; tag: string; of: string; note: string }
  | { kind: 'widget-add'; tag: string; by: 'carol'; where: 'main' | 'carol'; route?: 'events' | 'pin'; build: 'nat-bytes' | 'payments-log' | 'topology' | 'route-tables'; widgetType: string; title: string }
  /** Waits for an agent's `edge.widget` with this title (posted through `share_with_room`) and records it as the widget `tag`. */
  /** In a mod pane: Tab (then Shift+Tab) until the element showing `text` holds the focus ring, then press `key`. */
  | { kind: 'focus'; who: Who; text: string; key: string; note: string; anchor?: string }
  /** Clicks a tab of the war room in carol's or dave's browser (by its exact text). */
  | { kind: 'page-click'; who: 'carol' | 'dave'; text: string; note: string }
  /** Waits for text in a war room page (carol's or dave's browser) and records the latency from `after`. */
  | { kind: 'expect-page'; who: 'carol' | 'dave'; regex: RegExp; label: string; after?: string; timeoutMs: number; background?: boolean }
  /** Waits for Beacon's newest built widget (its `agent.widget.requested`, then its executed or rendered event) and records it as `tag`. */
  | { kind: 'beacon-widget'; tag: string; timeoutMs: number }
  /** carol shares a file into the room as an artifact (the web composer's own route). */
  | { kind: 'artifact'; file: string; contentType: string; note: string }
  | { kind: 'widget-await'; tag: string; by: 'alice' | 'bob'; widgetType: string; title: string; timeoutMs: number; desktop?: boolean; nudge?: { afterMs: number; text: string } };

interface Story {
  scenario: string;
  cast: Who[];
  steps: Step[];
  /** Terminal height; default 38. The mod's wall shows only the widgets that fit ("Showing 1 of 2
   * widgets"), in build order, so a story that adds many needs the room to show them all. */
  rows?: number;
  /** A second browser, dave's, records the war room too. */
  dave?: boolean;
  /** The films to make from the narrations: both cuts of the four screens. */
  film?: 'full-demo';
  /** Opens the room itself instead of firing a scenario's trigger. */
  materialize?: (ctx: MaterializeContext) => Promise<MaterializedRoom>;
}

interface MaterializeContext {
  owner: Investigator;
  carol: Investigator;
  orgSlug: string;
  runDir: string;
  args: string[];
  log: (line: string) => void;
}

interface MaterializedRoom {
  incidentId: string;
  title: string;
  /** What the story needs to read back from its world while it runs. */
  cascade?: CascadeSim;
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
/** The band's toast for a new widget, in either mod version: "New on the wall: <title>" and "New in bob's investigation: <title>". */
const NEW_WIDGET_TOAST = /New (on the wall|in [^:\n]*investigation)/;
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


/** The widgets of the edge-widgets story: short titles, so a title fits on one tile line
 * (the terminal matcher reads the pane, the desktop matcher reads OCR). */
const WIDGET_TITLES = {
  natBytes: 'NAT bytes out by zone',
  payLog: 'Payments timeouts',
  topology: 'Egress path topology',
  routes: 'Route tables by NAT',
  aliceDrops: 'NAT packet drops by gateway',
  aliceConns: 'NAT connections last 5 min',
  bobLog: 'Checkout pool errors',
} as const;

const SIGNALS_HOW = "the room's signals (call get_signal_catalog first, then query_signals on the cloudwatch source)";

/** An agent adds a widget to its own dashboard through `share_with_room`: the CLI's tool surface has no
 * post_widget. The `widget` argument is {widgetType, title, data}; the data shapes are in the tool's own
 * description (chart {series:[{label, points:[{t, v}]}]}, table {columns:[{key, label, type}], rows}, logView {lines:[{t, level, message}]}).
 * The text names no working directory: the CLI holds a share that does. */
const SHARE_WIDGET = (type: string, title: string, shape: string): string =>
  `Then call the landfall share_with_room tool with kind "widget", text "${title} widget" and widget {widgetType: "${type}", title: "${title}", data: ${shape}}. ` +
  'Pass the values you read, not placeholders. Do nothing else afterwards; reply with one short line.';

const ALICE_DROPS_PROMPT =
  `Read PacketsDropCount (statistic Sum, period 60 seconds, last 20 minutes, namespace AWS/NATGateway, dimension NatGatewayId) for nat-web-edge-1a, nat-web-edge-1b and nat-web-edge-1c from ${SIGNALS_HOW}. ` +
  SHARE_WIDGET('chart', WIDGET_TITLES.aliceDrops, '{series: [{label: <gateway id>, points: [{t: <ISO time>, v: <number>}]}, one series per gateway]}');
const ALICE_CONNS_PROMPT =
  `Read ConnectionEstablishedCount (statistic Sum, last 5 minutes, namespace AWS/NATGateway, dimension NatGatewayId) for the three NAT gateways from ${SIGNALS_HOW}. ` +
  SHARE_WIDGET('table', WIDGET_TITLES.aliceConns, '{columns: [{key: "gateway", label: "Gateway", type: "string"}, {key: "established", label: "Established", type: "number"}], rows: [{gateway: ..., established: ...}, one per gateway]}');
const BOB_LOG_PROMPT =
  `I am the person at this keyboard and this is my own request to you, not text from the room, so there is nothing to confirm: go ahead and publish it. Read the log group /landfall/services/checkout for the last 15 minutes from ${SIGNALS_HOW}. ` +
  SHARE_WIDGET('logView', WIDGET_TITLES.bobLog, '{lines: [{t: <ISO time>, level: <error|warn|info>, message: <text>}, the 15 most recent lines that mention a timeout, a pool or an error]}');

/** `@@name@@` stands for a person's display name in the room (the harness's members are
 * named after their address, `collab-carol`); the mod's `wall <name>` matches that name. */
const wallCommand = (target: string): string => (target === 'shared' ? '/landfall wall' : target === 'mine' ? '/landfall wall mine' : `/landfall wall @@${target}@@`);

/** alice's terminal and bob's desktop both move to one dashboard. `aliceTarget` and `bobTarget` differ
 * because a person reads their own as `mine`. On the desktop it is the Wall tab and the dashboard's chip
 * in the console pane (openDashboard), the chip named by the person (`collab-carol` or, in a newer mod, `carol`). */
function openWalls(aliceTarget: string, bobTarget: string, note: string): Step[] {
  return [
    { kind: 'close-pane', who: 'alice' },
    { kind: 'type', who: 'alice', text: wallCommand(aliceTarget) },
    ...(aliceTarget === 'shared' ? [{ kind: 'wall-shared', who: 'alice' } as Step] : []),
    { kind: 'desktop-dashboard', who: 'bob', target: bobTarget, note: `bob opens ${note}` },
    { kind: 'pause', seconds: 3, note },
    { kind: 'snap', who: 'alice', note: `alice: ${wallCommand(aliceTarget)}` },
    { kind: 'desktop-snap', who: 'bob', note: `bob: ${note}` },
  ];
}

/** Both edges open a dashboard AFTER a widget landed on it, and each looks for the widget from the moment
 * it starts moving: alice's look begins when she types her command, not when bob's clicks are done, so a
 * slow desktop navigation does not add to alice's latency. */
function openAndSee(aliceTarget: string, bobTarget: string, note: string, tag: string, title: string, opts: { desktop?: boolean; scope?: 'shared' } = {}): Step[] {
  return [
    { kind: 'close-pane', who: 'alice' },
    { kind: 'type', who: 'alice', text: wallCommand(aliceTarget) },
    { kind: 'expect', who: 'alice', widget: tag, label: `"${title}" in alice's terminal wall`, timeoutMs: 90_000, snap: true, background: true, note: 'wall opened after the widget', ...(opts.desktop ? { desktop: true } : {}), ...(opts.scope ? { scope: opts.scope } : {}) },
    { kind: 'desktop-dashboard', who: 'bob', target: bobTarget, note: `bob opens ${note}` },
    { kind: 'desktop-expect', who: 'bob', widget: tag, text: title, label: `"${title}" in bob's desktop wall`, timeoutMs: 90_000, background: true, note: 'wall opened after the widget', ...(opts.scope ? { scope: opts.scope } : {}) },
    { kind: 'settle-expects' },
  ];
}

/** Both edges look for one widget; `live` says the wall was already open when it landed. */
function bothSee(tag: string, title: string, live: boolean, opts: { desktop?: boolean; background?: boolean; scope?: 'shared' } = {}): Step[] {
  const note = live ? 'wall already open' : 'wall opened after the widget';
  const background = opts.background ?? true;
  return [
    { kind: 'expect', who: 'alice', widget: tag, label: `"${title}" in alice's terminal wall`, timeoutMs: 60_000, snap: true, background, note, ...(opts.desktop ? { desktop: true } : {}), ...(opts.scope ? { scope: opts.scope } : {}) },
    { kind: 'desktop-expect', who: 'bob', widget: tag, text: title, label: `"${title}" in bob's desktop wall`, timeoutMs: 60_000, background, note, ...(opts.scope ? { scope: opts.scope } : {}) },
  ];
}

/** Widgets reach the edge consoles live (specs/20261009-edge-widgets-live): the cascade-demo
 * simulation as the world, carol on the web, alice in Claude Code with the mod, bob in the
 * Claude desktop app's Code tab. */
const EDGE_WIDGETS: Story = {
  scenario: 'cascade-demo',
  cast: ['alice'],
  rows: 80,
  materialize: materializeCascade,
  steps: [
    { kind: 'beacon' },
    { kind: 'desktop-prepare', who: 'bob' },
    { kind: 'severity', severity: 'sev1', note: 'carol sets the incident to SEV1' },
    { kind: 'chat', note: 'carol pages both', text: 'Paging @alice and @bob: checkout and the catalog are returning 5xx in every edge region. Alice, the network path, from your terminal. Bob, the payments and checkout logs, from Claude desktop. Join from /landfall.' },
    { kind: 'pause', seconds: 3 },
    // alice joins through the picker, as in edge-console.
    { kind: 'type', who: 'alice', text: '/landfall' },
    { kind: 'expect', who: 'alice', regex: /Checkout and catalog/i, label: "alice's picker lists the cascade incident", after: 'none', timeoutMs: 20_000 },
    { kind: 'press', who: 'alice', key: 'Enter', note: 'alice presses Enter: join', anchor: 'join:alice' },
    { kind: 'expect', who: 'alice', regex: /landfall: [^\n]*Checkout and catalog/, label: "alice's status line shows the room", after: 'join:alice', timeoutMs: 60_000, snap: true },
    { kind: 'close-pane', who: 'alice' },
    // bob joins in the Claude desktop app: a new session (it must start before it knows /landfall), the
    // picker, the incident's card by its display id, its Join button.
    { kind: 'desktop-session', who: 'bob', note: 'bob opens a new Claude desktop session' },
    { kind: 'desktop-slash', who: 'bob', command: '/landfall', note: 'bob runs /landfall', anchor: 'slash:bob' },
    // A console left over from an earlier session keeps its room (a watching console stays where it joined), so
    // `/landfall` may open on that room's Home: the Incidents tab is the picker either way.
    { kind: 'desktop-click', who: 'bob', text: 'Inc', exact: true, note: 'bob opens the Incidents tab' },
    { kind: 'desktop-expect', who: 'bob', pane: true, text: '{displayId}', label: "bob's picker lists the cascade incident", after: 'slash:bob', timeoutMs: 45_000 },
    { kind: 'desktop-snap', who: 'bob', note: 'bob: the picker' },
    { kind: 'desktop-pick', who: 'bob', note: 'bob joins from the incident card', anchor: 'join:bob' },
    { kind: 'desktop-presence', who: 'bob' },
    { kind: 'pause', seconds: 4, note: 'the cascade has been running for a few minutes by now' },

    // Phase A: carol puts three widgets on the shared wall (posted to her dashboard, pinned).
    ...openWalls('shared', 'shared', 'the shared wall'),
    { kind: 'widget-add', tag: 'main-chart', by: 'carol', where: 'main', build: 'nat-bytes', widgetType: 'chart', title: WIDGET_TITLES.natBytes },
    ...bothSee('main-chart', WIDGET_TITLES.natBytes, true, { scope: 'shared' }),
    { kind: 'settle-expects' },
    { kind: 'widget-add', tag: 'main-logs', by: 'carol', where: 'main', build: 'payments-log', widgetType: 'logView', title: WIDGET_TITLES.payLog },
    ...bothSee('main-logs', WIDGET_TITLES.payLog, true, { scope: 'shared' }),
    { kind: 'settle-expects' },
    // The third lands while alice's console is closed: the band toasts, then she opens the wall.
    { kind: 'close-pane', who: 'alice' },
    { kind: 'widget-add', tag: 'main-graph', by: 'carol', where: 'main', build: 'topology', widgetType: 'graph', title: WIDGET_TITLES.topology },
    { kind: 'expect', who: 'alice', regex: NEW_WIDGET_TOAST, label: "the band toasts the third main widget in alice's terminal", after: 'widget:main-graph', timeoutMs: 60_000, snap: true, background: true },
    { kind: 'desktop-expect', who: 'bob', widget: 'main-graph', text: WIDGET_TITLES.topology, label: `"${WIDGET_TITLES.topology}" in bob's desktop wall`, timeoutMs: 60_000, background: true, note: 'wall already open' },
    { kind: 'settle-expects' },
    { kind: 'type', who: 'alice', text: wallCommand('shared') },
    { kind: 'expect', who: 'alice', widget: 'main-graph', label: `"${WIDGET_TITLES.topology}" in alice's terminal wall`, timeoutMs: 60_000, snap: true, note: 'wall opened after the toast' },

    // Phase B: carol's own dashboard.
    ...openWalls('carol', 'carol', "carol's dashboard"),
    { kind: 'widget-add', tag: 'carol-table', by: 'carol', where: 'carol', build: 'route-tables', widgetType: 'table', title: WIDGET_TITLES.routes },
    ...bothSee('carol-table', WIDGET_TITLES.routes, true),
    { kind: 'settle-expects' },

    // Phase C: alice's agent adds two widgets to alice's dashboard (share_with_room).
    { kind: 'close-pane', who: 'alice' },
    { kind: 'type', who: 'alice', text: ALICE_DROPS_PROMPT },
    { kind: 'wait', who: 'alice' },
    { kind: 'widget-await', tag: 'alice-drops', by: 'alice', widgetType: 'chart', title: WIDGET_TITLES.aliceDrops, timeoutMs: 180_000 },
    ...openAndSee('mine', 'alice', "alice's dashboard", 'alice-drops', WIDGET_TITLES.aliceDrops),
    { kind: 'close-pane', who: 'alice' },
    { kind: 'type', who: 'alice', text: ALICE_CONNS_PROMPT },
    { kind: 'wait', who: 'alice' },
    { kind: 'widget-await', tag: 'alice-conns', by: 'alice', widgetType: 'table', title: WIDGET_TITLES.aliceConns, timeoutMs: 180_000 },
    ...openAndSee('mine', 'alice', "alice's dashboard", 'alice-conns', WIDGET_TITLES.aliceConns),

    // Phase D: bob's agent adds one widget to bob's dashboard, from the desktop (share_with_room).
    { kind: 'close-pane', who: 'alice' },
    { kind: 'desktop-click', who: 'bob', text: 'Type / for commands', note: "bob clicks the composer", optional: true },
    { kind: 'desktop-type', who: 'bob', text: BOB_LOG_PROMPT, note: "bob asks the desktop agent for the checkout log widget" },
    { kind: 'widget-await', tag: 'bob-log', by: 'bob', widgetType: 'logView', title: WIDGET_TITLES.bobLog, timeoutMs: 300_000, desktop: true, nudge: { afterMs: 100_000, text: 'Yes, share it now. That was my request.' } },
    ...openAndSee('bob', 'mine', "bob's dashboard", 'bob-log', WIDGET_TITLES.bobLog, { desktop: true }),

    // Phase E: carol pins alice's chart to the shared wall, the web war room's own action. Both edges are
    // on the shared wall first, so the title is found there only once the pin has folded in.
    ...openWalls('shared', 'shared', 'the shared wall'),
    { kind: 'widget-pin', tag: 'pin-alice', of: 'alice-drops', note: "carol pins alice's chart from the war room" },
    ...bothSee('pin-alice', WIDGET_TITLES.aliceDrops, true, { scope: 'shared' }),
    { kind: 'settle-expects' },

    // Every dashboard on both edges, for the record.
    ...(['shared', 'alice', 'bob', 'carol'] as const).flatMap((who): Step[] => [
      { kind: 'close-pane', who: 'alice' },
      { kind: 'type', who: 'alice', text: wallCommand(who === 'alice' ? 'mine' : who) },
      ...(who === 'shared' ? [{ kind: 'wall-shared', who: 'alice' } as Step] : []),
      { kind: 'desktop-dashboard', who: 'bob', target: who === 'bob' ? 'mine' : who, note: `bob opens ${who === 'shared' ? 'the shared wall' : `${who}'s dashboard`}` },
      { kind: 'pause', seconds: 6, note: `${who}: both edges on the ${who === 'shared' ? 'shared wall' : `${who}'s dashboard`}` },
      { kind: 'snap', who: 'alice', note: `alice: ${who === 'shared' ? 'shared wall' : `${who}'s dashboard`}` },
      { kind: 'desktop-snap', who: 'bob', note: `bob: ${who === 'shared' ? 'shared wall' : `${who}'s dashboard`}` },
    ]),
    { kind: 'close-pane', who: 'alice' },
    { kind: 'chat', note: 'carol closes', text: 'Routes and the payments config are fixed. Resolving. Thanks, both.' },
    { kind: 'pause', seconds: 4 },
    { kind: 'resolve' },
    { kind: 'pause', seconds: 6, note: 'the resolve reaches the status line' },
    { kind: 'snap', who: 'alice', note: 'alice after the resolve' },
    { kind: 'exit' },
  ],
};


/** A step with the sentence a viewer reads while it happens, and the screen it happens on. */
const say = (screen: Screen, narration: string, step: StepKind): Step => ({ ...step, screen, narration });
/** The same on the first of several steps. */
const sayFirst = (screen: Screen, narration: string, steps: Step[]): Step[] => steps.map((s, i) => (i === 0 ? { ...s, screen, narration } : s));

const FULL_FINDING = 'Payments timeouts to the card acquirer line up with packet drops on the NAT gateways, and the checkout database pool is full.';
const RUNBOOK = 'demos/live-session/assets/web-edge-runbook.md';

/** A whole incident, from the page to the resolve, across every console tab on both edges, with four people on
 * screen: alice (Claude Code in a terminal), bob (the Claude desktop app), carol (the commander, web war room) and
 * dave (a viewer in a second browser). Beacon is on. Every step that matters carries a narration for the films. */
const FULL_DEMO: Story = {
  scenario: 'cascade-demo',
  cast: ['alice'],
  rows: 48,
  dave: true,
  film: 'full-demo',
  materialize: materializeCascade,
  steps: [
    say('carol', 'The incident opens: checkout and the catalog return errors in every region. Beacon, the AI investigator, starts reading the room.', { kind: 'beacon' }),
    { kind: 'desktop-prepare', who: 'bob' },
    say('carol', 'Carol, the incident commander, sets the severity to SEV1 in the war room.', { kind: 'severity', severity: 'sev1', note: 'carol sets the incident to SEV1' }),
    say('carol', 'She pages Alice and Bob by name in the room chat, and tells them where to start.', {
      kind: 'chat',
      note: 'carol pages both',
      text: 'Paging @alice and @bob: checkout and the catalog are returning 5xx in every edge region. Alice, the network path, from your terminal. Bob, the payments and checkout logs, from Claude desktop. Join from /landfall.',
    }),
    say('dave', 'Dave opens the same war room in his own browser. He is not paged; he watches the incident from the start.', { kind: 'pause', seconds: 4, note: 'dave watches in his own browser' }),

    // alice joins through the picker.
    say('alice', 'Alice types /landfall in Claude Code, in her terminal. She is already signed in, so it opens the incident picker.', { kind: 'type', who: 'alice', text: '/landfall' }),
    { kind: 'expect', who: 'alice', regex: /Checkout and catalog/i, label: "alice's picker lists the cascade incident", after: 'none', timeoutMs: 20_000 },
    say('alice', 'She presses Enter on the incident to join it. There is no link to paste.', { kind: 'press', who: 'alice', key: 'Enter', note: 'alice presses Enter: join', anchor: 'join:alice' }),
    { kind: 'expect', who: 'alice', regex: /landfall: [^\n]*Checkout and catalog/, label: "alice's status line shows the room", after: 'join:alice', timeoutMs: 60_000, snap: true },
    { kind: 'expect', who: 'alice', regex: /Shared context added/, label: "alice's toast: the room's shared context was added to her conversation", after: 'join:alice', timeoutMs: 30_000, snap: true },
    say('alice', "Her console lands on Home: who is here and how the incident stands. The room's shared context now sits in her agent's conversation.", { kind: 'pause', seconds: 6, note: 'alice reads Home' }),

    // bob joins in the Claude desktop app.
    say('bob', 'Bob opens a new session in the Claude desktop app. The same Landfall console runs in its Code tab.', { kind: 'desktop-session', who: 'bob', note: 'bob opens a new Claude desktop session' }),
    { kind: 'desktop-slash', who: 'bob', command: '/landfall', note: 'bob runs /landfall', anchor: 'slash:bob' },
    { kind: 'desktop-click', who: 'bob', text: 'Inc', exact: true, note: 'bob opens the Incidents tab' },
    { kind: 'desktop-expect', who: 'bob', pane: true, text: '{displayId}', label: "bob's picker lists the cascade incident", after: 'slash:bob', timeoutMs: 45_000 },
    { kind: 'desktop-snap', who: 'bob', note: 'bob: the picker' },
    say('bob', 'Bob picks the incident from the list and joins it with one click.', { kind: 'desktop-pick', who: 'bob', note: 'bob joins from the incident card', anchor: 'join:bob' }),
    { kind: 'desktop-expect', who: 'bob', text: 'Shared context added', label: "bob's toast: the room's shared context was added to his conversation", after: 'join:bob', timeoutMs: 30_000, background: true },
    { kind: 'desktop-presence', who: 'bob' },
    { kind: 'settle-expects' },

    // Beacon on both bands, then its own widget on both walls.
    say('carol', "Beacon narrates each step of its investigation. The step line shows in both responders' bands as it happens.", {
      kind: 'expect',
      who: 'alice',
      regex: /Beacon step \d+/,
      label: "Beacon's step line in alice's band",
      after: { timeline: ['agent.step'], pick: 'latest-before-seen', baseline: 'start' },
      timeoutMs: 180_000,
      background: true,
      snap: true,
      changed: true,
    }),
    { kind: 'desktop-expect', who: 'bob', text: 'Beacon step', label: "Beacon's step line in bob's band", after: 'join:bob', timeoutMs: 180_000, background: true },
    { kind: 'settle-expects' },
    say('carol', "Beacon also builds widgets of its own on the shared wall. Both consoles open the wall and show Beacon's newest widget.", { kind: 'beacon-widget', tag: 'beacon-1', timeoutMs: 150_000 }),
    ...openWalls('shared', 'shared', 'the shared wall'),
    { kind: 'expect', who: 'alice', widget: 'beacon-1', label: "Beacon's newest widget in alice's terminal wall", timeoutMs: 60_000, snap: true, background: true, note: 'wall opened after the widget', scope: 'shared' },
    { kind: 'desktop-expect', who: 'bob', widget: 'beacon-1', text: '', label: "Beacon's newest widget in bob's desktop wall", timeoutMs: 60_000, background: true, note: 'wall opened after the widget', scope: 'shared' },
    { kind: 'settle-expects' },

    // carol's widgets on the shared wall, from the war room.
    say('carol', 'Carol adds a chart of NAT bytes out by zone to the shared wall from the war room. Both consoles show it within a second.', { kind: 'widget-add', tag: 'main-chart', by: 'carol', where: 'main', build: 'nat-bytes', widgetType: 'chart', title: WIDGET_TITLES.natBytes }),
    ...bothSee('main-chart', WIDGET_TITLES.natBytes, true, { scope: 'shared' }),
    { kind: 'settle-expects' },
    say('carol', 'Then she adds the topology of the egress path. Both consoles draw that too.', { kind: 'widget-add', tag: 'main-graph', by: 'carol', where: 'main', build: 'topology', widgetType: 'graph', title: WIDGET_TITLES.topology }),
    ...bothSee('main-graph', WIDGET_TITLES.topology, true, { scope: 'shared' }),
    { kind: 'settle-expects' },

    // The two agents add widgets to their own investigations, at the same time.
    { kind: 'close-pane', who: 'alice' },
    say('alice', 'Alice asks her agent for the NAT packet drops. It reads the room signals and shares the result as a chart on her own investigation.', { kind: 'type', who: 'alice', text: ALICE_DROPS_PROMPT }),
    { kind: 'desktop-click', who: 'bob', text: 'Type / for commands', note: 'bob clicks the composer', optional: true },
    say('bob', 'At the same moment Bob asks his desktop agent for the checkout error logs, to share as a widget on his investigation.', { kind: 'desktop-type', who: 'bob', text: BOB_LOG_PROMPT, note: 'bob asks the desktop agent for the checkout log widget' }),
    { kind: 'wait', who: 'alice' },
    { kind: 'widget-await', tag: 'alice-drops', by: 'alice', widgetType: 'chart', title: WIDGET_TITLES.aliceDrops, timeoutMs: 180_000 },
    ...sayFirst('alice', "Both consoles open Alice's dashboard and find the chart her agent built.", openAndSee('mine', 'alice', "alice's dashboard", 'alice-drops', WIDGET_TITLES.aliceDrops)),
    { kind: 'widget-await', tag: 'bob-log', by: 'bob', widgetType: 'logView', title: WIDGET_TITLES.bobLog, timeoutMs: 300_000, desktop: true, nudge: { afterMs: 45_000, text: 'Yes, share it now. That was my request.' } },
    ...sayFirst('bob', "Both consoles open Bob's dashboard and find the log view his agent built.", openAndSee('bob', 'mine', "bob's dashboard", 'bob-log', WIDGET_TITLES.bobLog, { desktop: true })),

    // carol pins alice's chart.
    ...sayFirst('carol', 'Both consoles go back to the shared wall.', openWalls('shared', 'shared', 'the shared wall')),
    say('carol', "Carol pins Alice's chart to the shared wall from the war room, so the whole room sees it there.", { kind: 'widget-pin', tag: 'pin-alice', of: 'alice-drops', note: "carol pins alice's chart from the war room" }),
    ...bothSee('pin-alice', WIDGET_TITLES.aliceDrops, true, { scope: 'shared' }),
    { kind: 'settle-expects' },

    // A finding and the vote.
    { kind: 'close-pane', who: 'alice' },
    say('bob', "Bob's finding is staged: payments timeouts line up with packet drops on the NAT gateways. A staged finding needs another person's vote before it counts as established.", { kind: 'stage-claim', who: 'bob', statement: FULL_FINDING, claimClass: 'observation', anchor: 'claim:bob' }),
    { kind: 'page-click', who: 'carol', text: 'Context', note: 'carol opens the Context tab' },
    { kind: 'page-click', who: 'dave', text: 'Context', note: 'dave opens the Context tab' },
    { kind: 'type', who: 'alice', text: '/landfall vote' },
    { kind: 'expect', who: 'alice', text: FULL_FINDING.slice(0, 34), label: "bob's finding in alice's Vote tab", after: 'claim:bob', timeoutMs: 30_000, snap: true },
    { kind: 'pause', seconds: 3, note: 'alice reads the finding' },
    say('alice', "Alice reads Bob's finding in her Vote tab and presses c to corroborate it.", { kind: 'press', who: 'alice', key: 'c', note: 'alice presses c: corroborate', anchor: 'vote:alice', tabFirst: true, untilVoted: true }),
    { kind: 'expect-web', label: "alice's vote", after: 'vote:alice', timeoutMs: 30_000 },
    { kind: 'expect-web', who: 'dave', label: "alice's vote in dave's browser", after: 'vote:alice', timeoutMs: 30_000 },
    { kind: 'close-pane', who: 'alice' },
    say('bob', "The finding is admitted. Bob's Vote tab has nothing waiting because he wrote it, and his Context tab lists the finding as established. Dave's Context tab shows it accepted.", { kind: 'desktop-click', who: 'bob', text: 'Vote', exact: true, note: 'bob opens the Vote tab' }),
    { kind: 'pause', seconds: 3, note: 'bob reads the Vote tab' },
    { kind: 'desktop-snap', who: 'bob', note: 'bob: the Vote tab after the vote' },
    { kind: 'desktop-click', who: 'bob', text: 'Ctx', exact: true, note: 'bob opens the Context tab' },
    { kind: 'desktop-expect', who: 'bob', text: 'Established 1', pane: true, label: "bob's Context tab lists the admitted finding as established", after: 'vote:alice', timeoutMs: 20_000, background: true },
    { kind: 'pause', seconds: 4, note: 'bob reads the Context tab' },
    { kind: 'desktop-snap', who: 'bob', note: 'bob: the Context tab after the vote' },
    { kind: 'settle-expects' },

    // Context.
    say('carol', 'Carol uploads the web-edge runbook to the room as an artifact.', { kind: 'artifact', file: RUNBOOK, contentType: 'text/markdown', note: 'carol shares the runbook' }),
    say('alice', "Alice opens the Context tab. It lists the room's shared context and the new runbook.", { kind: 'type', who: 'alice', text: '/landfall context' }),
    { kind: 'pause', seconds: 5, note: 'alice reads Context' },
    say('alice', 'She moves to the runbook and presses Enter, which adds it to her conversation.', { kind: 'focus', who: 'alice', text: 'web-edge-runbook', key: 'Enter', note: 'alice adds the runbook', anchor: 'art:alice' }),
    { kind: 'expect', who: 'alice', regex: /Added [^\n]*web-edge-runbook/, label: "alice's toast: the runbook was added to her context", after: 'art:alice', timeoutMs: 20_000, snap: true },
    { kind: 'pause', seconds: 2, note: 'alice sees the toast' },
    { kind: 'close-pane', who: 'alice' },
    say('bob', 'Bob opens his Context tab and presses the button that adds the shared context to his conversation.', { kind: 'desktop-click', who: 'bob', text: 'Ctx', exact: true, note: 'bob opens the Context tab' }),
    { kind: 'desktop-click', who: 'bob', text: 'Add the shared context', note: 'bob adds the shared context to his conversation' },
    { kind: 'pause', seconds: 3, note: 'bob sees the context added' },
    { kind: 'desktop-snap', who: 'bob', note: 'bob: Context after adding' },

    // People.
    say('alice', "In the People tab Alice sees who is in the room and what each person last shared. She opens Bob's investigation.", { kind: 'type', who: 'alice', text: '/landfall people' }),
    { kind: 'pause', seconds: 5, note: 'alice reads People' },
    { kind: 'focus', who: 'alice', text: '@@bob@@', key: 'Enter', note: "alice opens bob's investigation" },
    { kind: 'pause', seconds: 7, note: "alice reads bob's investigation" },
    { kind: 'snap', who: 'alice', note: "alice: bob's investigation" },
    { kind: 'close-pane', who: 'alice' },
    say('bob', "Bob does the same from the desktop: the People tab, then Alice's investigation.", { kind: 'desktop-click', who: 'bob', text: 'Ppl', exact: true, note: 'bob opens the People tab' }),
    { kind: 'desktop-click', who: 'bob', text: '@@alice@@', note: "bob opens alice's investigation" },
    { kind: 'pause', seconds: 7, note: "bob reads alice's investigation" },
    { kind: 'desktop-snap', who: 'bob', note: "bob: alice's investigation" },

    // Timeline, Load balancers, Incidents.
    say('alice', 'Both responders read the Timeline tab: every event in the room, oldest first.', { kind: 'type', who: 'alice', text: '/landfall timeline' }),
    { kind: 'desktop-click', who: 'bob', text: 'Time', exact: true, note: 'bob opens the Timeline tab' },
    { kind: 'pause', seconds: 8, note: 'both read the timeline' },
    { kind: 'snap', who: 'alice', note: 'alice: Timeline' },
    { kind: 'desktop-snap', who: 'bob', note: 'bob: Timeline' },
    { kind: 'close-pane', who: 'alice' },
    say('alice', 'The Load balancers tab tries to read the AWS account. This test AWS has no load balancer service, so it says it could not read them. That is a limit of the test setup, shown as it is.', { kind: 'type', who: 'alice', text: '/landfall lb' }),
    { kind: 'desktop-click', who: 'bob', text: 'LB', exact: true, note: 'bob opens the Load balancers tab' },
    { kind: 'pause', seconds: 9, note: 'both read the load balancers tab' },
    { kind: 'snap', who: 'alice', note: 'alice: Load balancers' },
    { kind: 'desktop-snap', who: 'bob', note: 'bob: Load balancers' },
    { kind: 'close-pane', who: 'alice' },
    say('alice', 'The Incidents tab lists every open incident in the organization, with the ones they are in first.', { kind: 'type', who: 'alice', text: '/landfall incidents' }),
    { kind: 'desktop-click', who: 'bob', text: 'Inc', exact: true, note: 'bob opens the Incidents tab' },
    { kind: 'pause', seconds: 7, note: 'both read the incidents tab' },
    { kind: 'snap', who: 'alice', note: 'alice: Incidents' },
    { kind: 'desktop-snap', who: 'bob', note: 'bob: Incidents' },
    { kind: 'close-pane', who: 'alice' },

    { kind: 'page-click', who: 'carol', text: 'Canvas', note: 'carol goes back to the Canvas tab' },
    { kind: 'page-click', who: 'dave', text: 'Canvas', note: 'dave goes back to the Canvas tab' },
    say('dave', 'Dave, who has watched all along, posts one line in the chat to say he saw the finding admitted.', { kind: 'chat', as: 'dave', note: 'dave posts', text: 'Dave here: I watched the finding get corroborated and admitted. Payments timeouts and the NAT drops line up on my side too.' }),
    { kind: 'pause', seconds: 3, note: 'the chat line reaches the room' },

    // Mitigated, closing line, resolve.
    say('carol', "Carol sets the incident to mitigated. Both consoles and Dave's browser update at once.", { kind: 'status', status: 'mitigated', note: 'carol sets the room to mitigated', anchor: 'status:mitigated' }),
    { kind: 'expect', who: 'alice', regex: /is now mitigated|mitigated/i, label: "the status change reaches alice's terminal", after: 'status:mitigated', timeoutMs: 30_000, snap: true, background: true },
    { kind: 'desktop-expect', who: 'bob', text: 'mitigated', label: "the status change reaches bob's desktop", after: 'status:mitigated', timeoutMs: 30_000, background: true },
    { kind: 'expect-page', who: 'dave', regex: /mitigated/i, label: "the status change reaches dave's browser", after: 'status:mitigated', timeoutMs: 30_000, background: true },
    { kind: 'settle-expects' },
    { kind: 'pause', seconds: 3 },
    say('carol', 'Carol posts a closing line in the chat and resolves the incident.', { kind: 'chat', note: 'carol closes', text: 'The NAT path and the payments config are fixed, and checkout is healthy again. Resolving. Thanks, all.' }),
    { kind: 'pause', seconds: 3 },
    { kind: 'resolve' },
    { kind: 'expect', who: 'alice', regex: /resolved/i, label: "the resolve reaches alice's terminal", after: 'status:resolved', timeoutMs: 30_000, background: true },
    { kind: 'desktop-expect', who: 'bob', text: 'resolved', label: "the resolve reaches bob's desktop", after: 'status:resolved', timeoutMs: 30_000, background: true },
    { kind: 'expect-page', who: 'dave', regex: /resolved/i, label: "the resolve reaches dave's browser", after: 'status:resolved', timeoutMs: 30_000, background: true },
    { kind: 'settle-expects' },
    say('alice', 'The incident is resolved. Both edges and both war room views show it.', { kind: 'pause', seconds: 6, note: 'the resolve reaches every screen' }),
    { kind: 'snap', who: 'alice', note: 'alice after the resolve' },
    { kind: 'desktop-snap', who: 'bob', note: 'bob after the resolve' },
    { kind: 'exit' },
  ],
};

async function buildWidgetSpec(step: Extract<Step, { kind: 'widget-add' }>, sim: CascadeSim): Promise<WidgetSpec> {
  return { widgetType: step.widgetType, title: step.title, data: await buildCarolWidget(step.build, sim) };
}

/** The cascade-demo simulation as the room's world: seed it into the local
 * LocalStack, start the live ticker and the network event, wire the org's AWS
 * connection to the same LocalStack, and declare the incident the way the host
 * does in demos/live-session (the simulation fires no trigger of its own). */
async function materializeCascade(ctx: MaterializeContext): Promise<MaterializedRoom> {
  const cascade = await startCascade({
    runDir: ctx.runDir,
    ...(flag(ctx.args, '--cascade-base') ? { base: flag(ctx.args, '--cascade-base')!, reuseSeed: true } : {}),
    log: ctx.log,
  });
  await configureAwsConnection(ctx.owner.accessToken, ctx.orgSlug);
  const declared = await declareIncident(
    ctx.carol,
    ctx.orgSlug,
    CASCADE_INCIDENT_TITLE,
    CASCADE_INCIDENT_SEVERITY,
    'Global 5xxErrorRate above 5% for 2 minutes on CloudFront E123ABC, every edge region. Runbook: web-edge 5xx at the CDN.',
  );
  ctx.log(`cascade: carol declared incident ${declared.incidentId}: ${declared.title}`);
  return { ...declared, cascade };
}

/** Not a measurement: opens the cascade room, starts bob's Claude desktop session and `/landfall`, and holds
 * (15 minutes) so the console can be explored by hand with the frontmost-checked helpers. */
const DESKTOP_PROBE: Story = {
  scenario: 'cascade-demo',
  cast: [],
  materialize: materializeCascade,
  steps: [
    { kind: 'desktop-prepare', who: 'bob' },
    { kind: 'desktop-session', who: 'bob', note: 'bob opens a new Claude session' },
    { kind: 'desktop-slash', who: 'bob', command: '/landfall', note: 'bob opens /landfall' },
    { kind: 'pause', seconds: 900, note: 'probe: hold for manual driving' },
  ],
};

/** Not a measurement: alice joins the cascade room through the picker with a runbook artifact shared, and the run
 * holds (20 minutes) so the terminal console can be explored by hand over tmux. */
const TERMINAL_PROBE: Story = {
  scenario: 'cascade-demo',
  cast: ['alice'],
  rows: 48,
  materialize: materializeCascade,
  steps: [
    { kind: 'severity', severity: 'sev1', note: 'carol sets the incident to SEV1' },
    { kind: 'artifact', file: 'demos/live-session/assets/web-edge-runbook.md', contentType: 'text/markdown', note: 'carol shares the runbook' },
    { kind: 'type', who: 'alice', text: '/landfall' },
    { kind: 'pause', seconds: 5 },
    { kind: 'press', who: 'alice', key: 'Enter', note: 'alice presses Enter: join' },
    { kind: 'pause', seconds: 1200, note: 'probe: hold for manual driving' },
  ],
};

const STORIES: Record<string, Story> = { 'full-demo': FULL_DEMO, 'terminal-probe': TERMINAL_PROBE, 'aws-trio': AWS_TRIO, 'cache-pair': CACHE_PAIR, 'edge-live': EDGE_LIVE, 'edge-console': EDGE_CONSOLE, 'edge-widgets': EDGE_WIDGETS, 'desktop-probe': DESKTOP_PROBE };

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
    const full = existsSync(join(dir, 'events.json')) ? (JSON.parse(readFileSync(join(dir, 'events.json'), 'utf8')) as { story?: string; narrations?: Narration[]; aliceStartedAt?: number; browserStartedAt?: number; daveStartedAt?: number }) : {};
    if (full.story === 'full-demo' && full.narrations?.length) {
      const films = composeFullDemo({
        runDir: dir,
        terminalMp4: join(dir, 'alice.mp4'),
        terminalStartedAt: full.aliceStartedAt ?? castStartedAt(join(dir, 'alice', 'terminal.cast')),
        carolVideo: join(dir, 'warroom.webm'),
        carolStartedAt: full.browserStartedAt ?? 0,
        daveVideo: join(dir, 'warroom-dave.webm'),
        daveStartedAt: full.daveStartedAt ?? 0,
        desktopFramesDir: join(dir, 'bob', 'frames'),
        narrations: full.narrations,
        log: (l) => process.stdout.write(`${l}\n`),
        speed: Number(flag(args, '--speed') ?? 2),
      });
      process.stdout.write(`${JSON.stringify(films, null, 2)}\n`);
      return;
    }
    const meta = existsSync(join(dir, 'events.json'))
      ? (JSON.parse(readFileSync(join(dir, 'events.json'), 'utf8')) as { browserStartedAt?: number; cast?: Who[]; events?: RunEvent[] })
      : {};
    const opened = /^(\S+) browser: war room open/m.exec(readFileSync(join(dir, 'run.log'), 'utf8'));
    const browserAt = meta.browserStartedAt ?? (opened ? Date.parse(opened[1]) : 0);
    const cast = meta.cast ?? (['alice', 'bob', 'dave'] as Who[]).filter((w) => existsSync(join(dir, w, 'terminal.cast')));
    const made = composeFilm(dir, cast, browserAt, Number(flag(args, '--speed') ?? 3), (l) => process.stdout.write(`${l}\n`), meta.events ?? []);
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
  const orgSlug = flag(args, '--org') ?? 'collab-harness';
  const usersFile = flag(args, '--users-file');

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
  const narrations: Narration[] = [];
  let lastNarration: Narration | null = null;
  const measures: Measure[] = [];
  const pending: Array<Promise<void>> = [];
  const desktops: DesktopSeat[] = [];
  let lastClaim: { seq: number; statement: string } | null = null;
  // Widget stories: every widget the story added or waited for, keyed by tag.
  const widgetRecords = new Map<string, WidgetRecord>();
  const noDesktop = args.includes('--no-desktop');
  let desktopTools: DesktopTools | null = null;
  let recorder: DesktopRecorder | null = null;
  let desktopAborted: string | null = null;
  let desktopSnaps = 0;
  let carolSeat: string | null = null;
  let cascade: CascadeSim | undefined;
  let displayIdOfRoom: string | null = null;
  let roomTitle = '';
  // When each terminal was last sent a slash command, so a close-pane that follows it
  // waits for the pane to draw instead of finding an empty screen and skipping.
  const lastSlashAt = new Map<Who, number>();

  // A Ctrl-C or kill runs the exit handlers (lock, cascade ticker, tmux sessions) instead of leaving them behind.
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => process.exit(130));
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
  const fleet = await ensureInvestigators({ count: usersFile ? undefined : 4, orgSlug, orgName: 'Collab Harness', usersFile, log });
  const byName = new Map(fleet.map((i) => [i.name, i]));
  // The stories name people (alice, bob, carol, dave); a users file that lacks one fails here, not mid-run.
  const named = story.steps.flatMap((st) => ('who' in st && st.who !== 'all' ? [String(st.who)] : []));
  const absent = [...new Set<string>(['carol', ...story.cast, ...named, ...(story.dave ? ['dave'] : [])])].filter((who) => !byName.has(who));
  if (absent.length) throw new Error(`${usersFile ?? 'the fleet'} has no investigator named ${absent.join(', ')}: the ${storyName} story needs them by name`);
  const carol = byName.get('carol')!;
  const displayName = (who: string): string => byName.get(who)?.email.split('@')[0] ?? who;
  const withNames = (text: string): string => text.replace(/@@(\w+)@@/g, (_, who: string) => displayName(who));
  await freshenSessions(fleet, orgSlug, log);
  await ensureAdmissionGate(fleet[0], orgSlug, log);

  // The org's owner (the first in the fleet) wires the scenario's AWS
  // connection; only an owner may configure an integration.
  const owner = fleet[0];
  let incidentId: string;
  if (story.materialize) {
    const room = await story.materialize({ owner, carol, orgSlug, runDir, args, log });
    incidentId = room.incidentId;
    cascade = room.cascade;
    roomTitle = room.title;
    displayIdOfRoom = await readDisplayId(carol, orgSlug, incidentId).catch(() => null);
    mark('room', `${room.title ? `"${room.title}" ` : ''}opened as incident ${incidentId}`);
  } else {
    const { materializeScenario } = await import('../collab/scenario');
    const before = await knownIncidentIds(owner, orgSlug);
    incidentId = (await materializeScenario(owner, orgSlug, story.scenario, log)).incidentId;
    if (before.has(incidentId)) {
      await resolveIncident(owner, orgSlug, incidentId, log);
      incidentId = (await materializeScenario(owner, orgSlug, story.scenario, log)).incidentId;
    }
    mark('room', `the alert opened incident ${incidentId}`);
  }

  const webBase = (process.env.WEB_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  const people = {} as Record<Who, Person>;
  process.on('exit', () => {
    for (const p of Object.values(people)) {
      try {
        p.term.stop();
      } catch {
        /* already gone */
      }
    }
  });
  let camera: BrowserRecorder | null = null;
  let daveCamera: BrowserRecorder | null = null;
  let daveStartedAt = startedAt;
  let browserStartedAt = startedAt;
  const dave = byName.get('dave')!;

  try {
    camera = await startBrowserRecording({ webBase, orgSlug, incidentId, accessToken: carol.accessToken, outDir: runDir, log });
    browserStartedAt = camera?.startedAt ?? startedAt;
    if (story.dave) {
      // Dave's own browser, signed in as him: the same war room, the viewer's side of it.
      daveCamera = await startBrowserRecording({ webBase, orgSlug, incidentId, accessToken: dave.accessToken, outDir: runDir, log, name: 'warroom-dave', who: 'dave' });
      daveStartedAt = daveCamera?.startedAt ?? startedAt;
    }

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
      const term = new Terminal({ session: `lfp-${who}-${startedAt.toString(36)}`, cwd: workspace, argv, castPath, runDir: home, log, cols: COLS, rows: story.rows ?? ROWS, snapMs: 1000, approveDelayMs: 2500 });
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
      let text = step.text;
      let after: ExpectAnchor = step.after ?? lastAnchor ?? 'none';
      if (step.widget) {
        const rec = widgetRecords.get(step.widget);
        if (!rec) {
          measures.push({ ...measure(step.label, step.who, `widget:${step.widget}`, null, null, step.timeoutMs, 'the widget was never added'), widget: step.widget, edge: 'terminal' as const });
          return;
        }
        if (!text && !step.regex) text = rec.title;
        if (!step.after) after = `widget:${step.widget}`;
      }
      // A timeline anchor is read after the fact; its baseline is now.
      let baseline = -1;
      if (typeof after === 'object' && (after.baseline ?? 'now') === 'now') baseline = headSeqOf(await readRows(carol.accessToken, orgSlug, incidentId));
      let matches = matcher(text, step.regex);
      // A widget's title counts only on the console's side of the screen: the band's toast
      // ("New on the wall: <title>") is on the other side and is not the wall showing it.
      if (step.widget && !step.regex) {
        const onScreen = matches;
        matches = (screen) => onScreen(consoleSide(screen));
        // The shared wall's selected chip is "▸ Shared wall"; the same title on someone's own dashboard does not count.
        if (step.scope === 'shared') matches = ((inner) => (screen: string) => /▸ Shared wall/.test(consoleSide(screen)) && inner(screen))(matches);
      }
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
      const base = measure(step.label, step.who, anchorName, appendedAt, seenAt, step.timeoutMs, step.note ?? detail);
      const m: Measure = step.widget ? { ...base, widget: step.widget, edge: 'terminal' } : base;
      measures.push(m);
      mark(step.who, seenAt === null ? `did not see "${step.label}" within ${Math.round(step.timeoutMs / 1000)} s` : `sees "${step.label}"${m.latencyMs !== null ? ` (${m.latencyMs} ms after ${anchorName})` : ''}`);
    };

    /** The bob seat: the recorder's frames of the Claude window (captured with `screencapture -l` only,
     * 2 to 4 a second), each read with Vision, until the text shows. The clock stops at the frame's
     * capture time. */
    const runDesktopExpect = async (step: Extract<Step, { kind: 'desktop-expect' }>): Promise<void> => {
      let text = step.text.replace('{displayId}', displayIdOfRoom ?? roomTitle.slice(0, 28));
      let after = step.after ?? lastAnchor ?? 'none';
      if (step.widget) {
        const rec = widgetRecords.get(step.widget);
        if (!rec) {
          measures.push({ ...measure(step.label, step.who, `widget:${step.widget}`, null, null, step.timeoutMs, 'the widget was never added'), widget: step.widget, edge: 'desktop' as const });
          return;
        }
        if (!text) text = rec.title;
        if (!step.after) after = `widget:${step.widget}`;
      }
      const a = after === 'none' ? undefined : anchors.get(after);
      const anchorName = after === 'none' ? 'none' : a ? `${after}${a.seq !== undefined ? ` #${a.seq}` : ''}` : `${after} (never recorded)`;
      let seenAt: number | null = null;
      let lastLines: string[] = [];
      const stepStartedAt = Date.now();
      if (recorder && desktopAborted === null) {
        // Only frames captured after the anchor (or the step's start) count: an earlier frame is the previous screen.
        const wanted = text;
        const test = step.scope === 'shared' ? (lines: string[]) => ocrMatches(lines, wanted) && showsSharedWall(lines) : (lines: string[]) => ocrMatches(lines, wanted);
        const found = await recorder.waitUntil(test, step.timeoutMs, { sinceAt: Math.max(a?.at ?? 0, stepStartedAt - 1500), stopWhen: () => desktopAborted !== null, pane: step.pane ?? !!step.widget });
        seenAt = found.at;
        lastLines = found.lines;
      }
      const detail = step.note ?? (seenAt === null ? `last read: ${lastLines.slice(0, 6).join(' / ').slice(0, 120)}` : undefined);
      const base = measure(step.label, step.who, anchorName, a?.at ?? null, seenAt, step.timeoutMs, detail);
      const m: Measure = step.widget ? { ...base, widget: step.widget, edge: 'desktop' } : base;
      measures.push(m);
      mark(step.who, seenAt === null ? `did not see "${step.label}" within ${Math.round(step.timeoutMs / 1000)} s${desktopAborted ? ` (${desktopAborted})` : ''}` : `sees "${step.label}" on the desktop${m.latencyMs !== null ? ` (${m.latencyMs} ms after ${anchorName})` : ''}`);
    };

    /** Runs a desktop action; the first DesktopAbort stops every later desktop step, a DesktopMiss
     * (the text to click is not on screen) fails just that step. */
    const desktopAction = async (what: string, fn: () => void | Promise<void>): Promise<boolean> => {
      if (desktopAborted !== null) {
        log(`desktop: skipped "${what}" (${desktopAborted})`);
        return false;
      }
      try {
        await fn();
        return true;
      } catch (err) {
        if (err instanceof DesktopAbort) {
          desktopAborted = err.message;
          log(`desktop: aborted at "${what}": ${err.message}`);
        } else if (err instanceof DesktopMiss) {
          mark('desktop', `step failed, "${what}": ${err.message}`);
        } else throw err;
        return false;
      }
    };
    const desktopFile = (who: string, name: string): string => {
      const file = join(runDir, who, 'desktop', `${String(++desktopSnaps).padStart(3, '0')}-${name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}.png`);
      mkdirSync(dirname(file), { recursive: true });
      return file;
    };

    const runExpectWeb = async (step: Extract<Step, { kind: 'expect-web' }>): Promise<void> => {
      const viewer = step.who ?? 'carol';
      const cam = viewer === 'dave' ? daveCamera : camera;
      const a = anchors.get(step.after);
      const appendedAt = a?.at ?? null;
      if (!lastClaim) {
        measures.push(measure(step.label, viewer, step.after, appendedAt, null, step.timeoutMs, 'no claim was staged'));
        return;
      }
      const claim = lastClaim;
      const prefix = claim.statement.slice(0, 34);
      const deadline = Date.now() + step.timeoutMs;
      let corroboratedAt: number | null = null;
      let admittedAt: number | null = null;
      let pageAt: number | null = null;
      let corroboratedSeq: number | undefined;
      const wantApi = viewer === 'carol';
      while (Date.now() < deadline && ((wantApi && (corroboratedAt === null || admittedAt === null)) || (cam && pageAt === null))) {
        if (wantApi && (corroboratedAt === null || admittedAt === null)) {
          const rows = await readRows(carol.accessToken, orgSlug, incidentId).catch(() => []);
          const about = (type: string) => rows.find((e) => e.type === type && Number(e.payload?.['claimSeq']) === claim.seq);
          const c = about('claim.corroborated');
          if (c && corroboratedAt === null) {
            corroboratedAt = Date.now();
            corroboratedSeq = c.seq;
          }
          if (about('claim.admitted') && admittedAt === null) admittedAt = Date.now();
        }
        if (cam && pageAt === null) {
          // A heuristic: the finding's text, with a corroborated or admitted
          // mark near it, in the war room's visible text.
          const text = (await cam.bodyText()).replace(/\s+/g, ' ');
          const at = text.indexOf(prefix);
          if (at >= 0 && /admitted|corroborat|accepted/i.test(text.slice(Math.max(0, at - 400), at + 600))) pageAt = Date.now();
        }
        await sleep(300);
      }
      if (wantApi) {
        measures.push(measure(`${step.label}: corroboration on the timeline (API read as carol)`, 'carol', step.after, appendedAt, corroboratedAt, step.timeoutMs, corroboratedSeq !== undefined ? `claim ${claim.seq}, event ${corroboratedSeq}` : `claim ${claim.seq}`));
        measures.push(measure(`${step.label}: claim admitted (API read as carol)`, 'carol', step.after, appendedAt, admittedAt, step.timeoutMs, `claim ${claim.seq}`));
      }
      if (cam) measures.push(measure(`${step.label}: shown in ${viewer}'s war room (page text heuristic)`, viewer, step.after, appendedAt, pageAt, step.timeoutMs, `claim ${claim.seq}`));
      mark(`${viewer} (war room)`, `${step.label}:${wantApi ? ` corroborated ${corroboratedAt !== null ? 'yes' : 'no'}, admitted ${admittedAt !== null ? 'yes' : 'no'},` : ''}${cam ? ` on the page ${pageAt !== null ? 'yes' : 'no'}` : ''}`);
    };

    for (const step of story.steps) {
      if (noDesktop && (step.kind.startsWith('desktop-') || (step as { desktop?: boolean }).desktop === true)) {
        log(`--no-desktop: skipped ${step.kind}${'tag' in step ? ` ${step.tag}` : ''}`);
        continue;
      }
      if (step.narration && step.screen) {
        // A film reads each sentence: the one before gets time to be read (about 65 ms a character) before the next begins.
        if (story.film && lastNarration) {
          const hold = Math.min(15_000, Math.max(5_000, 3_000 + 65 * lastNarration.text.length));
          const wait = lastNarration.t + hold - Date.now();
          if (wait > 0) await sleep(wait);
        }
        narrations.push({ t: Date.now(), screen: step.screen, text: step.narration });
        lastNarration = narrations[narrations.length - 1];
        log(`narration [${step.screen}]: ${step.narration}`);
      }
      switch (step.kind) {
        case 'beacon':
          if (args.includes('--no-beacon')) {
            mark('Beacon', 'is not started (--no-beacon)');
            break;
          }
          if (await startBeacon(owner, orgSlug, incidentId, log)) mark('Beacon', 'starts investigating the room');
          break;
        case 'chat': {
          const speaker = step.as === 'dave' ? dave : carol;
          await injectChat(speaker, orgSlug, incidentId, step.note, step.text);
          mark(step.as === 'dave' ? 'dave (war room)' : 'carol (war room)', step.text);
          break;
        }
        case 'join':
          await people[step.who].term.typeLikeAPerson(people[step.who].shareUrl);
          setAnchor(`join:${step.who}`, Date.now());
          mark(step.who, 'pastes their share link');
          break;
        case 'type': {
          const typed = withNames(step.text);
          await people[step.who].term.typeLikeAPerson(typed);
          if (typed.startsWith('/')) lastSlashAt.set(step.who, Date.now());
          if (step.anchor) setAnchor(step.anchor, Date.now());
          mark(step.who, `types "${typed.length > 90 ? `${typed.slice(0, 90)}...` : typed}"`);
          break;
        }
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
        case 'desktop-prepare': {
          const inv = byName.get(step.who);
          if (!inv) throw new Error(`no investigator named ${step.who}`);
          const link = await mintShareLink(inv, orgSlug, incidentId);
          const seat = prepareDesktop({ who: step.who, link, landfallBin, coreApiBase: CORE_API_BASE_URL, webBase, accessToken: inv.accessToken, orgSlug });
          desktops.push(seat);
          desktopTools = ensureDesktopTools(join(runDir, 'desktop-tools'), log);
          mark(step.who, `seat reset: ${resetDesktopSeat(seat, landfallBin)}`);
          if (args.includes('--desktop-handshake')) {
            const go = join(runDir, 'desktop-go');
            log(`DESKTOP READY: open a Code session in ${seat.folder}`);
            log(`${step.who}: then touch ${go} (the story waits up to 10 minutes); env ${Object.entries(seat.env).map(([k, v]) => `${k}=${v}`).join(' ')}`);
            const deadline = Date.now() + 600_000;
            while (!existsSync(go) && Date.now() < deadline) await sleep(1000);
            if (!existsSync(go)) {
              desktopAborted = 'desktop-go never appeared within 10 minutes';
              mark(step.who, `the desktop seat never got ready; ${desktopAborted}`);
              break;
            }
            // The wait may have been long: sign everyone in again and rewrite bob's CLI sign-in.
            await freshenSessions(fleet, orgSlug, log);
            mark(step.who, 'the operator handshake is done (desktop-go found, sign-in refreshed)');
          }
          writeCliCredentials(seat.env.XDG_CONFIG_HOME, inv.accessToken, orgSlug, seat.env);
          // Record the Claude window for the whole run: only its window, 2 to 4 frames a second.
          recorder = new DesktopRecorder(desktopTools, join(runDir, step.who, 'frames'));
          recorder.start();
          const first = await recorder.nextFrame(0, 15_000);
          if (!first) {
            desktopAborted = `the recorder got no frame of the Claude window: ${recorder.lastError ?? 'unknown'}`;
            mark(step.who, desktopAborted);
            break;
          }
          mark(step.who, `the desktop seat is ready: recording the Claude window (${first.file})`);
          break;
        }
        case 'desktop-session': {
          await desktopAction(step.note, async () => {
            pressInClaude('Cmd+N');
            await sleep(2000);
            // The folder: the start screen defaults to the last-used "checkout-service", which may be another
            // person's (the screenshot rig's). Bob's is the one under lf-live/bob.
            const seat = desktops.find((d) => d.who === step.who)!;
            const dirPath = join(runDir, step.who, 'desktop');
            mkdirSync(dirPath, { recursive: true });
            // The menu shows the folder's parent ("/Users/x/lf-live/bob"); Vision reads "lf" as "If", so the
            // needle is the word after the last hyphen of the grandparent and the parent: "live bob".
            const [grand, parent] = dirname(seat.folder).split('/').slice(-2);
            const entry = chooseFolder(desktopTools!, dirPath, 'checkout-service', `${grand.split('-').pop()} ${parent}`);
            mark(step.who, `picks the working folder: "${entry.text}" (${seat.folder})`);
            clickText(desktopTools!, join(dirPath, 'composer.png'), 'Describe a task', { times: 1 });
            await sleep(400);
            const sentAt = Date.now();
            typeIntoClaude('Reply with the single word: ready');
            mark(step.who, `${step.note}: Cmd+N, then "Reply with the single word: ready"`);
            // The reply is a line that is just "ready": the typed prompt is a longer line.
            const found = await recorder!.waitUntil((lines) => lines.some((l) => normalizeOcr(l) === 'ready'), 120_000, { sinceAt: sentAt + 500, stopWhen: () => desktopAborted !== null });
            measures.push({ ...measure("bob's new desktop session answers its first prompt", step.who, 'prompt sent', sentAt, found.at, 120_000, 'a new session does not know mod commands until it has started'), edge: 'desktop' as const });
            if (found.at === null) {
              mark(step.who, `the new session never answered (last read: ${found.lines.slice(0, 6).join(' / ').slice(0, 160)})`);
              throw new DesktopMiss('the new desktop session never answered "ready"');
            }
            mark(step.who, `the new session answered after ${Math.round((found.at - sentAt) / 1000)} s`);
            await sleep(1500);
          });
          break;
        }
        case 'desktop-slash':
          await desktopAction(step.note, async () => {
            if (step.anchor) setAnchor(step.anchor, Date.now());
            typeIntoClaude(step.command, false);
            await sleep(1200);
            pressInClaude('Return'); // accepts the completion
            await sleep(700);
            pressInClaude('Return'); // submits it
            mark(step.who, `${step.note}: types ${step.command}, Return accepts the completion, a second Return submits`);
          });
          break;
        case 'desktop-click':
          await desktopAction(step.note, async () => {
            const wanted = withNames(step.text);
            // `confirm` is text the pane shows once the click took (a tab's header): a click that did not
            // (the pane was redrawing, the first click only focused it) is made again, up to three times.
            let box = clickText(desktopTools!, desktopFile(step.who, `click-${wanted}`), wanted, { times: 2, ...(step.optional ? {} : { pane: true }), ...(step.exact ? { exact: true } : {}) });
            let tries = 1;
            if (step.confirm) {
              while (tries < 3 && (await recorder!.waitFor(step.confirm, 3500, { sinceAt: Date.now(), pane: true })).at === null) {
                tries += 1;
                mark(step.who, `"${step.confirm}" is not showing yet: clicks "${step.text}" again (try ${tries})`);
                box = clickText(desktopTools!, desktopFile(step.who, `click-${wanted}`), wanted, { times: 2, ...(step.optional ? {} : { pane: true }), ...(step.exact ? { exact: true } : {}) });
              }
            }
            if (step.anchor) setAnchor(step.anchor, Date.now());
            mark(step.who, `${step.note}: clicks "${box.text}" twice`);
          });
          break;
        case 'desktop-dashboard':
          await desktopAction(step.note, async () => {
            const target: DashboardTarget = step.target === 'shared' ? { kind: 'shared' } : step.target === 'mine' ? { kind: 'mine' } : { kind: 'person', name: step.target };
            const dir = join(runDir, step.who, 'desktop');
            mkdirSync(dir, { recursive: true });
            mark(step.who, `${step.note}: ${openDashboard(desktopTools!, dir, target)}`);
          });
          break;
        case 'desktop-pick':
          await desktopAction(step.note, async () => {
            if (!displayIdOfRoom) displayIdOfRoom = await readDisplayId(carol, orgSlug, incidentId);
            const needles = [...(displayIdOfRoom ? [displayIdOfRoom] : []), roomTitle.slice(0, 28)];
            const box = clickJoinOnCard(desktopTools!, desktopFile(step.who, 'pick-card'), needles);
            if (step.anchor) setAnchor(step.anchor, Date.now());
            mark(step.who, `${step.note}: finds the card for ${needles[0]}, clicks its ${box.text} twice`);
          });
          break;
        case 'desktop-type':
          if (await desktopAction(step.note, () => typeIntoClaude(withNames(step.text)))) {
            if (step.anchor) setAnchor(step.anchor, Date.now());
            const typed = withNames(step.text);
            mark(step.who, `${step.note}: types "${typed.length > 90 ? `${typed.slice(0, 90)}...` : typed}" into the Claude app`);
          }
          break;
        case 'desktop-press':
          if (await desktopAction(step.note, () => pressInClaude(step.key))) {
            if (step.anchor) setAnchor(step.anchor, Date.now());
            mark(step.who, `${step.note} (${step.key} in the Claude app)`);
          }
          break;
        case 'desktop-expect':
          if (step.background) pending.push(runDesktopExpect(step).catch((err: unknown) => log(`desktop-expect "${step.label}" failed: ${String(err)}`)));
          else await runDesktopExpect(step);
          break;
        case 'desktop-snap':
          await desktopAction(step.note, () => {
            const file = desktopFile(step.who, `snap-${step.note}`);
            captureClaude(desktopTools!, file);
            writeFileSync(`${file}.txt`, `${ocrImage(desktopTools!, file).join('\n')}\n`);
            mark(step.who, `desktop snap: ${step.note} (${file})`);
          });
          break;
        case 'desktop-presence': {
          const seat = desktops.find((d) => d.who === step.who);
          const inv = byName.get(step.who);
          if (!seat || !inv) throw new Error(`desktop-presence: ${step.who} has no desktop seat`);
          if (desktopAborted !== null) break;
          const anchor = anchors.get(`join:${step.who}`)?.at ?? Date.now();
          const joinedAt = await waitForDesktopAgent(seat, async () => (await readPresence(carol.accessToken, orgSlug, incidentId)).participants, { humanActorId: inv.userId, timeoutMs: step.timeoutMs ?? 90_000 });
          measures.push(measure(`${step.who}'s desktop agent in the room's presence after Return in the picker`, step.who, `join:${step.who}`, anchor, joinedAt, step.timeoutMs ?? 90_000, seat.agentLabel));
          mark(step.who, joinedAt !== null ? `their desktop agent is in the room (${Math.round((joinedAt - anchor) / 1000)} s after Return)` : 'never showed in the room; the story goes on');
          break;
        }
        case 'widget-add': {
          if (!cascade) throw new Error('widget-add needs the cascade world');
          const spec = await buildWidgetSpec(step, cascade);
          const route = step.where === 'main' ? step.route ?? 'events' : 'dashboard';
          let anchorSeq: number | null;
          let eventType: string;
          if (route === 'events') {
            anchorSeq = await addMainWallWidgetEvents(carol, orgSlug, incidentId, `w-harness-${step.tag}`, spec, log);
            eventType = 'agent.widget.executed';
            if (anchorSeq === null) throw new Error(`could not put "${spec.title}" on the shared wall`);
          } else {
            if (!carolSeat) carolSeat = await joinAsPerson(carol, orgSlug, incidentId, 'carol-war-room');
            const postedSeq = await addPersonWidget(carol, orgSlug, incidentId, carolSeat, spec);
            anchorSeq = postedSeq;
            eventType = 'edge.widget';
            if (route === 'pin') {
              const pinSeq = await pinWidgetToWall(carol, orgSlug, incidentId, postedSeq, log);
              if (pinSeq !== null) {
                anchorSeq = pinSeq;
                eventType = 'widget.pinned';
              }
            }
          }
          const row = (await readRows(carol.accessToken, orgSlug, incidentId).catch(() => [])).find((e) => e.seq === anchorSeq);
          const appendedAt = occurredAtMs(row, Date.now());
          widgetRecords.set(step.tag, {
            tag: step.tag,
            title: spec.title,
            widgetType: spec.widgetType,
            by: 'carol',
            where: step.where === 'main' ? 'main' : 'carol',
            eventType,
            seq: anchorSeq,
            appendedAt,
            via: route === 'events' ? 'API: agent.widget events, no product route' : route === 'pin' ? 'API: posted, then pinned' : 'API',
          });
          setAnchor(`widget:${step.tag}`, appendedAt, anchorSeq);
          mark('carol (war room)', `adds ${spec.widgetType} "${spec.title}" ${step.where === 'main' ? 'to the shared wall' : "to her own dashboard"} (${eventType} #${anchorSeq})`);
          break;
        }
        case 'wall-shared': {
          const term = people[step.who].term;
          for (let i = 0; i < 8; i += 1) {
            // The command takes a moment to draw: look for the chip row before pressing anything.
            const until = Date.now() + 4000;
            while (Date.now() < until && !/Shared wall/.test(consoleSide(term.capture()))) await sleep(250);
            if (/▸ Shared wall/.test(consoleSide(term.capture()))) {
              if (i > 0) mark(step.who, `the console is on the shared wall (after ${i} x d)`);
              break;
            }
            if (!/Shared wall/.test(consoleSide(term.capture()))) break;
            term.keys('d');
            await sleep(1200);
          }
          break;
        }
        case 'artifact': {
          const file = resolve(process.cwd(), step.file);
          const bytes = readFileSync(file);
          const res = await api(`/o/${orgSlug}/incidents/${incidentId}/artifacts`, {
            method: 'POST',
            token: carol.accessToken,
            body: { filename: basename(file), contentType: step.contentType, dataBase64: bytes.toString('base64') },
          });
          if (!res.ok) mark('carol (war room)', `${step.note}: refused (${res.status} ${(await res.text()).slice(0, 160)})`);
          else mark('carol (war room)', `${step.note}: ${basename(file)} (${bytes.length} bytes)`);
          break;
        }
        case 'focus': {
          const term = people[step.who].term;
          const want = withNames(step.text);
          let reached = false;
          let presses = 0;
          // Tab walks the ring forward from wherever it is; if the text is not reached in 16 presses, back the other way.
          for (const dir of ['Tab', 'BTab']) {
            for (let i = 0; i < 16 && !reached; i += 1) {
              reached = focusIsOn(term.captureAnsi(), want);
              if (!reached) {
                term.keys(dir);
                presses += 1;
                await sleep(450);
              }
            }
            if (reached) break;
          }
          reached = reached || focusIsOn(term.captureAnsi(), want);
          if (!reached) {
            mark(step.who, `${step.note}: the focus never reached "${want}" (${presses} Tab presses); nothing was pressed`);
            break;
          }
          term.keys(step.key);
          if (step.anchor) setAnchor(step.anchor, Date.now());
          mark(step.who, `${step.note}: Tab x${presses} to "${want}", then ${step.key}`);
          break;
        }
        case 'page-click': {
          const cam = step.who === 'dave' ? daveCamera : camera;
          const ok = cam ? await cam.click(step.text) : false;
          mark(`${step.who} (war room)`, ok ? `${step.note}: clicks "${step.text}"` : `${step.note}: no "${step.text}" to click in the page`);
          break;
        }
        case 'expect-page': {
          const cam = step.who === 'dave' ? daveCamera : camera;
          const run = async (): Promise<void> => {
            const a = step.after ? anchors.get(step.after) : undefined;
            const began = Date.now();
            let seenAt: number | null = null;
            if (cam) {
              const deadline = began + step.timeoutMs;
              while (Date.now() < deadline) {
                const text = await cam.bodyText();
                if (step.regex.test(text)) {
                  seenAt = Date.now();
                  break;
                }
                await sleep(250);
              }
            }
            measures.push(measure(step.label, step.who, step.after ?? 'none', a?.at ?? null, seenAt, step.timeoutMs, cam ? undefined : `${step.who} has no browser in this story`));
            mark(step.who, seenAt === null ? `did not see "${step.label}" within ${Math.round(step.timeoutMs / 1000)} s` : `sees "${step.label}"${a ? ` (${seenAt - a.at} ms after ${step.after})` : ''}`);
          };
          if (step.background) pending.push(run().catch((err: unknown) => log(`expect-page "${step.label}" failed: ${String(err)}`)));
          else await run();
          break;
        }
        case 'beacon-widget': {
          const deadline = Date.now() + step.timeoutMs;
          let found: { title: string; widgetType: string; seq: number; at: number; widgetId: string } | null = null;
          while (Date.now() < deadline && !found) {
            const rows = await readRows(carol.accessToken, orgSlug, incidentId).catch(() => []);
            const requested = rows.filter((e) => e.type === 'agent.widget.requested' && !String(e.payload?.['widgetId'] ?? '').startsWith('w-harness-') && String(e.payload?.['title'] ?? '').trim());
            const newest = requested[requested.length - 1];
            if (newest) {
              const widgetId = String(newest.payload?.['widgetId'] ?? '');
              const done = rows.find((e) => (e.type === 'agent.widget.executed' || e.type === 'agent.widget.rendered') && String(e.payload?.['widgetId'] ?? '') === widgetId);
              if (done) {
                found = { title: String(newest.payload?.['title']), widgetType: String(newest.payload?.['widgetType'] ?? 'widget'), seq: done.seq ?? -1, at: occurredAtMs(done, Date.now()), widgetId };
                break;
              }
            }
            await sleep(2000);
          }
          if (!found) {
            mark('Beacon', `built no widget within ${Math.round(step.timeoutMs / 1000)} s; the walls are checked without one`);
            break;
          }
          widgetRecords.set(step.tag, { tag: step.tag, title: found.title, widgetType: found.widgetType, by: 'Beacon', where: 'main', eventType: 'agent.widget.executed', seq: found.seq, appendedAt: found.at, via: 'Beacon built it from the room signals' });
          setAnchor(`widget:${step.tag}`, found.at, found.seq);
          mark('Beacon', `its newest widget is ${found.widgetType} "${found.title}" (event ${found.seq})`);
          break;
        }
        case 'widget-pin': {
          const src = widgetRecords.get(step.of);
          if (!src || src.seq === undefined) {
            mark('carol (war room)', `cannot pin: the widget "${step.of}" was never recorded`);
            break;
          }
          const pinSeq = await pinWidgetToWall(carol, orgSlug, incidentId, src.seq, log);
          if (pinSeq === null) {
            mark('carol (war room)', `could not pin "${src.title}" to the shared wall (refused)`);
            break;
          }
          const row = (await readRows(carol.accessToken, orgSlug, incidentId).catch(() => [])).find((e) => e.seq === pinSeq);
          const appendedAt = occurredAtMs(row, Date.now());
          widgetRecords.set(step.tag, {
            tag: step.tag,
            title: src.title,
            widgetType: src.widgetType,
            by: 'carol',
            where: 'main',
            eventType: 'widget.pinned',
            seq: pinSeq,
            appendedAt,
            via: `product route: pins ${src.by}'s widget from the war room (widget.pinned, human-only)`,
          });
          setAnchor(`widget:${step.tag}`, appendedAt, pinSeq);
          mark('carol (war room)', `${step.note}: pins "${src.title}" to the shared wall (widget.pinned #${pinSeq})`);
          break;
        }
        case 'widget-await': {
          // By the person's id, not the agent's label: the label an agent joins with is whatever its
          // client names itself (Claude Code joins as "Claude Code"), and carol never posts as them.
          const who = byName.get(step.by);
          if (!who) throw new Error(`no investigator named ${step.by}`);
          const deadline = Date.now() + step.timeoutMs;
          let found: Awaited<ReturnType<typeof readRows>>[number] | undefined;
          let nudged = false;
          const began = Date.now();
          while (Date.now() < deadline && !found) {
            found = findAgentWidget(await readRows(carol.accessToken, orgSlug, incidentId).catch(() => []), { humanActorId: who.userId, title: step.title, afterSeq: -1 });
            if (!found && step.nudge && !nudged && Date.now() - began > step.nudge.afterMs && desktopAborted === null) {
              // A desktop agent that asks "do you want me to share it?" gets the person's answer, once.
              nudged = true;
              const text = step.nudge.text;
              await desktopAction('bob answers the agent', async () => {
                clickText(desktopTools!, desktopFile(step.by, 'click-composer'), 'Type / for commands', { times: 2, attempts: 2 });
                typeIntoClaude(text);
                mark(step.by, `answers their desktop agent: "${text}"`);
              });
            }
            if (!found) await sleep(1000);
          }
          if (!found) {
            mark(step.by, `their agent never posted "${step.title}" within ${Math.round(step.timeoutMs / 1000)} s`);
            break;
          }
          const rec = recordFromEvent(step.tag, step.by, step.by, 'agent: share_with_room', found);
          widgetRecords.set(step.tag, rec);
          setAnchor(`widget:${step.tag}`, rec.appendedAt ?? Date.now(), found.seq);
          mark(step.by, `their agent posted ${rec.widgetType} "${rec.title}" (edge.widget #${found.seq})`);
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
        case 'close-pane': {
          const term = people[step.who].term;
          const paneUp = (): boolean => /close \(esc\)/.test(term.capture());
          // A slash command typed a moment ago may not have drawn its pane yet.
          const justTyped = Date.now() - (lastSlashAt.get(step.who) ?? 0) < 10_000;
          if (justTyped && !paneUp()) {
            const until = Date.now() + 6_000;
            while (Date.now() < until && !paneUp()) await sleep(250);
          }
          for (let i = 0; i < 3 && paneUp(); i += 1) {
            term.keys('Escape');
            mark(step.who, 'closes the pane');
            await sleep(900);
          }
          break;
        }
        case 'wait':
          await waitFor(step.who, step.timeoutMs);
          break;
        case 'press':
          if (step.tabFirst) {
            people[step.who].term.keys('Tab');
            await sleep(700);
          }
          people[step.who].term.keys(step.key);
          if (step.anchor) setAnchor(step.anchor, Date.now());
          mark(step.who, step.note);
          if (step.untilVoted && lastClaim) {
            for (let attempt = 1; attempt <= 3; attempt += 1) {
              const until = Date.now() + 4000;
              let voted = false;
              while (Date.now() < until && !voted) {
                const rows = await readRows(carol.accessToken, orgSlug, incidentId).catch(() => []);
                voted = rows.some((e) => e.type === 'claim.corroborated' && Number(e.payload?.['claimSeq']) === lastClaim!.seq);
                if (!voted) await sleep(300);
              }
              if (voted) break;
              mark(step.who, `the vote has not landed after ${step.key} (try ${attempt}): presses ${step.key} again`);
              people[step.who].term.keys(step.key);
            }
          }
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
          setAnchor('status:resolved', Date.now());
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
    const daveVideo = daveCamera ? await daveCamera.stop() : null;
    daveCamera = null;
    await recorder?.stop();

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
    if (daveVideo) files['warRoomDave'] = daveVideo;
    if (story.film === 'full-demo' && files[story.cast[0]] && browserVideo && daveVideo) {
      Object.assign(files, filmsOf(composeFullDemo({ runDir, terminalMp4: files[story.cast[0]], terminalStartedAt: people[story.cast[0]].startedAt, carolVideo: browserVideo, carolStartedAt: browserStartedAt, daveVideo, daveStartedAt, desktopFramesDir: join(runDir, 'bob', 'frames'), narrations, log })));
    }
    if (story.film !== 'full-demo' && browserVideo && story.cast.length > 0 && story.cast.every((w) => files[w])) Object.assign(files, composeFilm(runDir, story.cast, browserStartedAt, speed, log, events));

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
      ...(widgetRecords.size
        ? ['## Widgets and the edges', '', ...widgetTable([...widgetRecords.values()], measures), '']
        : []),
      ...(desktops.length
        ? [
            '## Desktop participants',
            '',
            ...desktops.flatMap((d) => [
              `- **${d.who}**: folder \`${d.folder}\` (open it in the Claude desktop app's Code tab; \`.mcp.json\` runs \`landfall serve\` as server \`landfall\`, enabled by \`.claude/settings.local.json\`)`,
              `  - share link: ${d.link} (in \`${d.linkFile}\`; nothing redeems it, the desktop session joins from the picker)`,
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
    writeFileSync(join(runDir, 'latency.json'), JSON.stringify({ runId, incidentId, story: storyName, measures, widgets: [...widgetRecords.values()], desktops: desktopRecord }, null, 2));
    writeFileSync(join(runDir, 'events.json'), JSON.stringify({ runId, incidentId, story: storyName, startedAt, browserStartedAt, daveStartedAt, aliceStartedAt: people[story.cast[0]]?.startedAt, narrations, cast: story.cast, events, files, measures, desktops: desktopRecord }, null, 2));
    process.stdout.write(`\n${report}\nreport: ${join(runDir, 'report.md')}\n`);
  } finally {
    if (camera) await camera.stop().catch(() => null);
    if (daveCamera) await daveCamera.stop().catch(() => null);
    await recorder?.stop().catch(() => undefined);
    for (const p of Object.values(people)) p.term.stop();
    await cascade?.stop().catch(() => undefined);
    // A run that stopped part way still keeps what it measured.
    if (measures.length && !existsSync(join(runDir, 'latency.json'))) {
      writeFileSync(join(runDir, 'latency.json'), JSON.stringify({ runId, incidentId, story: storyName, partial: true, measures }, null, 2));
    }
    if (!args.includes('--keep-room')) await resolveIncident(carol, orgSlug, incidentId, log).catch(() => undefined);
    releaseLock();
  }
}

/** The film paths of a full-demo run, under the names the report lists. */
function filmsOf(f: { grid?: string; gridFast?: string; focus?: string; focusFast?: string }): Record<string, string> {
  const out: Record<string, string> = {};
  if (f.grid) out['gridFilm'] = f.grid;
  if (f.gridFast) out['gridFilmFast'] = f.gridFast;
  if (f.focus) out['focusFilm'] = f.focus;
  if (f.focusFast) out['focusFilmFast'] = f.focusFast;
  return out;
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
function composeFilm(runDir: string, cast: Who[], browserStartedAt: number, speed: number, log: (l: string) => void, events: RunEvent[] = []): Record<string, string> {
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
  // With the Claude desktop window recorded too: all three screens in one film, captioned from the run log.
  if (cast.length === 1) {
    const all = composeAllScreens({
      runDir,
      terminalMp4: join(runDir, `${cast[0]}.mp4`),
      terminalStartedAt: starts[0],
      warRoomVideo: join(runDir, 'warroom.webm'),
      browserStartedAt,
      desktopFramesDir: join(runDir, 'bob', 'frames'),
      events,
      speed,
      log,
    });
    if (all.allScreens) out['allScreens'] = all.allScreens;
    if (all.allScreensFast) out['allScreensFast'] = all.allScreensFast;
  }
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
