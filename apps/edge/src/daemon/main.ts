// main.ts — the Landfall Edge daemon entrypoint (T022).
//
// HEADLESS. Runs on Electron's bundled Node under `ELECTRON_RUN_AS_NODE=1`, so a
// responder's machine needs no Node runtime installed — the same end state the
// constitution's Go carve-out exists to buy, without invoking it. That is also
// why NOTHING IN `src/daemon/**` MAY IMPORT `electron`: importing the GUI
// runtime here would pull Chromium into the headless half and quietly undo the
// process split FR-040 and SC-012 depend on. `apps/edge/eslint.config.mjs`
// enforces it as a lint rule rather than as a convention.
//
// LAUNCHD IS THE SUPERVISOR. This process has no PID file of its own beyond the
// single-instance lock, no start/stop command and no hand-rolled restart logic —
// `KeepAlive{SuccessfulExit:false}` and `ThrottleInterval` in
// `build/ai.landfalls.edge.plist` are what make a crashed daemon come back
// without a crash-loop hot-spin.
//
// ⚠️ THIS PROCESS EXISTING AT ALL REVERSES A RECORDED DECISION, and the reversal
// is deliberate. `EDGE_AGENT_INTEGRATION.md:383-384` says "No separate daemon
// process is introduced… nothing to supervise, no PID file, and no start/stop
// command", and `specs/20260822-092836-warroom-background-bridge/research.md`
// re-affirmed the no-daemon position independently. FR-042 requires exactly this
// daemon, because Landfall Edge must run BEFORE any incident and INDEPENDENTLY
// of any agent session — a capability §6.1.1's in-`serve` design structurally
// cannot provide. It is acceptable now and was not before for one concrete
// reason: launchd is the supervisor, so the PID files, start/stop commands and
// hand-rolled supervision the earlier decision was avoiding are precisely what a
// LaunchAgent removes. plan.md's Complexity Tracking carries this as a recorded
// architecture decision rather than an unremarked consequence.
//
// WHAT THIS FILE DOES AND DELIBERATELY DOES NOT DO. It owns startup ORDER and
// nothing else: acquire the lock, open the mirror, serve the panel socket, run
// the reaper, install shutdown handling. Capture, the control-plane connection,
// the ACP proxy and the guardrail PDP are each their own module wired in by
// later phases; this is the composition root, and a composition root that also
// contains logic is where a two-process design starts leaking back into one.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFile, spawn } from 'node:child_process';

import { IncidentDeliverySchema } from '@landfall/contracts';

import { IpcServer, type VerbHandler } from './ipc/server';
import { socketPathFor, workspaceKey } from './ipc/socket-path';
import { createReadVerbs, type RoomSnapshot } from './ipc/read-verbs';
import { createWriteVerbs } from './ipc/write-verbs';
import { createProxyVerbs } from './ipc/proxy-verbs';
import { RoomWaiters, VoiceRing } from './ipc/room-waiters';
import { CliDaemonWatcher } from './cli-daemon';
import { createAcpVerbs } from './ipc/acp-verbs';
import { CapturePipeline } from './capture/pipeline';
import type { HarnessEvent } from './capture/classify';
import { DeliverySurface } from './delivery/surface';
import type { AttachTier } from './delivery/downgrade';
import { AttachStateMachine } from './acp/degrade';
import { GuardrailRules } from './guardrails/rules';
import { flushDecision, type FlushDeps, type FlushOutcome } from './guardrails/flush';
import { defaultTierEnforcement, evaluateHookGate, type HookGateVerdict } from './guardrails/hook-gate';
import type { GuardrailEnforcement, PdpDecision } from './guardrails/pdp';
import type { ToolCallShape } from './guardrails/classify';
import { proposeFinding, type ProposeFindingInput, type ProposeFindingResult } from './capture/finding';
import { normalizeGateEvent, normalizeHookEvent } from './capture/hooks';
import { discoverHarnesses, discoverHosts, HARNESSES, type DiscoveredHarness } from './harness/discover';
import { CliInstaller } from './harness/cli-install';
import { componentStatuses } from './harness/components';
import { resolveOnPath } from './acp/adapters';
import { harnessIcons } from './harness/icons';
import { resolveLoginShellPath } from './harness/shell-path';
import {
  BUZZ_DISPLAY_NAME,
  BUZZ_HOST_ID,
  buzzArchiveStep,
  buzzPasteValues,
  detectBuzz,
  readManagedAgents,
  runsLandfallEdge,
} from './harness/buzz-host';
import { BUZZ_IMPORT_INSTRUCTION, writeBuzzSnapshot } from './harness/buzz-snapshot';
import { BUZZ_PERSONA_DISPLAY_NAME, BUZZ_PERSONA_PROMPT, BUZZ_PERSONA_SOURCE_VERSION } from './harness/buzz-persona.generated';
import { contribute, type ContributeInput } from './capture/contribute';
import { ChangeJournal } from './harness/change-journal';
import {
  claudeCodeGateInstalled,
  claudeCodeSettingsPath,
  entryFor,
  installClaudeCodeHooks,
  uninstallClaudeCodeHooks,
} from './harness/install-hooks';
import type {
  HarnessAttachResult,
  HarnessDetachResult,
  HostAttachResult,
  HostDetachResult,
} from './ipc/write-verbs';
import { runRetentionPass } from './retention/reaper';
import { Spool } from './spool/spool';
import { SpoolPublisher } from './spool/publisher';
import { MirrorStore } from './mirror/store';
import { KeychainMirrorKeyStore, type MirrorKeyStore } from './mirror/crypto';
import { KeychainCredentialStore, type CredentialStore } from './mirror/credential-store';
import { MirrorReconciler } from './mirror/reconcile';
import {
  ControlPlaneClient,
  ControlPlaneHttpError,
  ControlPlaneUnreachableError,
  type IncidentSummary,
  type PostmortemSummary,
  type MemberSummary,
} from './control-plane/client';
import { signIn, SignInAbortedError, SignInTimeoutError, type EdgeSession } from './control-plane/auth';
import { LiveRoom, type ConnectionState, type RoomSocketFactory } from './control-plane/live-room';
import {
  acquireInstanceLock,
  DaemonAlreadyRunningError,
  lockPathFor,
  type InstanceLock,
} from './single-instance';
import type {
  AttachHostStatus,
  ComponentStatus,
  ContributeAck,
  HookGateVerdictResult,
  SearchResult,
  SignalsCatalogResult,
  SignalsQueryResult,
  StatusResult,
} from './ipc/protocol';

/** How often the Buzz attach poll re-reads Desktop's agent file, and for how
 * long (feature 20260905-104436, T037). Two seconds is well under the time an
 * owner takes to read a form; ten minutes is longer than any approval and short
 * enough that an abandoned attach does not poll a file forever. */
export const HOST_ATTACH_POLL_MS = 2_000;
export const HOST_ATTACH_POLL_TIMEOUT_MS = 10 * 60 * 1000;

/** Hourly, plus on start, plus on incident close (`data-model.md` §10). The
 * on-close trigger is wired by the incident lifecycle in a later phase; the two
 * that belong to the daemon's own lifecycle are here. */
export const REAPER_INTERVAL_MS = 60 * 60 * 1000;

export interface DaemonOptions {
  /** Injected so tests get an isolated workspace and an in-memory key. */
  workspace?: string;
  /**
   * The workspace DIRECTORY, as opposed to `workspace` above, which is its
   * hashed key. Only the attach path needs it — it is where
   * `.claude/settings.json` lives — and it defaults to `process.cwd()`, which is
   * the same directory `workspaceKey()` hashes.
   *
   * ⚠️ INJECTABLE BECAUSE ATTACH WRITES TO A REAL FILE. A test that could not
   * redirect this would write into whatever directory the suite happened to run
   * from, and the one file this feature must never touch by accident is a
   * developer's own harness configuration.
   */
  workspaceDir?: string;
  /** Where the FR-044 change journal appends. Defaults to the per-user location
   * (`~/Library/Application Support/Landfall/`); injected by tests for the same
   * reason `workspaceDir` is. */
  journalPath?: string;
  /** The bundled `hook-bridge.js` the installed hook invokes. Resolved from the
   * daemon's own bundle when unset — see {@link EdgeDaemon.hookBridgeScript}. */
  hookBridgeScript?: string;
  /** The interpreter the installed hook runs the bridge with. `process.execPath`
   * unless overridden, which under `ELECTRON_RUN_AS_NODE=1` is the app binary. */
  hookInterpreter?: string;
  socketPath?: string;
  lockPath?: string;
  dbPath?: string;
  /** The outbound spool's directory. Defaults beside the mirror, under the
   * SAME Edge-owned state dir — and never the CLI's, which "assumes a single
   * owner per file and takes no cross-process lock". */
  spoolDir?: string;
  keyStore?: MirrorKeyStore;
  /** Extra verb handlers contributed by later phases (capture, routing, the
   * decision write verbs). The five READ verbs are owned here (T050). */
  handlers?: Record<string, VerbHandler>;
  /** The realtime transport. Injected so a test can drive reconnects and the
   * #1030 transport-alive/room-rejected state deterministically; production
   * passes `socketIoFactory`. */
  socketFactory?: RoomSocketFactory;
  /** core-api's origin. Falls back to `LANDFALL_API_BASE`; never defaulted to
   * localhost — see the `join` verb. */
  apiBase?: string;
  /** A non-default Socket.IO origin, for a deployment whose reverse proxy
   * routes the WebSocket somewhere other than the REST API. */
  realtimeUrl?: string;
  /** The web app's origin, e.g. `https://app.landfalls.ai` — where
   * `signIn()`'s browser-handoff opens `/cli-auth?nonce=…`
   * (specs/20260911-153730-org-signin-dashboard, research.md R1). Falls back
   * to `LANDFALL_WEB_BASE`, mirroring `apiBase`'s own `LANDFALL_API_BASE`
   * convention. Never defaulted to localhost, same reasoning as `apiBase`. */
  webBase?: string;
  /** Where the bundled control-plane config lives
   * (specs/20260914-090029-edge-desktop-parity, T008; contracts/self-install.md
   * §1). Defaults to `<process.resourcesPath>/edge-config.json`, which is where
   * electron-builder's `extraResources` puts `build/edge-config.json`. It is the
   * LOWEST-priority source: `apiBase`/`webBase` above win, then
   * `LANDFALL_API_BASE`/`LANDFALL_WEB_BASE`, then this file. Injected so a test
   * can point the daemon at a fixture instead of a real bundle. */
  bundledConfigPath?: string;
  /** Opens a URL in the user's default browser. Injected so this daemon
   * (which must not import `electron`) can be handed a real implementation
   * (`execFile('/usr/bin/open', …)`) and a test can be handed a spy —
   * `signIn()`'s own `SignInOptions.openBrowser` doc comment names this
   * exact split. Defaults to the real `/usr/bin/open` implementation. */
  openBrowser?: (url: string) => Promise<void> | void;
  /** Where the org session's refresh token is held between restarts
   * (research.md R3). Defaults to `KeychainCredentialStore`; injected in
   * tests the same way `keyStore` is. */
  credentialStore?: CredentialStore;
  /** How long before `orgAccessToken`'s expiry the background refresh timer
   * fires. Defaults to 45 minutes (the 1-hour access token's own TTL minus a
   * safety margin); injected in tests so "well before expiry" is not a
   * 45-minute test (T016). */
  orgRefreshIntervalMs?: number;
  /** How soon a FAILED refresh retries. Defaults to 2 minutes (the access
   * token is still valid for a while yet, and a transient failure often
   * clears quickly). Injected separately from `orgRefreshIntervalMs` so a
   * test can observe both a failure AND its recovery without a real 2-minute
   * wait. */
  orgRefreshRetryIntervalMs?: number;
  /**
   * How long `org.dashboard` reuses its last answer before going back to the
   * control plane. Defaults to 10 s. The panel polls the daemon every second
   * (`App.tsx`'s `POLL_MS`), and until 2026-09-14 every poll made three org
   * requests — 3 req/s from one laptop, which the edge's 60-per-10 s limit
   * turned into 429s within a minute of signing in (seen live,
   * specs/20260914-090029-edge-desktop-parity T051). `0` in tests that
   * toggle the stub between two calls.
   */
  orgDashboardMinIntervalMs?: number;
  /** How this daemon names itself in the room (`edge.participant.joined`'s
   * `edgeAgentLabel`). Shown beside the investigator's own name, so it says
   * which tool is speaking rather than pretending to be the person. */
  edgeAgentLabel?: string;
  log?: (message: string, error?: unknown) => void;
  now?: () => Date;
  /** `open …` (reveal a file in Finder, bring an app to the front) for the
   * Buzz one-action attach (T096). Injected so a test records the argv
   * instead of opening Finder on the machine running the suite. */
  openExternal?: (argv: string[]) => void;
  reaperIntervalMs?: number;
}

/** What joining a room needs. All of it comes from the sign-in/redeem flow
 * (`control-plane/auth.ts`, `JoinFlow.tsx`); none of it is configuration the
 * panel may assert on its own — see `contracts/panel-daemon-ipc.md`'s rule that
 * the panel supplies no identity. */
export interface JoinRoomOptions {
  apiBase: string;
  slug: string;
  incidentId: string;
  accessToken: string;
  /** Where the Socket.IO `/realtime` namespace lives, when it is not on
   * `apiBase` (a deployment whose reverse proxy routes the WebSocket
   * elsewhere — `apps/web`'s own `VITE_WS_BASE` case). */
  realtimeUrl?: string;
  /** The SERVER-ISSUED agent instance id for this daemon's edge session
   * (`POST …/edge/join`). Every contribution publishes under it, and it is read
   * at publish time rather than frozen into a spooled entry — a re-join after a
   * session expiry issues a new one, and an entry queued yesterday must publish
   * under the identity the server knows today. */
  agentInstanceId?: string;
}

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Load `./control-plane/socket-io` lazily — see the call site's comment for
 * why this stays a `require()` rather than a static import. The path can't be
 * one string constant: ts-jest runs this file from `src/daemon/main.ts`,
 * where the sibling is `./control-plane/socket-io`; electron-vite gives the
 * `daemon` and `socket-io` entries the SAME `outDir` (`dist/main/`), so the
 * built module lands at `dist/main/socket-io.js` — a sibling of the bundled
 * `daemon.js`, `./socket-io` — not one directory down. Same shape as
 * `panel/main.ts`'s `startInProcessDaemonForDev` candidate list.
 */
function loadSocketIoFactory(): typeof import('./control-plane/socket-io') {
  const candidates = ['./control-plane/socket-io', './socket-io'];
  const errors: string[] = [];
  for (const candidate of candidates) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require(candidate) as typeof import('./control-plane/socket-io');
    } catch (error) {
      errors.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`could not locate the socket-io module. Tried:\n${errors.join('\n')}`);
}

/**
 * The daemon, as an object rather than as top-level side effects.
 *
 * That shape is what makes `test/process-split.spec.ts` able to prove the thing
 * the split exists for: a daemon that only existed as module side effects could
 * be started, but never inspected while the panel that was talking to it died.
 */
export class EdgeDaemon {
  private lock?: InstanceLock;
  private ipc?: IpcServer;
  private reaper?: NodeJS.Timeout;
  private readonly startedAt = new Date().toISOString();
  private readonly version = readVersion();

  /** The room this daemon is attached to, or `undefined` before any join.
   * ONE room at a time in v1: spec.md's "an investigator is attached to two
   * incidents at once" edge case is not in US1's scope, and a `Map` here would
   * be a half-built answer to it that reads as a finished one. */
  private room?: {
    snapshot: RoomSnapshot;
    live: LiveRoom;
    reconciler: MirrorReconciler;
    client: ControlPlaneClient;
    publisher: SpoolPublisher;
    slug: string;
  };
  /** The server-issued agent instance id for this daemon's session. Read at
   * PUBLISH time rather than frozen into a spooled entry — see
   * `SpoolPublisher`'s `agentInstanceId` option for why. */
  private agentInstanceId = '';
  /** The in-flight `edge/join`, so concurrent callers of
   * {@link ensureAgentInstance} share ONE registration — see its header. */
  private agentInstanceInFlight?: Promise<void>;
  /** FR-010's report from the last retention pass, held so `status` can tell the
   * participant what the purge took even if they were away when it ran. */
  private lastRetention?: StatusResult['retention'];
  /** ⚠️ THE DAEMON OWNS THE EDGE SESSION, AND NOTHING HANDS IT OUT. No IPC verb
   * returns a token or a credential (`protocol.ts`'s `FORBIDDEN_VERBS`,
   * `contracts/panel-daemon-ipc.md`): the panel authenticates to the daemon by
   * filesystem permission, not by holding a secret. */
  private accessToken?: string;
  /**
   * ⚠️ DELIBERATELY A SEPARATE FIELD FROM `accessToken` ABOVE
   * (specs/20260911-153730-org-signin-dashboard, research.md R4's corrected
   * decision; data-model.md §1). `accessToken` is the 8-hour, incident-scoped
   * `aud: landfall-edge` session set by `joinRoom` below. `orgAccessToken` is
   * the plain account/org session `signIn()` obtains (research.md R1) — a
   * DIFFERENT credential family. Conflating the two fields would make signing
   * in to an organization silently interfere with an active `/j/<code>`
   * incident join, breaking FR-008. Same posture as `accessToken`: never
   * handed to the panel, never persisted (the refresh token in
   * `credentialStore` is what survives a restart — see `orgClient` below).
   */
  private orgAccessToken?: string;
  private orgEmail?: string;
  private orgSlug?: string;
  private orgName?: string;
  /** The member's role in the active org (`owner`/`admin`/`member`), from the
   * same `/me/organizations` row that named it — the panel gates the org
   * Settings destination on it (specs/20260914-090029-edge-desktop-parity, T055). */
  private orgRole?: string;
  private orgExpiresAt?: string;
  /** Set only while a background refresh is actively failing (FR-011, R8) —
   * distinct from "never signed in": the panel shows a different message for
   * each. Cleared on the next successful refresh or a fresh sign-in. */
  private orgRefreshFailing = false;
  private orgRefreshTimer?: NodeJS.Timeout;
  /** A SECOND, independently-constructed `ControlPlaneClient` — same class as
   * the room-scoped one `join`/`joinRoom` build, but its token closure reads
   * `orgAccessToken`, never `accessToken`, and it is built once at daemon
   * startup rather than inside any room-join path (research.md R4). */
  private orgClient?: ControlPlaneClient;
  private readonly credentialStore: CredentialStore;
  /** The org session's SUBJECT (`sub` claim) — `status.viewer` for a signed-in
   * panel (transport-seam §5). A subject, never a credential. */
  private orgSubject?: string;
  /** The incident session's subject, from the `/j/<code>` grant — `status.viewer`
   * for a guest. Cleared with the room. */
  private incidentHumanActorId?: string;
  /** `room.events`' wake-ups and the voice-partial ring (transport-seam §4). */
  private readonly roomWaiters = new RoomWaiters();
  private readonly voiceRing = new VoiceRing(50);
  /** The CLI room daemon's rooms, polled for the `cliRooms` read (FR-012). */
  private readonly cliDaemon = new CliDaemonWatcher();
  private readonly presenceGenerations = new Map<string, number>();
  /** One in-flight org refresh shared by every `api.request` that hit a 401
   * at the same moment — a burst of parallel page reads must not rotate the
   * refresh token N times. */
  private orgRefreshInFlight?: Promise<boolean>;
  /** FR-010: the last successfully fetched value for each dashboard
   * sub-view, so a failed sub-fetch can answer with "last known, marked
   * stale" instead of an empty list wearing a `stale: true` badge — an empty
   * array and "unreachable" must never be indistinguishable on screen. */
  private orgDashboardCache: {
    incidents: IncidentSummary[];
    postmortems: PostmortemSummary[];
    members: MemberSummary[];
  } = { incidents: [], postmortems: [], members: [] };
  /** The last full `org.dashboard` answer and when it was fetched, so the
   * panel's 1 s poll does not become 3 org requests per second. */
  private orgDashboardLast?: { at: number; slug: string; value: Awaited<ReturnType<EdgeDaemon['orgDashboard']>> };
  private connection: StatusResult['controlPlane'] = {
    connected: false,
    reason: 'not joined',
  };
  /**
   * The in-flight Buzz attach, if the owner has not yet approved the drafted
   * agent (feature 20260905-104436, T037). ONE at a time — a second `attach`
   * replaces it. Cleared on `verified`, on timeout and on detach.
   */
  private hostAttachPoll?: { hostId: string; channelId: string; timer: NodeJS.Timeout; startedAt: number; snapshotPath?: string };

  readonly store: MirrorStore;
  readonly socketPath: string;
  /** The durable outbound queue (T070). One per workspace, per-incident files. */
  readonly spool: Spool;
  /** FR-008's capture path (T065). Exists from daemon start, before any
   * incident: the hooks that feed it are registered per harness, not per
   * incident, and an event that arrives before a join is dropped honestly rather
   * than crashing a pipeline that was not there. */
  readonly capture: CapturePipeline;
  /**
   * FR-016's CLIENT half (T092/T093) — when an already-tiered delivery is
   * actually shown. Exists from daemon start for the same reason `capture` does:
   * a delivery can arrive the instant a room is joined.
   *
   * ⚠️ ITS TIER IS `detached` UNTIL A HARNESS IS ATTACHED (Phase 6/7), and that
   * is the HONEST value rather than a placeholder. With nothing attached there
   * is no ACP session to steer and no prompt for an entry to ride, so every
   * delivery correctly resolves to `available-on-read` through `downgrade.ts`'s
   * own rules — and each downgrade is RECORDED and surfaced, so an investigator
   * is told what did not reach them rather than left to assume it did. The
   * `interrupt`/`nextTurn` sinks are consequently unreachable today; they become
   * reachable the moment `attach` reports a real tier, which is exactly when the
   * attach work supplies the transport they need.
   */
  readonly delivery: DeliverySurface;

  /**
   * FR-037/FR-038's rule set, cached in the local mirror (T161).
   *
   * ⚠️ EXISTS FROM DAEMON START, BEFORE ANY INCIDENT, AND THAT IS DELIBERATE.
   * Guardrails are TENANT configuration, not incident state (`data-model.md`
   * §11) — a rule outlives every incident. A cache constructed at join would be
   * empty for the first tool call of every session, which is exactly when a
   * responder is moving fastest.
   */
  readonly guardrails: GuardrailRules;

  /**
   * FR-040's attach state machine (T170).
   *
   * ⚠️ STARTS `detached`, WHICH IS A MEASURED VALUE RATHER THAN A PLACEHOLDER —
   * and `detached` is a fully working state for the investigator (SC-012): their
   * harness is untouched and Landfall is simply not instrumenting it.
   */
  readonly attach = new AttachStateMachine();

  constructor(private readonly options: DaemonOptions = {}) {
    const key = options.workspace ?? workspaceKey();
    // Length-checked at CONSTRUCTION, before any listen(). See socket-path.ts.
    this.socketPath = options.socketPath ?? socketPathFor(key);
    this.credentialStore = options.credentialStore ?? new KeychainCredentialStore();
    this.store = new MirrorStore({
      ...(options.dbPath ? { dbPath: options.dbPath } : {}),
      keyStore: options.keyStore ?? new KeychainMirrorKeyStore(),
      ...(options.now ? { now: options.now } : {}),
    });
    this.spool = new Spool({
      dir: options.spoolDir ?? join(dirname(this.store.path), '..', 'spool', key),
      ...(options.now ? { now: options.now } : {}),
    });
    this.capture = new CapturePipeline({
      store: this.store,
      spool: this.spool,
      incidentId: () => this.room?.snapshot.incidentId,
      ...(options.now ? { now: options.now } : {}),
      log: (message, error) => this.options.log?.(message, error),
      // Drain as soon as something is queued, rather than on a timer: during an
      // incident the difference between "your teammate sees this now" and "in up
      // to N seconds" is the whole product (SC-003).
      onSpooled: () => {
        void this.drainSpool();
      },
    });
    this.guardrails = new GuardrailRules(this.store, () => this.options.now?.() ?? new Date());
    this.delivery = new DeliverySurface({
      // Read through a closure, not captured: an investigator attaches, detaches
      // and re-attaches mid-incident, and a tier frozen at construction would
      // keep downgrading long after the harness that justified it came back.
      tier: () => this.attachTier(),
      // The adapter's MEASURED capabilities, from the same state machine
      // (feature 20260905-104436, T032). Left unwired, the surface downgraded
      // every `next-turn` entry on a `full` session to available-on-read —
      // `NO_CAPABILITIES` says `embeddedContext: false` — so nothing ever rode
      // a prompt even after a real attach. Read per delivery, like the tier.
      capabilities: () => this.attach.current.capabilities ?? { embeddedContext: false, steering: false },
      sinks: {
        interrupt: (d) => this.options.log?.(`delivery: interrupt for seq ${d.seq} (${d.ruleId})`),
        nextTurn: (batch) =>
          this.options.log?.(`delivery: ${batch.length} entr(y|ies) queued for the next turn`),
        alert: (record) => this.options.log?.(`delivery: ${record.message}`),
      },
    });
  }

  /**
   * The loudest tier this daemon can currently execute.
   *
   * ⚠️ READ FROM THE ATTACH STATE MACHINE (T170), NEVER STORED SEPARATELY. Two
   * answers to "what tier is this session" is one too many, and the one that
   * would drift is the one `DeliverySurface` consults on every delivery — an
   * investigator would then be told an interruption was downgraded for a tier
   * they are no longer on, or worse, not told at all.
   */
  private attachTier(): AttachTier {
    return this.attach.current.tier;
  }

  /**
   * The Default tier's guardrail gate (T174).
   *
   * ⚠️ IT EVALUATES **THE SAME LOCAL PDP THE FULL TIER USES** — same rule set,
   * same fail-closed-on-rules posture, no network on the path. A second matcher
   * here would drift from the first the day a classification is added, and the
   * drift would surface as an action refused in one tier and allowed in the
   * other with no way to tell which was right.
   *
   * ⚠️ AND THE ENFORCEMENT IS THE HARNESS'S MEASURED CAPABILITY, NEVER THE
   * TIER'S NAME. A harness whose hooks cannot return a synchronous deny gets
   * `warn` and exit 0 — recorded, not blocked — and `GuardrailStatus` says so
   * before an incident rather than after one.
   *
   * ⚠️ THE DECISION IS RECORDED WHICHEVER WAY IT GOES (FR-038, T174 point 4),
   * on the same audit and room-visible path a Full-tier refusal takes, with the
   * enforcement mode carried — so "every permission decision" does not silently
   * mean "every Full-tier permission decision".
   */
  onHookGate(host: string, call: ToolCallShape): HookGateVerdict {
    const verdict = evaluateHookGate(call, {
      rules: this.guardrails,
      // ⚠️ `defaultTierEnforcement`, NOT {@link guardrailEnforcement}, AND THE
      // DIFFERENCE IS NOT AN OVERSIGHT. That method probes the harness's
      // settings file to answer "is a pre-execution hook registered right now?"
      // — the question the PANEL has, standing outside the mechanism. Here we
      // ARE the mechanism: this method only runs because a `PreToolUse` hook
      // fired and reached this daemon, so the registration is already proven by
      // the call itself. Re-deriving it from a file would add nothing and would
      // add a real hazard — an `EACCES` on that read would answer `advisory`,
      // and a genuine refusal would silently degrade to a warning because of a
      // transient filesystem error. The rules fail closed; nothing else may.
      enforcement: defaultTierEnforcement(host),
    });
    this.recordDecision(verdict.decision, call);
    return verdict;
  }

  /**
   * The enforcement THIS session actually has, as the PANEL must report it
   * (T174 (2); FR-037).
   *
   * ⚠️ TWO CONDITIONS, BOTH REQUIRED, AND THE SECOND ONE IS THE FIX FOR A REAL
   * FALSE CLAIM. `defaultTierEnforcement(host)` answers *"can this harness's
   * hooks deny at all?"* — a measured capability of the software. It does NOT
   * answer *"is a pre-execution hook registered right now?"*, and for the whole
   * of this feature's first pass nothing did: `hook-gate.ts` and
   * {@link onHookGate} were built and called by nothing, no `PreToolUse` entry
   * was ever written, and the panel nevertheless rendered *"Guardrails active —
   * actions your organization prohibits are refused before they run."* A
   * capability is not a mechanism.
   *
   * ⚠️ IT IS READ FROM THE HARNESS'S OWN FILE, NOT FROM A FLAG AN ATTACH SET.
   * The daemon restarts; the hook persists. An investigator can delete the entry
   * by hand — `hook-gate.ts`'s limit (b) says exactly that, so it is not a
   * hypothetical — and an in-memory flag would go on reporting `blocking`
   * afterwards. The file the harness will actually read is the only honest
   * source, and `claudeCodeGateInstalled` compares against the command this
   * daemon's own installer would write, so a hook pointing at a DIFFERENT
   * daemon's socket is correctly not counted as this daemon's enforcement.
   *
   * ⚠️ AND IT IS NEVER ON A TOOL CALL'S PATH. The one caller is `status`, which a
   * panel polls; {@link onHookGate} deliberately does not use it (see above), so
   * this read cannot slow, or wrongly soften, a decision about whether a
   * destructive action runs.
   *
   * Non-throwing, and every failure answers `advisory`: an unreadable file, an
   * unbuilt bridge and an unknown host all under-claim protection rather than
   * over-claiming it.
   */
  guardrailEnforcement(host = 'claude-code'): GuardrailEnforcement {
    if (defaultTierEnforcement(host) !== 'blocking') return 'advisory';
    try {
      const bridgeScript = this.hookBridgeScript();
      if (!bridgeScript) return 'advisory';
      return claudeCodeGateInstalled({
        settingsPath: claudeCodeSettingsPath(this.workspaceDir),
        bridgeScript,
        interpreter: this.options.hookInterpreter ?? process.execPath,
        socketPath: this.socketPath,
        host,
      })
        ? 'blocking'
        : 'advisory';
    } catch (error) {
      this.options.log?.('guardrail: could not read the harness hook registration', error);
      return 'advisory';
    }
  }

  /**
   * Queue ONE decision onto the audit and room-visible path (T160/T164/T174 (4);
   * FR-038).
   *
   * ⚠️ BOTH TIERS COME THROUGH HERE, AND THAT IS THE POINT RATHER THAN TIDINESS.
   * The Default tier reaches it from {@link onHookGate}, one call up; the FULL
   * tier reaches it over the daemon socket (`ipc/acp-verbs.ts`), because its PDP
   * runs in the editor-spawned ACP process, which owns neither the spool nor the
   * connection state a decision record needs. Two constructions of these
   * dependencies would be two chances for one tier to record with a different
   * `decidedOffline`, a different clock, or — as this feature originally shipped
   * — not at all. FR-038's "every permission decision" is only true if there is
   * exactly one place a decision can be recorded.
   */
  recordDecision(decision: PdpDecision, call: { name?: string }): FlushOutcome {
    return flushDecision(decision, call, this.guardrailFlushDeps());
  }

  private guardrailFlushDeps(): FlushDeps {
    return {
      spool: this.spool,
      incidentId: () => this.room?.snapshot.incidentId,
      connected: () => this.connection.connected,
      drain: () => {
        void this.drainSpool();
      },
      ...(this.options.now ? { now: this.options.now } : {}),
      log: (message, error) => this.options.log?.(message, error),
    };
  }

  /**
   * Offer one ALREADY-NORMALIZED capture event to the pipeline (FR-008).
   *
   * The Full tier's counterpart to {@link onHookEvent}: an ACP `session/update`
   * went through no per-host hook adapter — it is host-agnostic by construction
   * — so it arrives already reduced by `acp/capture-tap.ts` to the closed field
   * set `classify.ts` consumes, and is re-validated at the socket boundary
   * before it gets here.
   */
  offerCapture(event: HarnessEvent): boolean {
    return this.capture.offer(event);
  }

  /**
   * FR-043 / US5 AS2 — what is on this machine and at what fidelity (T129).
   *
   * ⚠️ IT NEVER THROWS OUT OF THE VERB TABLE. Discovery reads eight harnesses'
   * worth of paths and one TOML flag on a machine Landfall does not control; an
   * unreadable directory or a permission Edge does not have must degrade to "we
   * could not tell", never to a panel that will not open during an incident. The
   * empty list is honest here for the same reason it was honest before T129
   * landed: it says nothing was found, which is exactly what a failed probe
   * knows.
   */
  /** Self-install §3's one-click CLI install (T086/T087). One per daemon so
   * a second click joins the running install rather than starting another. */
  private readonly cliInstaller = new CliInstaller({
    knownHarnessIds: () => HARNESSES.map((h) => h.id),
    log: (message, error) => this.options.log?.(message, error),
  });

  /** `components` (data-model §7): a fold over the same probes `harnesses`
   * and `hosts` use, plus the bundle's own contents. */
  components(): ComponentStatus[] {
    try {
      return componentStatuses({
        config: () => {
          const summary = this.configSummary();
          const path =
            this.options.bundledConfigPath ??
            (process.resourcesPath ? join(process.resourcesPath, 'edge-config.json') : undefined);
          return { source: summary.source, ...(path && existsSync(path) ? { path } : {}) };
        },
        cli: () => this.cliInstaller.status(resolveOnPath('landfall')),
        harnesses: () => this.discoverHarnesses(),
        buzz: () => detectBuzz(),
        // T093 wires the signed-build updater; an unsigned build has none,
        // and says how it updates instead.
        updater: () => ({ present: false, reason: 'unsigned build: update by downloading the new DMG' }),
      });
    } catch (error) {
      this.options.log?.('components: probe failed', error);
      return [];
    }
  }

  discoverHarnesses(): DiscoveredHarness[] {
    try {
      return discoverHarnesses();
    } catch (error) {
      this.options.log?.('discovery: harness probe failed', error);
      return [];
    }
  }

  /** Memoized for the process's whole lifetime — see `ReadVerbDeps.icons`'s
   * doc comment on why this is the deliberate opposite of `discoverHarnesses`'
   * per-call freshness. A harness updated or installed after this daemon
   * started keeps whatever icon (or lack of one) was true at the first call;
   * that is a real, accepted staleness bound, not an oversight — re-running
   * `sips` on every ~1s poll for artwork that essentially never changes
   * would be the wrong tradeoff in the other direction. */
  private cachedIcons: Record<string, string> | undefined;

  harnessIcons(): Record<string, string> {
    if (!this.cachedIcons) {
      try {
        this.cachedIcons = harnessIcons(HARNESSES.map((h) => h.id));
      } catch (error) {
        this.options.log?.('discovery: icon extraction failed', error);
        this.cachedIcons = {};
      }
    }
    return this.cachedIcons;
  }

  /**
   * Startup order, and every step of it is load-bearing:
   *
   *   1. TAKE THE LOCK FIRST. Everything below assumes sole ownership of this
   *      workspace's socket and database, and the socket server removes a stale
   *      socket file on bind — which is safe ONLY because the lock has already
   *      proven no live daemon owns it.
   *   2. Serve the panel socket.
   *   3. Purge on start (FR-014), then hourly. On start matters more than the
   *      interval does: a laptop closed for ten days runs no timers, and the
   *      wake is the only moment the purge can happen at all.
   */
  async start(): Promise<void> {
    this.lock = acquireInstanceLock(this.options.lockPath ?? lockPathFor(this.options.workspace));

    this.ipc = new IpcServer({
      socketPath: this.socketPath,
      handlers: { ...this.verbs(), ...(this.options.handlers ?? {}) },
      onError: (message, error) => this.options.log?.(message, error),
    });
    await this.ipc.listen();

    this.cliDaemon.start();
    this.runReaper();
    const interval = this.options.reaperIntervalMs ?? REAPER_INTERVAL_MS;
    this.reaper = setInterval(() => this.runReaper(), interval);
    // The reaper must never be the reason a machine stays awake or a process
    // refuses to exit.
    this.reaper.unref?.();

    // Fire-and-forget (T023): if a refresh token already exists in the
    // Keychain from a prior run, silently re-derive orgAccessToken before the
    // panel ever asks — this is what makes FR-003's "remember across
    // restarts" and SC-002's "zero additional sign-in steps" true. Never
    // blocks daemon startup/listen — a slow or failed recovery must not delay
    // FR-042's "daemon running before any incident" requirement, the same
    // reasoning `runReaper()` above is fire-and-forget for.
    void this.recoverOrgSession();
  }

  // ---------------------------------------------------------------------
  // Org session (specs/20260911-153730-org-signin-dashboard, research.md
  // R1/R2/R3/R4/R6/R8; data-model.md §1)
  // ---------------------------------------------------------------------

  /**
   * The bundled `edge-config.json` (T008), read once and cached. Tolerant on
   * purpose: a missing or malformed file reads as "nothing bundled", and the
   * resolvers below then throw their own named error — the same failure a
   * developer build without the file has always produced. A packaged DMG
   * install used to hit exactly that error on its first sign-in click, because
   * nothing in the bundle, the LaunchAgent or the release workflow set the
   * environment (review finding 01, 2026-09-14).
   */
  private bundledConfigCache: { apiBase?: string; webBase?: string; updateFeed?: string } | undefined;

  private bundledConfig(): { apiBase?: string; webBase?: string; updateFeed?: string } {
    if (this.bundledConfigCache) return this.bundledConfigCache;
    const path =
      this.options.bundledConfigPath ??
      (process.resourcesPath ? join(process.resourcesPath, 'edge-config.json') : undefined);
    let parsed: { apiBase?: string; webBase?: string; updateFeed?: string } = {};
    if (path && existsSync(path)) {
      try {
        const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
        parsed = {
          ...(typeof raw.apiBase === 'string' && raw.apiBase ? { apiBase: raw.apiBase } : {}),
          ...(typeof raw.webBase === 'string' && raw.webBase ? { webBase: raw.webBase } : {}),
          ...(typeof raw.updateFeed === 'string' && raw.updateFeed ? { updateFeed: raw.updateFeed } : {}),
        };
      } catch {
        parsed = {};
      }
    }
    this.bundledConfigCache = parsed;
    return parsed;
  }

  /**
   * Which control plane this daemon talks to and where the answer came from
   * (T008). On `status.config` so the panel's Settings page can show the
   * investigator what they are signed into and an operator can tell an MDM
   * override from a developer's environment from the shipped default.
   * `unset` is a real, reportable state — it is what every resolver below
   * throws on — rather than something masked by a localhost default.
   */
  configSummary(): { apiBase?: string; webBase?: string; source: 'options' | 'env' | 'bundled' | 'unset' } {
    const bundled = this.bundledConfig();
    const apiBase = this.options.apiBase || process.env.LANDFALL_API_BASE || bundled.apiBase;
    const webBase = this.options.webBase || process.env.LANDFALL_WEB_BASE || bundled.webBase;
    const source: 'options' | 'env' | 'bundled' | 'unset' =
      this.options.apiBase || this.options.webBase
        ? 'options'
        : process.env.LANDFALL_API_BASE || process.env.LANDFALL_WEB_BASE
          ? 'env'
          : bundled.apiBase || bundled.webBase
            ? 'bundled'
            : 'unset';
    return { ...(apiBase ? { apiBase } : {}), ...(webBase ? { webBase } : {}), source };
  }

  private resolveWebBase(): string {
    const webBase = this.options.webBase || process.env.LANDFALL_WEB_BASE || this.bundledConfig().webBase;
    if (!webBase) {
      throw new Error(
        'Landfall Edge does not know which web app to open for sign-in. Set LANDFALL_WEB_BASE.',
      );
    }
    return webBase;
  }

  private resolveApiBase(): string {
    const apiBase = this.options.apiBase || process.env.LANDFALL_API_BASE || this.bundledConfig().apiBase;
    if (!apiBase) {
      throw new Error('Landfall Edge does not know which control plane to use. Set LANDFALL_API_BASE.');
    }
    return apiBase;
  }

  /** Opens a URL in the user's default browser via `/usr/bin/open` — never a
   * shell, the same `execFile*`-only discipline this daemon uses elsewhere
   * (`mirror/crypto.ts`, `credential-store.ts`). Injectable via
   * `DaemonOptions.openBrowser` for tests and for the panel process, which
   * can hand in `shell.openExternal` instead (`signIn()`'s own
   * `SignInOptions.openBrowser` doc comment names this exact split). */
  private openBrowser(url: string): Promise<void> {
    if (this.options.openBrowser) return Promise.resolve(this.options.openBrowser(url));
    return new Promise((resolve, reject) => {
      execFile('/usr/bin/open', [url], (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  /** The org-scoped `ControlPlaneClient` — built once, reused, and NEVER the
   * room-scoped one `join`/`joinRoom` construct (research.md R4's corrected
   * decision: the two must never share a token closure). */
  private getOrgClient(): ControlPlaneClient {
    this.orgClient ??= new ControlPlaneClient({
      apiBase: this.resolveApiBase(),
      getAccessToken: () => this.orgAccessToken ?? null,
    });
    return this.orgClient;
  }

  /** Reads `email`/`tid` off the access token's own claims WITHOUT verifying
   * the signature — the daemon trusts core-api's response over TLS, the same
   * posture `ControlPlaneClient` already takes for every other response; it
   * never re-verifies a token it did not mint. Fails soft: a decode failure
   * leaves the session usable, just without a cached email yet. */
  private applyOrgAccessToken(accessToken: string, expiresAt?: string): void {
    this.orgAccessToken = accessToken;
    this.orgExpiresAt = expiresAt;
    this.orgRefreshFailing = false;
    try {
      const payloadB64 = accessToken.split('.')[1];
      if (payloadB64) {
        const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
          email?: string;
          sub?: string;
        };
        if (payload.email) this.orgEmail = payload.email;
        if (typeof payload.sub === 'string' && payload.sub) this.orgSubject = payload.sub;
      }
    } catch {
      // Fail soft — see doc comment.
    }
  }

  /**
   * `org.signIn` (T017): the existing, previously-unwired `signIn()` browser
   * handoff (research.md R1), storing the resulting refresh token via
   * `credentialStore` (R3) and setting `orgAccessToken` — never
   * `accessToken`, the incident-session field.
   *
   * Org resolution policy for v1, recorded here rather than left implicit: a
   * user belonging to exactly one organization has that org activated
   * automatically (unambiguous regardless of the session's own `tid` pin). A
   * user belonging to more than one has `orgSlug`/`orgName` left unset —
   * `org.session` reports `signedIn: true` with no active org, and the panel
   * is expected to prompt an explicit `org.switch` (FR-006a: never a silently
   * guessed org).
   */
  private async orgSignIn(): Promise<void> {
    const session: EdgeSession = await signIn({
      webBase: this.resolveWebBase(),
      apiBase: this.resolveApiBase(),
      openBrowser: (url) => this.openBrowser(url),
    });
    this.applyOrgAccessToken(session.accessToken, session.expiresAt);
    if (session.refreshToken) {
      try {
        this.credentialStore.write(session.refreshToken);
      } catch (error) {
        // Fail soft (R3's own posture): sign-in still succeeds for THIS
        // session even if the Keychain write fails — the user simply has to
        // sign in again after a restart, which is a real but recoverable
        // degradation, not a reason to fail an otherwise-successful sign-in.
        this.options.log?.('org session: could not persist the refresh token', error);
      }
    }
    await this.resolveSingleOrg();
    this.scheduleOrgRefresh();
  }

  /** See `orgSignIn`'s doc comment for the policy this implements. */
  private async resolveSingleOrg(): Promise<void> {
    try {
      const orgs = await this.getOrgClient().listMyOrganizations();
      if (orgs.length === 1) {
        this.orgSlug = orgs[0].slug;
        this.orgName = orgs[0].name;
        this.orgRole = orgs[0].role;
      }
    } catch (error) {
      // Sign-in itself still succeeded; org resolution can be retried by the
      // panel via `org.list`/`org.switch`. Never throw out of sign-in for a
      // failure in this best-effort follow-up call.
      this.options.log?.('org session: could not resolve the active organization', error);
    }
  }

  /** `org.signOut` (T019, FR-007): revokes the refresh chain server-side,
   * deletes the Keychain entry, clears every in-memory org field — and
   * touches NOTHING about the incident session (`accessToken`, `room`). */
  private async orgSignOut(): Promise<void> {
    const refreshToken = this.safeReadRefreshToken();
    if (this.orgRefreshTimer) {
      clearTimeout(this.orgRefreshTimer);
      this.orgRefreshTimer = undefined;
    }
    if (refreshToken) {
      try {
        await this.getOrgClient().logoutOrgSession(refreshToken);
      } catch (error) {
        // Best-effort — local sign-out proceeds regardless (FR-007 must not
        // hang or fail because the network is down at the moment of sign-out).
        this.options.log?.('org session: sign-out could not reach the control plane', error);
      }
    }
    this.credentialStore.delete();
    this.orgAccessToken = undefined;
    this.orgEmail = undefined;
    this.orgSlug = undefined;
    this.orgName = undefined;
    this.orgRole = undefined;
    this.orgExpiresAt = undefined;
    this.orgRefreshFailing = false;
  }

  /**
   * `org.switch` (T020, FR-006a): all three of `SwitchOrganizationService
   * .switchTo()`'s outcomes (research.md R6, corrected during senior review):
   * an in-place re-mint (new refresh chain — swap the Keychain token), a
   * `startUrl` (run a FRESH `signIn()` cycle rather than resuming the poll,
   * then verify the returned org matches what was requested), or neither
   * present (no sign-in path available — a terminal, surfaced failure).
   */
  private async orgSwitch(slug: string): Promise<{ outcome: 'accepted' } | { outcome: 'rejected-locally'; reason: string }> {
    let result;
    try {
      result = await this.getOrgClient().switchOrganization(slug);
    } catch (error) {
      const reason =
        error instanceof ControlPlaneHttpError
          ? `the control plane refused the switch (${error.status})`
          : error instanceof ControlPlaneUnreachableError
            ? 'the control plane could not be reached'
            : 'the switch could not be completed';
      return { outcome: 'rejected-locally', reason };
    }

    if (result.accessToken) {
      // In-place re-mint.
      this.applyOrgAccessToken(result.accessToken, result.expiresAt);
      if (result.refreshToken) {
        try {
          this.credentialStore.write(result.refreshToken);
        } catch (error) {
          this.options.log?.('org session: could not persist the switched refresh token', error);
        }
      }
      await this.resolveSingleOrgOrPin(slug);
      this.scheduleOrgRefresh();
      return { outcome: 'accepted' };
    }

    if (result.startUrl) {
      // A fresh browser-handoff, not a resumed poll — see research.md R6 for
      // why resuming `/auth/cli-handoff/poll` against `startUrl` cannot work.
      try {
        const session = await signIn({
          webBase: this.resolveWebBase(),
          apiBase: this.resolveApiBase(),
          openBrowser: (url) => this.openBrowser(url),
        });
        this.applyOrgAccessToken(session.accessToken, session.expiresAt);
        if (session.refreshToken) {
          try {
            this.credentialStore.write(session.refreshToken);
          } catch (error) {
            this.options.log?.('org session: could not persist the refresh token', error);
          }
        }
        const orgs = await this.getOrgClient().listMyOrganizations();
        const match = orgs.find((o) => o.slug === slug);
        if (match) {
          this.orgSlug = match.slug;
          this.orgName = match.name;
          this.orgRole = match.role;
          this.scheduleOrgRefresh();
          return { outcome: 'accepted' };
        }
        // The browser's own session was still pinned elsewhere — a real,
        // disclosed limitation of the underlying design (research.md R6),
        // surfaced rather than silently activating the wrong org.
        return {
          outcome: 'rejected-locally',
          reason: `your browser is still signed in to a different organization — switch it to the organization you want, then try again`,
        };
      } catch (error) {
        const reason =
          error instanceof SignInTimeoutError
            ? 'sign-in was not completed in time'
            : error instanceof SignInAbortedError
              ? 'sign-in was cancelled'
              : 'sign-in could not be completed';
        return { outcome: 'rejected-locally', reason };
      }
    }

    // Neither present — SwitchOrganizationService's third outcome: no
    // sign-in path is available for that organization from here.
    return { outcome: 'rejected-locally', reason: 'sign-in is not available for that organization' };
  }

  /** Called after a successful in-place org switch — the target org is
   * already known (the caller asked for it), so this pins it directly rather
   * than re-running `resolveSingleOrg`'s single-org inference. */
  private async resolveSingleOrgOrPin(slug: string): Promise<void> {
    try {
      const orgs = await this.getOrgClient().listMyOrganizations();
      const match = orgs.find((o) => o.slug === slug);
      if (match) {
        this.orgSlug = match.slug;
        this.orgName = match.name;
        this.orgRole = match.role;
      }
    } catch (error) {
      this.options.log?.('org session: could not confirm the switched organization', error);
    }
  }

  private safeReadRefreshToken(): string | undefined {
    try {
      return this.credentialStore.read();
    } catch (error) {
      this.options.log?.('org session: could not read the stored refresh token', error);
      return undefined;
    }
  }

  /**
   * T022: the background refresh timer. Fires well before `orgAccessToken`'s
   * 1-hour expiry (`SessionIssuer.signSession`'s TTL); on failure, transitions
   * the session to signed-out (FR-011, R8) rather than continuing to serve a
   * stale token. `unref()`'d, same reasoning as the reaper's own timer — a
   * background refresh must never be the reason the process stays alive.
   */
  private scheduleOrgRefresh(delayMs?: number): void {
    const delay = delayMs ?? this.options.orgRefreshIntervalMs ?? 45 * 60 * 1000;
    if (this.orgRefreshTimer) clearTimeout(this.orgRefreshTimer);
    this.orgRefreshTimer = setTimeout(() => {
      void this.runOrgRefresh();
    }, delay);
    this.orgRefreshTimer.unref?.();
  }

  private async runOrgRefresh(): Promise<void> {
    const refreshToken = this.safeReadRefreshToken();
    if (!refreshToken) return; // Signed out from under the timer — nothing to do.
    try {
      const result = await this.getOrgClient().refreshOrgSession(refreshToken);
      this.applyOrgAccessToken(result.accessToken, result.expiresAt);
      try {
        this.credentialStore.write(result.refreshToken);
      } catch (error) {
        this.options.log?.('org session: could not persist the refreshed token', error);
      }
      this.scheduleOrgRefresh();
    } catch (error) {
      // FR-011/R8: a failed refresh is a distinguishable, surfaced state —
      // never a silent continuation of stale data. The daemon does NOT clear
      // orgAccessToken here (a transient network blip must not sign the user
      // out); it marks the failure so `org.session` can tell the panel
      // "expiring soon, reconnect" rather than reporting a healthy session.
      this.orgRefreshFailing = true;
      this.options.log?.('org session: background refresh failed', error);
      // Retry sooner than the normal cadence — the access token is still
      // valid for a while yet, and a transient failure often clears quickly.
      this.scheduleOrgRefresh(this.options.orgRefreshRetryIntervalMs ?? 2 * 60 * 1000);
    }
  }

  /**
   * ONE refresh for `api.request`'s 401 path (transport-seam §2 rule 4):
   * resolves `true` when a new access token is in place and the call should
   * be retried. Concurrent callers share the in-flight attempt.
   */
  private refreshOrgSessionOnce(): Promise<boolean> {
    if (!this.orgRefreshInFlight) {
      const before = this.orgAccessToken;
      this.orgRefreshInFlight = this.runOrgRefresh()
        .then(() => this.orgAccessToken !== undefined && this.orgAccessToken !== before)
        .finally(() => {
          this.orgRefreshInFlight = undefined;
        });
    }
    return this.orgRefreshInFlight;
  }

  /** `status.viewer` (transport-seam §5): the subject of the held session. */
  private viewer(): { humanActorId: string | null; source: 'org' | 'incident' | null } {
    if (this.orgAccessToken) return { humanActorId: this.orgSubject ?? null, source: 'org' };
    if (this.room && this.accessToken) return { humanActorId: this.incidentHumanActorId ?? null, source: 'incident' };
    return { humanActorId: null, source: null };
  }

  /** T023: startup recovery — see `start()`'s call site. */
  private async recoverOrgSession(): Promise<void> {
    const refreshToken = this.safeReadRefreshToken();
    if (!refreshToken) return; // Normal signed-out state — nothing to recover.
    await this.runOrgRefresh();
    if (this.orgAccessToken) await this.resolveSingleOrg();
  }

  /** `org.session` (T018): the ONLY shape the panel ever sees — never a token.
   * `expiresAt` is surfaced (data-model.md §1) for a future Settings screen
   * to show the session's own expiry — `expiresSoon` (driven by
   * `orgRefreshFailing`, not by comparing `expiresAt` to now) is what the
   * panel actually gates its warning on, since a refresh failure is the
   * signal that matters, not the raw TTL countdown. */
  private orgSessionSummary(): {
    signedIn: boolean;
    email?: string;
    orgName?: string;
    orgSlug?: string;
    role?: string;
    expiresAt?: string;
    expiresSoon?: boolean;
  } {
    if (!this.orgAccessToken) return { signedIn: false };
    return {
      signedIn: true,
      ...(this.orgEmail ? { email: this.orgEmail } : {}),
      ...(this.orgName ? { orgName: this.orgName } : {}),
      ...(this.orgSlug ? { orgSlug: this.orgSlug } : {}),
      ...(this.orgRole ? { role: this.orgRole } : {}),
      ...(this.orgExpiresAt ? { expiresAt: this.orgExpiresAt } : {}),
      ...(this.orgRefreshFailing ? { expiresSoon: true } : {}),
    };
  }

  /**
   * `org.dashboard` (T038, US2, FR-004/FR-010). Composes three independent
   * sub-fetches — one slow/unreachable one must never block the others.
   * Each is wrapped in its OWN `AgedOrg<T>` so "empty but fresh" (FR-004's
   * honest empty state) stays structurally distinct from "stale" — a caller
   * cannot tell the two apart from a bare array either way, which is exactly
   * why the envelope exists at all.
   *
   * No active org (FR-006a's "explicit switch" case) is a fresh, empty
   * dashboard for all three — never a network call that would only fail with
   * "no org" dressed up as unreachability.
   */
  private async orgDashboard(): Promise<{
    incidents: { value: IncidentSummary[]; fetchedAt: string; freshnessMs: number; stale: boolean };
    postmortems: { value: PostmortemSummary[]; fetchedAt: string; freshnessMs: number; stale: boolean };
    members: { value: MemberSummary[]; fetchedAt: string; freshnessMs: number; stale: boolean };
  }> {
    const empty = <T>(): { value: T[]; fetchedAt: string; freshnessMs: number; stale: boolean } => ({
      value: [],
      fetchedAt: new Date().toISOString(),
      freshnessMs: 0,
      stale: false,
    });
    if (!this.orgSlug) {
      return { incidents: empty(), postmortems: empty(), members: empty() };
    }
    const slug = this.orgSlug;
    const nowMs = (this.options.now?.() ?? new Date()).getTime();
    const minInterval = this.options.orgDashboardMinIntervalMs ?? 10_000;
    const last = this.orgDashboardLast;
    if (last && last.slug === slug && nowMs - last.at < minInterval) {
      const age = nowMs - last.at;
      const aged = <T extends { freshnessMs: number }>(sub: T): T => ({ ...sub, freshnessMs: sub.freshnessMs + age });
      return { incidents: aged(last.value.incidents), postmortems: aged(last.value.postmortems), members: aged(last.value.members) };
    }
    const fetchSub = async <T>(
      fn: () => Promise<T[]>,
      cacheKey: keyof typeof this.orgDashboardCache,
    ): Promise<{ value: T[]; fetchedAt: string; freshnessMs: number; stale: boolean }> => {
      const fetchedAt = new Date().toISOString();
      try {
        const value = await fn();
        (this.orgDashboardCache[cacheKey] as T[]) = value;
        return { value, fetchedAt, freshnessMs: 0, stale: false };
      } catch (error) {
        this.options.log?.('org.dashboard: a sub-fetch failed', error);
        // FR-010: the last successfully fetched value, not an empty array —
        // see `orgDashboardCache`'s own doc comment.
        return { value: this.orgDashboardCache[cacheKey] as T[], fetchedAt, freshnessMs: 0, stale: true };
      }
    };
    const [incidents, postmortems, members] = await Promise.all([
      fetchSub(() => this.getOrgClient().listOrgIncidents(slug), 'incidents'),
      fetchSub(() => this.getOrgClient().listOrgPostmortems(slug), 'postmortems'),
      fetchSub(() => this.getOrgClient().listOrgMembers(slug), 'members'),
    ]);
    const value = { incidents, postmortems, members };
    this.orgDashboardLast = { at: nowMs, slug, value };
    return value;
  }

  /**
   * FR-014's purge over BOTH stores (T071/T072), with its result surfaced rather
   * than swallowed: FR-010 requires the participant be told how many unpublished
   * entries were dropped and what window they covered, and a purge that logged
   * nothing could not.
   */
  runReaper(): void {
    try {
      const report = runRetentionPass({
        store: this.store,
        spool: this.spool,
        // Only the room this daemon is attached to. A sweep over every file in
        // the spool directory would be a second, drifting source of truth about
        // which incidents exist.
        incidentIds: () => (this.room ? [this.room.snapshot.incidentId] : []),
        ...(this.options.now ? { now: this.options.now } : {}),
        log: (message, error) => this.options.log?.(message, error),
      });

      const dropped = report.spools.reduce((n, s) => n + s.unpublishedDropped, 0);
      if (dropped > 0 && report.message) {
        const windows = report.spools.filter((s) => s.unpublishedDropped > 0);
        this.lastRetention = {
          unpublishedDropped: dropped,
          ...(windows[0]?.oldestDroppedAt ? { oldestDroppedAt: windows[0].oldestDroppedAt } : {}),
          ...(windows.at(-1)?.newestDroppedAt ? { newestDroppedAt: windows.at(-1)!.newestDroppedAt! } : {}),
          message: report.message,
        };
      }
    } catch (error) {
      // A failed purge must not take the daemon down: the investigator's
      // harness depends on this process, and FR-040 is unconditional.
      this.options.log?.('retention: purge failed', error);
    }
  }

  /**
   * Feed one raw harness hook delivery into the capture pipeline (FR-008).
   *
   * ⚠️ SYNCHRONOUS, NON-THROWING, AND IT RETURNS IMMEDIATELY. This is called on
   * the investigator's harness's own path, and FR-013 is unconditional: if
   * capture cannot keep up, capture is dropped, never the investigator's turn.
   * Returns how many normalized events were accepted, which is 0 for an event
   * this host does not treat as post-execution and 0 when the channel is full —
   * both counted, neither an error.
   */
  onHookEvent(host: string, event: string, payload: unknown): number {
    let accepted = 0;
    for (const normalized of normalizeHookEvent(host, event, payload)) {
      if (this.capture.offer(normalized)) accepted += 1;
    }
    return accepted;
  }

  /**
   * FR-044's journal, lazily opened.
   *
   * Lazy because most daemons never write to anybody's configuration: the
   * journal file is created by its first append, and constructing it eagerly
   * would put a Landfall file in `~/Library/Application Support/` on every
   * machine that merely ran the daemon. The mirror is passed as the PROJECTION
   * sink only — `change-journal.ts`'s header records that reversal never reads
   * it.
   */
  private journalHandle?: ChangeJournal;

  private journal(): ChangeJournal {
    if (!this.journalHandle) {
      this.journalHandle = new ChangeJournal({
        ...(this.options.journalPath ? { path: this.options.journalPath } : {}),
        edgeVersion: this.version,
        store: this.store,
        ...(this.options.now ? { now: this.options.now } : {}),
      });
    }
    return this.journalHandle;
  }

  /** The directory whose `.claude/settings.json` an attach writes to. The same
   * directory `workspaceKey()` hashes into this daemon's socket path, so the
   * hook it installs points back at the daemon that installed it. */
  private get workspaceDir(): string {
    return resolve(this.options.workspaceDir ?? process.cwd());
  }

  /**
   * Where the bundled capture bridge is.
   *
   * ⚠️ CANDIDATES, NOT ONE CONSTANT, AND ONLY `.js` ONES. `electron-vite` gives
   * the `daemon` and `hook-bridge` entries the same `outDir`, so in a built app
   * the bridge is this file's own sibling; a source checkout running the daemon
   * through ts-jest has no built bridge beside it but usually has one under
   * `dist/main/`. Same shape as `loadSocketIoFactory`'s candidate list above and
   * `panel/main.ts`'s, for the same source-vs-build layout reason.
   *
   * ⚠️ AND IT REFUSES RATHER THAN NAMING A `.ts`. A hook command pointing at
   * TypeScript is a command that fails inside somebody's harness on every tool
   * call. If no built bridge exists, attach reports that — an honest refusal is
   * the only outcome here that does not break the thing it was trying to
   * instrument.
   */
  private hookBridgeScript(): string | undefined {
    if (this.options.hookBridgeScript) return this.options.hookBridgeScript;
    const candidates = [
      join(__dirname, 'hook-bridge.js'),
      join(__dirname, 'capture', 'hook-bridge.js'),
      join(__dirname, '..', '..', 'dist', 'main', 'hook-bridge.js'),
    ];
    return candidates.find((candidate) => existsSync(candidate));
  }

  /**
   * FR-008/FR-033/FR-037 — the Default tier's REAL attach
   * (`harness/install-hooks.ts`).
   *
   * ⚠️ IT WRITES BOTH HOOKS: the `PostToolUse` capture entry and the `PreToolUse`
   * guardrail gate. Attaching used to write only the first, which is what made
   * FR-037's Default-tier claim untrue — the PDP was fully built, the picker and
   * the panel both said guardrails at this tier "really do block", and nothing
   * was ever consulted before a tool ran.
   *
   * ⚠️ IT DOES NOT MOVE `this.attach`, AND THAT IS THE HONEST ANSWER RATHER THAN
   * AN OVERSIGHT. `AttachStateMachine.attached()` takes an
   * `AdapterCapabilityRecord` — the capabilities an ACP adapter advertised in its
   * `initialize` response — and a hook-based attach has no adapter and no
   * handshake to measure. Claiming `default` here would put `DeliverySurface` on
   * a tier whose inbound transport does not exist yet, and every delivery would
   * then be downgraded silently, which is exactly the invisible failure the
   * downgrade records exist to prevent. Capture flows, the gate gates, and the
   * tier stays measured.
   */
  attachHarness(harnessId: string): HarnessAttachResult {
    if (harnessId !== 'claude-code') {
      return { outcome: 'failed', detail: `Landfall Edge cannot attach to ${harnessId} yet` };
    }
    const bridgeScript = this.hookBridgeScript();
    if (!bridgeScript) {
      // ⚠️ REFUSED, NOT PARTIALLY ATTACHED. Both hooks run the same bundled
      // bridge, so without it the gate would be a registered command that cannot
      // execute — a guardrail the panel would report as `blocking` and that
      // Claude Code would abandon on every tool call.
      return {
        outcome: 'failed',
        detail:
          "Landfall Edge's hook bridge is not built, so the hooks it would install could not run",
      };
    }
    try {
      const result = installClaudeCodeHooks({
        settingsPath: claudeCodeSettingsPath(this.workspaceDir),
        bridgeScript,
        interpreter: this.options.hookInterpreter ?? process.execPath,
        socketPath: this.socketPath,
        host: 'claude-code',
        journal: this.journal(),
      });
      if (result.action === 'conflict') {
        return { outcome: 'failed', detail: result.detail ?? `${result.settingsPath} could not be written` };
      }
      for (const entry of result.entries) {
        this.options.log?.(
          `attach: ${entry.action} ${entry.role} hook (${entry.event}) in ${result.settingsPath} — ${entry.command}`,
        );
      }
      // ⚠️ A HALF-INSTALL IS A FAILED ATTACH, NOT AN ATTACHED ONE. The installer
      // writes the gate first and stops on the first failure, so this can only
      // be reached with both entries present — but asserting it here is what
      // stops a later edit to the installer from quietly reintroducing "capture
      // is on, the guardrail is not, and the panel says it is".
      if (!entryFor(result, 'gate') || !entryFor(result, 'capture')) {
        return {
          outcome: 'failed',
          detail: 'Landfall Edge could not register both of its hooks, so it did not claim to be attached',
        };
      }
      return {
        outcome: result.action === 'already-installed' ? 'already-attached' : 'attached',
        detail: result.settingsPath,
      };
    } catch (error) {
      // Never thrown out of the verb table: a failed attach is a report, not a
      // dead daemon (`discoverHarnesses` above takes the same position).
      this.options.log?.('attach: could not write the harness hook', error);
      return { outcome: 'failed', detail: 'the harness configuration could not be written' };
    }
  }

  /** The reverse, through the uninstaller's own reversal. */
  detachHarness(harnessId: string): HarnessDetachResult {
    if (harnessId !== 'claude-code') {
      return { outcome: 'failed', detail: `Landfall Edge cannot detach from ${harnessId} yet` };
    }
    try {
      const result = uninstallClaudeCodeHooks({
        settingsPath: claudeCodeSettingsPath(this.workspaceDir),
        journal: this.journal(),
      });
      if (result.action === 'left-in-place') {
        return { outcome: 'failed', detail: result.detail ?? 'the hook entry was left in place' };
      }
      this.options.log?.(`detach: ${result.action} ${result.settingsPath} (${result.removed} removed)`);
      return { outcome: result.action === 'removed' ? 'detached' : 'not-installed' };
    } catch (error) {
      this.options.log?.('detach: could not remove the harness hook', error);
      return { outcome: 'failed', detail: 'the harness configuration could not be written' };
    }
  }

  /**
   * Attach through Buzz Desktop (feature 20260905-104436, T037; FR-006).
   *
   * ⚠️ THREE STEPS, AND NONE OF THEM WRITES INTO BUZZ. (1) `buzz agents
   * draft-create` opens Desktop's create-agent form prefilled with the pack's
   * persona; the OWNER saves it. (2) The two values that form cannot be
   * prefilled with — the agent command and its args — are handed back for the
   * owner to paste. (3) A read-only poll of Desktop's agent file waits for an
   * entry whose command names `landfall-edge`, then records the attachment in
   * the mirror. Nothing is journaled because nothing Landfall-owned was written
   * into a third party's file (FR-036 by construction).
   */
  /**
   * Attach through Buzz Desktop in ONE owner action (specs/20260914-090029-
   * edge-desktop-parity, T096; contracts/buzz-one-action.md §2).
   *
   * Edge writes its own import snapshot (no identity in it), reveals it in
   * Finder, brings Buzz to the front and polls, read-only, for the agent the
   * owner imports. No channel is asked for: the owner picks one in Buzz. No
   * `draft-create`: the real CLI refuses it without a key Edge does not hold.
   */
  async attachHost(hostId: string, input: { channelId?: string }): Promise<HostAttachResult> {
    if (hostId !== BUZZ_HOST_ID) {
      return { outcome: 'failed', detail: `Landfall Edge cannot attach through ${hostId}` };
    }
    const detection = detectBuzz();
    if (!detection.installed) {
      return {
        outcome: 'failed',
        detail:
          detection.reason === 'cli-failed'
            ? `Buzz Desktop is installed but its buzz command did not run: ${detection.detail ?? 'unknown error'}`
            : 'Buzz Desktop is not installed. Get it from Buzz (https://buzz.app)',
      };
    }

    // Already imported on a previous attempt? Then there is nothing to write.
    const already = readManagedAgents().find(runsLandfallEdge);
    if (already) {
      this.recordHostAttachment(hostId, input.channelId ?? '', already.pubkey, already.displayName);
      return { outcome: 'verified' };
    }

    const paste = buzzPasteValues();
    const snapshotPath = writeBuzzSnapshot({
      agentCommand: paste.agentCommand,
      agentArgs: paste.agentArgs,
      systemPrompt: BUZZ_PERSONA_PROMPT,
      displayName: BUZZ_PERSONA_DISPLAY_NAME,
      personaSourceVersion: BUZZ_PERSONA_SOURCE_VERSION,
    });
    this.openExternal(['-R', snapshotPath]);
    this.openExternal(['-a', 'Buzz']);
    this.startHostAttachPoll(hostId, input.channelId ?? '');
    this.hostAttachPoll!.snapshotPath = snapshotPath;
    return { outcome: 'pending', instruction: BUZZ_IMPORT_INSTRUCTION, snapshotPath, nextStep: 'import-in-buzz' };
  }

  /** `open` on macOS, detached; the test seam records instead. */
  private openExternal(argv: string[]): void {
    if (this.options.openExternal) {
      this.options.openExternal(argv);
      return;
    }
    try {
      const child = spawn('open', argv, { stdio: 'ignore', detached: true });
      child.on('error', (error) => this.options.log?.(`attach: open ${argv[0] ?? ''} failed`, error));
      child.unref();
    } catch (error) {
      this.options.log?.('attach: open failed', error);
    }
  }

  private startHostAttachPoll(hostId: string, channelId: string): void {
    this.stopHostAttachPoll();
    const startedAt = Date.now();
    const timer = setInterval(() => {
      try {
        const agent = readManagedAgents().find(runsLandfallEdge);
        if (agent) {
          this.recordHostAttachment(hostId, channelId, agent.pubkey, agent.displayName);
          this.stopHostAttachPoll();
          return;
        }
        if (Date.now() - startedAt > HOST_ATTACH_POLL_TIMEOUT_MS) {
          this.options.log?.('attach: the Buzz agent was not imported within the poll window; the snapshot and the instruction still apply');
          this.stopHostAttachPoll();
        }
      } catch (error) {
        this.options.log?.('attach: the Buzz poll failed', error);
      }
    }, HOST_ATTACH_POLL_MS);
    timer.unref?.();
    this.hostAttachPoll = { hostId, channelId, timer, startedAt };
  }

  private stopHostAttachPoll(): void {
    if (!this.hostAttachPoll) return;
    clearInterval(this.hostAttachPoll.timer);
    this.hostAttachPoll = undefined;
  }

  private recordHostAttachment(hostId: string, channelId: string, agentPubkey: string, displayName: string): void {
    const now = (this.options.now?.() ?? new Date()).toISOString();
    this.store.recordAttachHost({
      hostId,
      agentPubkey,
      channelId,
      displayName: displayName || BUZZ_PERSONA_DISPLAY_NAME,
      createdAt: this.store.attachHostFor(hostId)?.createdAt ?? now,
      verifiedAt: now,
    });
    this.options.log?.(`attach: ${hostId} agent ${agentPubkey.slice(0, 8)}… runs landfall-edge; attachment verified`);
  }

  /** The reverse: the record goes, the OWNER archives the agent (FR-010). */
  detachHost(hostId: string): HostDetachResult {
    if (hostId !== BUZZ_HOST_ID) return { outcome: 'failed', detail: `Landfall Edge cannot detach from ${hostId}` };
    this.stopHostAttachPoll();
    const row = this.store.attachHostFor(hostId);
    if (!row) return { outcome: 'not-attached' };
    this.store.removeAttachHost(hostId);
    return { outcome: 'detached', ownerStep: buzzArchiveStep(row.agentPubkey) };
  }

  /** The `hosts` read verb's payload: each host, its presence, and this
   * machine's attachment through it. A local read, like `harnesses`. */
  hostsForPanel(): AttachHostStatus[] {
    return discoverHosts().map((host) => {
      const row = this.store.attachHostFor(host.id);
      const pending = this.hostAttachPoll?.hostId === host.id;
      const attachment = row
        ? {
            state: 'verified' as const,
            ...(row.channelId ? { channelId: row.channelId } : {}),
            agentPubkey: row.agentPubkey,
            displayName: row.displayName,
            ...(row.verifiedAt ? { verifiedAt: row.verifiedAt } : {}),
          }
        : pending
          ? { state: 'pending' as const, ...(this.hostAttachPoll!.channelId ? { channelId: this.hostAttachPoll!.channelId } : {}) }
          : undefined;
      return {
        hostId: host.id,
        displayName: host.id === BUZZ_HOST_ID ? BUZZ_DISPLAY_NAME : host.displayName,
        installed: host.installed,
        ...(host.reason ? { reason: host.reason } : {}),
        ...(attachment ? { attachment } : {}),
        // buzz-one-action §2: while pending, the sentence and the file, so a
        // panel reopened mid-flow shows the same thing the ack did.
        ...(pending
          ? {
              instruction: BUZZ_IMPORT_INSTRUCTION,
              ...(this.hostAttachPoll!.snapshotPath ? { snapshotPath: this.hostAttachPoll!.snapshotPath } : {}),
            }
          : {}),
      };
    });
  }

  /** FR-012 / US2 AS4: queue a deliberately-proposed finding. Enqueued, not
   * posted — a finding written during a partition is exactly the case FR-010
   * exists for. */
  proposeFinding(input: Omit<ProposeFindingInput, 'incidentId'> & { incidentId?: string }): ProposeFindingResult {
    const incidentId = input.incidentId ?? this.room?.snapshot.incidentId;
    if (!incidentId) {
      return {
        outcome: 'refused',
        reason: 'spool-full',
        detail: 'not attached to an incident yet — join a war room before proposing a finding',
      };
    }
    const result = proposeFinding(this.spool, { ...input, incidentId });
    if (result.outcome === 'accepted') void this.drainSpool();
    return result;
  }

  /** Publish whatever is queued, if there is a room to publish it to. Safe to
   * call at any time: offline, it fails the entries back to `queued` and the
   * next reconnect retries them. */
  async drainSpool(): Promise<void> {
    const room = this.room;
    if (!room) return;
    try {
      await this.ensureAgentInstance();
      // No instance id means the `edge/join` above has not succeeded yet — the
      // laptop is offline, or the session expired. Nothing is lost by waiting:
      // the entries stay `queued` and the next connect drains them. Publishing
      // without one would be refused server-side anyway, and would burn an
      // `attempts` increment on every queued entry to learn that.
      if (!this.agentInstanceId) return;
      await room.publisher.drain();
    } catch (error) {
      this.options.log?.('spool: drain failed', error);
    }
  }

  /**
   * Make sure this daemon has a server-issued `agentInstanceId`.
   *
   * Lazy and retried rather than required at join, because FR-004 says joining
   * with no connectivity yields last-known state rather than an error — so the
   * registration that needs the network cannot be a precondition for attaching
   * to a room. It is a precondition for PUBLISHING, which is a different thing
   * and is exactly what the spool exists to defer.
   *
   * ⚠️ CONCURRENT CALLERS SHARE ONE REGISTRATION. `attachRoom` fires
   * `drainSpool()` and `refreshGuardrails()` without awaiting either, and both
   * need an instance id — so without the in-flight latch below both would see an
   * empty `agentInstanceId`, both would `edge/join`, and the room would gain two
   * participants (two `edge.participant.joined` events, two minted
   * `SignalsProxyGrant`s) for one daemon, with only the second id retained and
   * the first left live until the incident resolves. The latch clears itself on
   * settle, so a failed registration is still retried by the next caller.
   */
  private ensureAgentInstance(): Promise<void> {
    if (!this.room || this.agentInstanceId) return Promise.resolve();
    this.agentInstanceInFlight ??= this.registerAgentInstance().finally(() => {
      this.agentInstanceInFlight = undefined;
    });
    return this.agentInstanceInFlight;
  }

  private async registerAgentInstance(): Promise<void> {
    const room = this.room;
    if (!room) return;
    try {
      const joined = await room.client.joinAsEdgeAgent(
        room.slug,
        room.snapshot.incidentId,
        this.options.edgeAgentLabel ?? 'Landfall Edge',
      );
      this.agentInstanceId = joined.agentInstanceId;
    } catch (error) {
      this.options.log?.('edge: could not register as an edge agent yet', error);
    }
  }

  /**
   * The daemon's own verb table: two lifecycle verbs, five reads (T050) served
   * from the local mirror, and eight writes (T112) enqueued onto the outbound
   * spool.
   *
   * Built here rather than in `start()` so they close over `this` and pick up a
   * room joined LATER — the daemon starts before any incident exists, which is
   * FR-042's whole point, and verbs rebuilt at join time would have left the
   * panel talking to a stale handler table.
   */
  private verbs(): Record<string, VerbHandler> {
    return {
      /**
       * `join` — redeem the pasted `/j/<code>` and start following the room
       * (T054). THE DAEMON REDEEMS, not the panel: the panel holds no
       * credential and this verb hands none back (`protocol.ts`'s
       * `LIFECYCLE_VERBS` and `FORBIDDEN_VERBS`).
       */
      join: async (params: Record<string, unknown>) => {
        const code = typeof params.code === 'string' ? params.code : '';
        if (!code) throw new Error('a join code is required');
        // The daemon decides which control plane, never the caller (T008): a
        // `params.apiBase` used to be honoured here, which let any local
        // process that could reach the socket point the join at a host of its
        // choosing. `resolveApiBase()` is named rather than defaulted to
        // localhost, for the reason `libs/warroom-ui`'s `warRoomHost()` throws
        // instead of defaulting: a host that boots and quietly talks to
        // nothing surfaces as an empty war room during an incident.
        const apiBase = this.resolveApiBase();
        const client = new ControlPlaneClient({
          apiBase,
          // No token: `/j/:code/redeem` is unauthenticated by the shipped
          // design — the single-use ticket IS the credential.
          getAccessToken: () => null,
        });
        const grant = await client.redeemShortLink(
          code,
          typeof params.guestDisplayName === 'string' ? params.guestDisplayName : undefined,
        );
        // The guest's SUBJECT for `status.viewer` — the same string the
        // room's participant rows carry, never the token.
        this.incidentHumanActorId = grant.humanActorId;
        await this.joinRoom({
          apiBase,
          slug: grant.slug,
          incidentId: grant.incidentId,
          accessToken: grant.token,
          ...(this.options.realtimeUrl ? { realtimeUrl: this.options.realtimeUrl } : {}),
        });
        return {
          slug: grant.slug,
          incidentId: grant.incidentId,
          ...(grant.displayName ? { displayName: grant.displayName } : {}),
          kind: grant.kind,
        };
      },

      /** `leave` — stop following. The mirror stays; see {@link leaveRoom}. */
      leave: () => {
        this.leaveRoom();
        return { ok: true };
      },

      ...createReadVerbs({
        store: this.store,
        room: () => this.room?.snapshot,
        daemon: () => ({ version: this.version, startedAt: this.startedAt, pid: process.pid }),
        controlPlane: () => this.connection,
        config: () => this.configSummary(),
        viewer: () => this.viewer(),
        cliRooms: () => this.cliDaemon.current,
        displayIdFor: (incidentId) => {
          const row = this.orgDashboardCache.incidents.find((i) => i.incidentId === incidentId);
          if (!row) return undefined;
          const name = (this.orgName ?? '').replace(/\s+/g, ' ').trim() || 'Incident';
          return `${name} ${row.number}`;
        },
        live: {
          waiters: this.roomWaiters,
          voice: this.voiceRing,
          presenceGeneration: (incidentId) => this.presenceGenerations.get(incidentId) ?? 0,
        },
        // T170/T171: `attach` and `guardrail` are now REAL, and each still
        // reports the honest value rather than an optimistic one. `attach` is
        // the state machine's own tier — `detached` when nothing is attached,
        // which is a working state for the investigator. `guardrail` is
        // `GuardrailRules.state()`, which reports `inactive` for the common case
        // (this org configured none), `stale` for a set that has not been
        // refreshed or whose cache cannot be read, and `active` only when a set
        // is present, enabled and fresh. `contracts/panel-daemon-ipc.md` forbids
        // exactly one thing here and it is still forbidden: a panel showing
        // guardrails as anything but inactive when no PDP is running.
        attach: () =>
          this.attach.current.harnessId === 'unknown'
            ? []
            : [{ harnessId: this.attach.current.harnessId, tier: this.attach.current.tier }],
        // ⚠️ TWO FACTS, AND THE SECOND ONE WAS MISSING. `GuardrailRules.state()`
        // reports on the RULE SET — cached, enabled, fresh — and reported
        // `active` on a machine where no pre-execution hook existed at all, so
        // the panel read "actions your organization prohibits are refused before
        // they run" off a session that could refuse nothing. `enforcement` is
        // the MECHANISM, measured from the harness's own settings file on each
        // read (see {@link EdgeDaemon.guardrailEnforcement}), and it is what
        // makes the pair honest.
        guardrail: () => ({ ...this.guardrails.state(), enforcement: this.guardrailEnforcement() }),
        // T161: the RULES, for the Full-tier PDP running in the editor-spawned
        // ACP process. See `protocol.ts`'s `READ_VERBS` for why this surface was
        // widened deliberately rather than by default.
        guardrails: () => this.guardrails.current()?.config,
        //
        // `capture` and `retention` ARE wired, because US2's three drop
        // decisions (over-redacted entry, backpressure, spool bound) are only
        // acceptable while they are visible — see `protocol.ts`'s `capture`.
        capture: () => ({
          ...this.capture.stats,
          pending: this.room ? this.spool.pending(this.room.snapshot.incidentId).length : 0,
        }),
        retention: () => this.lastRetention,
        // T092: what is waiting for a turn boundary, in `seq` order. `attach`
        // and `guardrail` keep their honest defaults until Phase 6.
        deliveries: () => [...this.delivery.pending()],
        // T129: FR-043's discovery, probed ON EACH CALL rather than once at
        // start. The daemon starts at login and runs for weeks; a list captured
        // at construction would tell an investigator who installed Cursor this
        // morning that they have no harnesses. Every probe is read-only — see
        // `discoverHarnesses`.
        harnesses: () => this.discoverHarnesses(),
        // Feature 20260905-104436 (T034/T037): attach HOSTS, probed per call
        // like `harnesses`, plus this machine's attachment through each.
        hosts: () => this.hostsForPanel(),
        // 2026-09-11: each harness's own icon, memoized — see
        // `harnessIcons`'s own doc comment on why this one is cached rather
        // than probed per call the way `harnesses`/`hosts` are.
        icons: () => this.harnessIcons(),
        // specs/20260914-090029-edge-desktop-parity (T087): what this install
        // carries, can install, or must get from a vendor. Probed per call.
        components: () => this.components(),
        ...(this.options.now ? { now: () => this.options.now!().getTime() } : {}),
      }),

      // T112: the eight panel WRITE verbs. Built here beside the reads and for
      // the same reason — they close over `this`, so a room joined later is
      // picked up without a handler table rebuild.
      //
      // ⚠️ THEY ENQUEUE ONTO THE SAME SPOOL EVERYTHING ELSE PUBLISHES THROUGH,
      // and that is the point rather than an implementation convenience: one
      // durable queue means a vote cast during a partition is subject to the
      // same crash-safety, the same idempotency key and the same retention
      // window as a finding — instead of a second, thinner path that would have
      // to re-earn all three.
      // specs/20260914-090029-edge-desktop-parity: `api.request`, the proxy
      // the shared war-room surface makes every HTTP call through
      // (`ipc/proxy-verbs.ts`'s header is the contract).
      ...createProxyVerbs({
        apiBase: () => this.resolveApiBase(),
        session: () => {
          if (this.orgAccessToken) return { kind: 'org', token: this.orgAccessToken };
          if (this.room && this.accessToken) return { kind: 'incident', token: this.accessToken };
          return undefined;
        },
        refreshOrgSession: () => this.refreshOrgSessionOnce(),
        mirror: (_row, pathname, query) => {
          const room = this.room;
          if (!room) return undefined;
          const m = /^\/o\/([^/]+)\/incidents\/([^/]+)\/events$/.exec(pathname);
          if (!m || decodeURIComponent(m[2]!) !== room.snapshot.incidentId) return undefined;
          const sinceSeq = Number(query.get('sinceSeq') ?? '-1');
          const entries = this.store.entriesSince(room.snapshot.incidentId, Number.isFinite(sinceSeq) ? sinceSeq : -1);
          const lastSyncedAtMs = room.snapshot.lastSyncedAtMs;
          const now = (this.options.now?.() ?? new Date()).getTime();
          // With the room's socket up the mirror IS the live room: every event
          // is pushed into it as it lands, so a quiet room is current, not
          // old. Its age only means something while push is down. Reporting
          // the time since the last event put "Stale · 2m ago" on every quiet,
          // connected room (found live 2026-10-18,
          // specs/20261018-ui-overhaul/verification-edge-live.md).
          const live = room.live.connectionState.connected;
          return {
            events: entries.map((entry) => ({
              seq: entry.seq,
              type: entry.type,
              ...(typeof entry.actor.actorType === 'string' ? { actorType: entry.actor.actorType } : {}),
              ...(typeof entry.actor.actorId === 'string' ? { actorId: entry.actor.actorId } : {}),
              payload: entry.payload,
              occurredAt: entry.createdAt,
            })),
            freshnessMs: live ? 0 : lastSyncedAtMs === undefined ? Number.MAX_SAFE_INTEGER : Math.max(0, now - lastSyncedAtMs),
          };
        },
        log: (message) => this.options.log?.(message),
      }),

      ...createWriteVerbs({
        spool: this.spool,
        room: () => this.room?.snapshot,
        drain: () => {
          void this.drainSpool();
        },
        // FR-033's real attach. Passed as a closure for the same reason the
        // reads are: the daemon's workspace and socket are what the installed
        // hook has to point back at, and both are known here.
        attachHarness: (harnessId) => this.attachHarness(harnessId),
        detachHarness: (harnessId) => this.detachHarness(harnessId),
        attachHost: (hostId, input) => this.attachHost(hostId, input),
        detachHost: (hostId) => this.detachHost(hostId),
        // Self-install §3: accepted-then-progress; `components` is the
        // progress. The id is validated in `write-verbs.ts` against the
        // closed enum; only the CLI is installable.
        installComponent: (_id, harnessId) => this.cliInstaller.begin(harnessId),
      }),

      /**
       * The two verbs `landfall-edge mcp-serve` calls (`protocol.ts`'s
       * `TOOL_VERBS`; feature 20260905-104436, T030).
       *
       * `search` is the ONE read that goes to the network, and it says so in
       * its category rather than hiding among the mirror reads. `contribute`
       * enqueues onto the same spool every other contribution takes, so the
       * redaction chokepoint, the content-hash dedupe and the admission gate
       * apply exactly as they do to a CLI `share_with_room`.
       */
      search: async (params: Record<string, unknown>): Promise<SearchResult> => {
        const query = typeof params.query === 'string' ? params.query.trim() : '';
        if (!query) throw new Error('a non-empty search query is required');
        const room = this.room;
        if (!room) throw new Error('not attached to an incident yet — join a war room first');
        await this.ensureAgentInstance();
        return room.client.search(room.slug, room.snapshot.incidentId, query, this.agentInstanceId || undefined);
      },

      /**
       * `signals.catalog` / `signals.query` (20260906-204144-data-source-sdk,
       * T023; research R4; data-model.md §6): the joined incident's source
       * catalog and one proxied read against it. Both go to the control plane
       * with the registered instance id, exactly like `search`; there is NO
       * local mirror of either (the mirror holds room state, never provider
       * data), so a partition surfaces as a thrown `ControlPlaneUnreachableError`
       * and a refused grant as a `ControlPlaneHttpError` 403, both named
       * rather than flattened into an empty answer.
       */
      'signals.catalog': async (): Promise<SignalsCatalogResult> => {
        const room = this.room;
        if (!room) throw new Error('not attached to an incident yet — join a war room first');
        await this.ensureAgentInstance();
        const catalog = await room.client.getSignalCatalog(
          room.slug,
          room.snapshot.incidentId,
          this.agentInstanceId || undefined,
        );
        return catalog as SignalsCatalogResult;
      },

      'signals.query': async (params: Record<string, unknown>): Promise<SignalsQueryResult> => {
        const source = typeof params.source === 'string' ? params.source.trim() : '';
        const operation = typeof params.operation === 'string' ? params.operation.trim() : '';
        if (!source || !operation) throw new Error('signals.query needs a source and an operation');
        const room = this.room;
        if (!room) throw new Error('not attached to an incident yet — join a war room first');
        await this.ensureAgentInstance();
        const result = await room.client.querySignals(room.slug, room.snapshot.incidentId, {
          source,
          operation,
          ...(params.params && typeof params.params === 'object' && !Array.isArray(params.params)
            ? { params: params.params as Record<string, unknown> }
            : {}),
          ...(typeof params.connection === 'string' && params.connection ? { connectionId: params.connection } : {}),
          ...(typeof params.account === 'string' && params.account ? { accountId: params.account } : {}),
          ...(this.agentInstanceId ? { agentInstanceId: this.agentInstanceId } : {}),
        });
        return result as unknown as SignalsQueryResult;
      },

      /**
       * `ORG_VERBS` (specs/20260911-153730-org-signin-dashboard,
       * `protocol.ts`'s doc comment on the category). Structurally like the
       * TOOL_VERBS block above — outbound HTTPS, proxied over the socket —
       * but PANEL-callable and room-INDEPENDENT: every handler below works
       * whether or not `this.room` is set.
       */
      'org.session': () => ({
        value: this.orgSessionSummary(),
        fetchedAt: new Date().toISOString(),
        freshnessMs: 0,
        stale: false,
      }),

      'org.list': async () => {
        try {
          const orgs = await this.getOrgClient().listMyOrganizations();
          // Sign-in's single-org auto-activation is best-effort and can lose
          // to a transient failure (a 429 at sign-in, seen live 2026-09-14,
          // specs/20260914-090029-edge-desktop-parity T051); the picker's own
          // list read is the natural retry, so a lone org is activated here
          // too rather than shown as a one-item choice.
          if (!this.orgSlug && this.orgAccessToken && orgs.length === 1) {
            this.orgSlug = orgs[0]!.slug;
            this.orgName = orgs[0]!.name;
            this.orgRole = orgs[0]!.role;
          }
          return { value: orgs, fetchedAt: new Date().toISOString(), freshnessMs: 0, stale: false };
        } catch (error) {
          this.options.log?.('org.list: could not reach the control plane', error);
          return { value: [], fetchedAt: new Date().toISOString(), freshnessMs: 0, stale: true };
        }
      },

      'org.signIn': async (params: Record<string, unknown>) => {
        const idempotencyKey = typeof params.idempotencyKey === 'string' ? params.idempotencyKey : '';
        try {
          await this.orgSignIn();
          return { outcome: 'accepted', idempotencyKey };
        } catch (error) {
          const reason =
            error instanceof SignInTimeoutError
              ? 'sign-in was not completed in time'
              : error instanceof SignInAbortedError
                ? 'sign-in was cancelled'
                : error instanceof Error
                  ? error.message
                  : 'sign-in could not be completed';
          return { outcome: 'rejected-locally', reason };
        }
      },

      'org.switch': async (params: Record<string, unknown>) => {
        const slug = typeof params.slug === 'string' ? params.slug : '';
        if (!slug) return { outcome: 'rejected-locally', reason: 'an organization is required' };
        return this.orgSwitch(slug);
      },

      'org.signOut': async (params: Record<string, unknown>) => {
        const idempotencyKey = typeof params.idempotencyKey === 'string' ? params.idempotencyKey : '';
        await this.orgSignOut();
        return { outcome: 'accepted', idempotencyKey };
      },

      /**
       * `org.dashboard` (T038, US2): composes the incidents/postmortems/
       * members sub-views, each independently `AgedOrg`-wrapped so one
       * slow/unreachable sub-fetch never blocks the others (FR-010).
       * Room-independent, like every other `ORG_VERBS` handler.
       */
      'org.dashboard': async () => this.orgDashboard(),

      /** `org.openIncident` (FR-005) — see `ORG_VERBS`'s own doc comment in
       * `protocol.ts` for why this exists rather than reusing `join`. */
      'org.openIncident': async (params: Record<string, unknown>) => {
        const incidentId = typeof params.incidentId === 'string' ? params.incidentId : '';
        if (!incidentId) return { outcome: 'rejected-locally', reason: 'an incident is required' };
        if (!this.orgSlug || !this.orgAccessToken) {
          return { outcome: 'rejected-locally', reason: 'sign in and choose an organization first' };
        }
        try {
          await this.joinRoom({
            apiBase: this.resolveApiBase(),
            slug: this.orgSlug,
            incidentId,
            accessToken: this.orgAccessToken,
            ...(this.options.realtimeUrl ? { realtimeUrl: this.options.realtimeUrl } : {}),
          });
          return { outcome: 'accepted' };
        } catch (error) {
          const reason =
            error instanceof ControlPlaneHttpError
              ? `the control plane refused (${error.status})`
              : error instanceof ControlPlaneUnreachableError
                ? 'the control plane could not be reached'
                : error instanceof Error
                  ? error.message
                  : 'the incident could not be opened';
          return { outcome: 'rejected-locally', reason };
        }
      },

      contribute: (params: Record<string, unknown>): ContributeAck => {
        const incidentId = this.room?.snapshot.incidentId;
        if (!incidentId) return { outcome: 'refused', reason: 'not attached to an incident yet — join a war room first' };
        const input: ContributeInput = {
          incidentId,
          kind: params.kind as ContributeInput['kind'],
          ...(typeof params.text === 'string' ? { text: params.text } : {}),
          ...(typeof params.confidence === 'string' ? { confidence: params.confidence as ContributeInput['confidence'] } : {}),
          ...(typeof params.resource === 'string' ? { resource: params.resource } : {}),
          ...(Array.isArray(params.provenance) ? { provenance: params.provenance } : {}),
          ...(typeof params.description === 'string' ? { description: params.description } : {}),
          ...(typeof params.dryRunPreview === 'string' ? { dryRunPreview: params.dryRunPreview } : {}),
          ...(typeof params.idempotencyKey === 'string' ? { idempotencyKey: params.idempotencyKey } : {}),
        };
        const result = contribute(this.spool, input);
        if (result.outcome === 'accepted') {
          void this.drainSpool();
          return { outcome: 'accepted', id: result.entry.id, redactionCount: result.redactionCount };
        }
        if (result.outcome === 'duplicate') return { outcome: 'duplicate', id: result.existing.id };
        return { outcome: 'refused', reason: result.detail };
      },

      /**
       * `hookEvent` — the verb `capture/hook-bridge.ts` calls, and the ONLY way a
       * real tool call from a real harness reaches `CapturePipeline`
       * (`protocol.ts`'s `CAPTURE_VERBS`).
       *
       * ⚠️ SYNCHRONOUS AND NON-THROWING, BECAUSE OF WHO IS WAITING. The caller is
       * a hook command inside the investigator's own agent turn; FR-013 says
       * capture is dropped, never their work. `onHookEvent` already guarantees
       * both — an unknown host, a non-post-execution event and a saturated
       * channel each return a count rather than an error — so this handler is
       * the thinnest possible wrapper over it and adds no failure of its own.
       */
      hookEvent: (params: Record<string, unknown>) => {
        const host = typeof params.host === 'string' ? params.host : '';
        const event = typeof params.event === 'string' ? params.event : '';
        return { accepted: this.onHookEvent(host, event, params.payload) };
      },

      /**
       * `hookGate` — the Default tier's guardrail gate, and the verb that makes
       * FR-037's Default-tier claim TRUE rather than merely designed
       * (`protocol.ts`'s `GATE_VERBS`).
       *
       * ⚠️ THIS IS THE CALL SITE `onHookGate` DID NOT HAVE. `hook-gate.ts`'s
       * `evaluateHookGate` and `onHookGate` were both fully built and unit
       * tested and NOTHING CALLED EITHER, while `harness/discover.ts` told the
       * investigator that "guardrails at this tier really do block" and
       * `status.guardrail` reported `active`. A pre-execution hook now exists
       * (`harness/install-hooks.ts`), it calls this, and this answers with the
       * verdict `hook-gate.ts` computes.
       *
       * ⚠️ SYNCHRONOUS AND NON-THROWING, FOR A SHARPER VERSION OF THE REASON
       * `hookEvent` IS. The caller is a `PreToolUse` hook process and the
       * investigator's tool call is blocked on this answer. An exception here
       * would surface as a JSON-RPC error, which the bridge turns into a clean
       * exit-0 allow — so a throw would silently DISABLE the guardrail rather
       * than announce itself. Every failure path therefore returns an explicit
       * allow, which is the fail-open-on-Landfall's-own-absence direction
       * FR-040/SC-012 require, taken deliberately instead of by accident.
       */
      hookGate: (params: Record<string, unknown>): HookGateVerdictResult => {
        const allow: HookGateVerdictResult = {
          action: 'allow',
          exitCode: 0,
          enforcement: 'advisory',
          outcome: 'not-applicable',
        };
        try {
          const host = typeof params.host === 'string' ? params.host : '';
          const event = typeof params.event === 'string' ? params.event : '';
          // Per-host payload shapes live in `capture/hooks/`, never here — the
          // same containment `hookEvent` has, and for a stronger reason: a
          // second reader of `tool_input.command` would be a second thing
          // deciding what a destructive action looks like.
          const call = normalizeGateEvent(host, event, params.payload);
          // Nothing state-changing to decide about — a read, or a payload shape
          // this host changed. `enforcement` here describes the harness's
          // capability, not a refusal that did or did not hold, and it costs no
          // I/O on a path that runs for every tool call.
          if (!call) return { ...allow, enforcement: defaultTierEnforcement(host || 'claude-code') };

          const verdict = this.onHookGate(host, call);
          return {
            action: verdict.action,
            exitCode: verdict.exitCode,
            ...(verdict.message ? { message: verdict.message } : {}),
            enforcement: verdict.decision.enforcement,
            outcome: verdict.decision.outcome,
          };
        } catch (error) {
          this.options.log?.('guardrail: the hook gate could not decide', error);
          return allow;
        }
      },

      /**
       * The two verbs the FULL tier's ACP process calls (`ipc/acp-verbs.ts`,
       * `protocol.ts`'s `ACP_VERBS`).
       *
       * ⚠️ WITHOUT THESE THE FULL TIER ENFORCES AND RECORDS NOTHING. That is not
       * hypothetical — it is what shipped: `src/acp-agent/main.ts` built its
       * `AcpProxy` with no `onDecision` and no `onCapture`, so every Full-tier
       * guardrail decision was correctly enforced and then dropped on the floor
       * (FR-038 violated for every one of them), and every classified
       * `session/update` was discarded before it could reach `CapturePipeline`.
       * The decision path is the SAME `flushDecision` the Default tier's hook
       * gate uses, reached through {@link recordDecision} so there is exactly one
       * of it.
       */
      ...createAcpVerbs({
        offer: (event) => this.offerCapture(event),
        record: (decision, call) => this.recordDecision(decision, call),
      }),
    };
  }

  /** The `status` verb. Everything a panel needs to render honestly, including
   * the two states this design refuses to let be inferred: whether the control
   * plane is reachable, and whether guardrails are actually active. */
  status(): StatusResult {
    return this.verbs().status!({}) as StatusResult;
  }

  /**
   * Attach to an incident: hydrate the mirror, then follow the push stream.
   *
   * Idempotent per room and safe to call again after a re-sign-in — a second
   * join to the SAME incident replaces the live loop (the token may be new)
   * without discarding the mirror, which is what makes re-authentication
   * "resume, not restart" (`auth.ts`'s `EDGE_SESSION_TTL_HOURS` decision).
   */
  async joinRoom(options: JoinRoomOptions): Promise<void> {
    this.room?.live.stop();

    // Held on the daemon, read through a closure on every request rather than
    // captured by value: a re-sign-in after the 8-hour TTL calls
    // `refreshAccessToken` and every in-flight consumer picks it up without the
    // room being torn down and rebuilt.
    this.accessToken = options.accessToken;
    const client = new ControlPlaneClient({
      apiBase: options.apiBase,
      getAccessToken: () => this.accessToken ?? null,
      // Read per request: minted lazily by `ensureAgentInstance` after attach,
      // so the hydrate reads before registration carry none (a human read, no
      // pull) and every read after it is attributed to this agent (FR-014).
      getAgentInstanceId: () => this.agentInstanceId || null,
    });
    const reconciler = new MirrorReconciler({
      store: this.store,
      client,
      slug: options.slug,
      incidentId: options.incidentId,
      ...(this.options.now ? { now: this.options.now } : {}),
      log: (message) => this.options.log?.(message),
    });

    const snapshot: RoomSnapshot = { incidentId: options.incidentId, slug: options.slug };
    const live = new LiveRoom({
      reconciler,
      client,
      slug: options.slug,
      incidentId: options.incidentId,
      realtimeUrl: `${(options.realtimeUrl ?? options.apiBase).replace(/\/+$/, '')}/realtime`,
      getAccessToken: () => this.accessToken ?? null,
      socketFactory:
        this.options.socketFactory ??
        // Loaded lazily so a daemon that never joins a room — and every spec
        // that drives the loop through an injected factory — does not pull the
        // socket.io client into the process at all.
        loadSocketIoFactory().socketIoFactory,
      onConnectionChange: (state: ConnectionState) => {
        this.connection = state;
        // A reconnect is exactly when the backlog should go out (FR-010,
        // SC-011). Driven off the connection transition rather than a timer so
        // an investigator who reopens their laptop mid-incident does not wait
        // out a poll interval before their teammates see what they found.
        if (state.connected) void this.drainSpool();
        // `room.events` reports `connected`; a poller waiting through a
        // transition should learn of it now, not at its timeout.
        this.roomWaiters.notify(options.incidentId);
      },
      // transport-seam §4: everything that changes the room wakes the
      // long-poll — a mirrored entry, a frame refresh (presence), a delivery
      // (below, after validation) and a voice partial.
      onEntries: () => {
        this.roomWaiters.notify(options.incidentId);
      },
      onFrame: () => {
        this.presenceGenerations.set(options.incidentId, (this.presenceGenerations.get(options.incidentId) ?? 0) + 1);
        this.roomWaiters.notify(options.incidentId);
      },
      onVoicePartial: (partial) => {
        this.voiceRing.push(options.incidentId, partial);
        this.roomWaiters.notify(options.incidentId);
      },
      // ⚠️ VALIDATED BEFORE IT IS BELIEVED. This arrives off a socket, and the
      // surface's whole contract is that what it receives is already decided —
      // so an envelope that does not parse is one whose tier, rule and
      // attribution are unknown, and an unknown tier must not become a guessed
      // one. A rejected envelope is logged and dropped; the raw entry still
      // reaches the mirror through `incident.event`, which is `available-on-read`
      // by definition and the quiet direction.
      onDelivery: (payload) => {
        const parsed = IncidentDeliverySchema.safeParse(payload);
        if (!parsed.success) {
          this.options.log?.('delivery: rejected a malformed incident.delivery envelope');
          return;
        }
        this.delivery.receive(parsed.data);
        this.roomWaiters.notify(options.incidentId);
      },
      ...(this.options.now ? { now: this.options.now } : {}),
      log: (message, error) => this.options.log?.(message, error),
    });

    // `lastSyncedAtMs` lives on the LiveRoom — it is the thing that syncs — and
    // is READ from it rather than copied onto the snapshot, so `status` and
    // `frame` can never report an age the loop has already moved past. A copy
    // would need an invalidation rule, and an age that is only sometimes
    // current is worse than no age at all.
    Object.defineProperty(snapshot, 'lastSyncedAtMs', {
      get: () => live.lastSyncedAtMs,
      enumerable: true,
    });

    const publisher = new SpoolPublisher({
      spool: this.spool,
      client,
      slug: options.slug,
      incidentId: options.incidentId,
      agentInstanceId: () => this.agentInstanceId,
      log: (message, error) => this.options.log?.(message, error),
    });

    this.room = { snapshot, live, reconciler, client, publisher, slug: options.slug };
    if (options.agentInstanceId) this.agentInstanceId = options.agentInstanceId;

    // Reconcile anything a previous process left mid-publish BEFORE the live
    // loop starts producing more. Their outcome is unknown, not "not sent" —
    // see `publisher.ts`'s header on why republishing under the original key is
    // the safe move and resetting them blindly is not.
    publisher.recover();

    await live.start();
    // Drain once at attach, so a laptop that comes back online and joins
    // straight into a room does not sit on a backlog waiting for the next
    // capture to trigger a drain.
    void this.drainSpool();
    // T161: the rule set is PUSHED AT JOIN and refreshed over the realtime
    // channel — never fetched per tool call (A6, SC-008, FR-013). Fired without
    // awaiting, because FR-004 says joining with no connectivity yields
    // last-known state rather than an error: a guardrail fetch that could block
    // the join would make a partition look like a broken war room. A failure
    // leaves the previously cached set in force, which is the correct
    // fail-closed-on-rules direction.
    void this.refreshGuardrails();
  }

  /**
   * Fetch and apply the tenant's guardrail rule set.
   *
   * ⚠️ A 404 IS A NORMAL ANSWER AND IS NOT AN ERROR. `Organization.guardrailConfig`
   * is default-OFF, so most organizations answer 404 — the route says 404 rather
   * than 403 on purpose (`data-model.md` §11's posture). The client turns it
   * into `undefined` and nothing is applied, so the panel reports `inactive`.
   *
   * ⚠️ AND A FAILED REFRESH NEVER CLEARS THE CACHE. A stale set keeps enforcing
   * and may never relax on staleness (`acp-extension.md` §5); dropping it
   * because a fetch failed would be exactly the relaxation that rule forbids,
   * arriving as a network blip rather than as a decision.
   */
  async refreshGuardrails(): Promise<void> {
    const room = this.room;
    if (!room) return;
    try {
      // ⚠️ THE INSTANCE ID FIRST. The rule-set read is grant-checked server-side
      // for an edge session — the same live `SignalsProxyGrant` the signals
      // proxy requires, because `PoliciesGuard` short-circuits an edge session
      // past the org membership check — so asking before `edge/join` has issued
      // an instance id is a guaranteed 403. `ensureAgentInstance` is the same
      // lazy, retried registration `drainSpool` uses, and is deliberately NOT a
      // precondition for attaching (FR-004: joining offline yields last-known
      // state). A refresh that cannot register yet leaves the cached set in
      // force, which is the fail-closed-on-rules direction this method already
      // takes for every other failure.
      await this.ensureAgentInstance();
      const config = await room.client.readGuardrailConfig(
        room.slug,
        room.snapshot.incidentId,
        this.agentInstanceId || undefined,
      );
      if (config === undefined) return;
      const applied = this.guardrails.apply(config);
      if (!applied.applied) this.options.log?.(`guardrail: ${applied.reason}`);
    } catch (error) {
      this.options.log?.('guardrail: could not refresh the rule set; the cached one stays in force', error);
    }
  }

  /** Replace the edge session token after a re-sign-in, without disturbing the
   * mirror or the live loop. */
  refreshAccessToken(token: string): void {
    this.accessToken = token;
  }

  /** Leave the room: stop following, keep the mirror. Leaving is a connection
   * gesture, not a data one — FR-004 requires the last known state stay
   * readable, and deleting it here would make "I closed the incident view" and
   * "I lost my investigation" the same action. */
  leaveRoom(): void {
    const leaving = this.room?.snapshot.incidentId;
    this.room?.live.stop();
    this.room = undefined;
    this.incidentHumanActorId = undefined;
    this.connection = { connected: false, reason: 'not joined' };
    if (leaving) {
      this.voiceRing.clear(leaving);
      // A `room.events` poll held open on this room answers now, with
      // nothing, rather than at its timeout with a room that no longer exists.
      this.roomWaiters.release(leaving);
    }
  }

  /** The attached room's parts. Exposed for the write verbs later phases add
   * (they enqueue through the same client) and for tests that need to assert
   * the mirror's own state rather than the panel's view of it. */
  get activeRoom():
    | {
        snapshot: RoomSnapshot;
        live: LiveRoom;
        reconciler: MirrorReconciler;
        client: ControlPlaneClient;
        publisher: SpoolPublisher;
        slug: string;
      }
    | undefined {
    return this.room;
  }

  /** How many panels are attached. Zero is a normal, fully-working state — see
   * `test/process-split.spec.ts`. */
  get panelConnections(): number {
    return this.ipc?.connectionCount ?? 0;
  }

  async stop(): Promise<void> {
    this.room?.live.stop();
    this.room = undefined;
    this.stopHostAttachPoll();
    this.cliDaemon.stop();
    if (this.reaper) clearInterval(this.reaper);
    this.reaper = undefined;
    await this.ipc?.close();
    this.ipc = undefined;
    this.store.close();
    this.lock?.release();
    this.lock = undefined;
  }
}

/**
 * Entrypoint. Kept minimal and side-effect-free on import so the daemon can be
 * constructed in-process by the panel in DEV (see `panel/main.ts`) without a
 * module import starting a second one.
 */
export async function main(options: DaemonOptions = {}): Promise<EdgeDaemon> {
  const log = options.log ?? ((message: string, error?: unknown) => {
    // stderr, not stdout: launchd captures both, and stdout is where a future
    // structured channel would go.
    process.stderr.write(`[landfall-edge] ${message}${error ? `: ${String(error)}` : ''}\n`);
  });

  // ⚠️ FIRST, BEFORE ANYTHING ELSE STARTS, AND ONLY FOR THE REAL PACKAGED
  // SUBPROCESS. `ELECTRON_RUN_AS_NODE === '1'` is true ONLY when this file is
  // launched the way launchd does (`ai.landfalls.edge.plist`'s
  // `EnvironmentVariables` — both the MDM and self-registered copies set it):
  // a genuinely separate process running this module as `require.main`. In
  // dev, `startInProcessDaemonForDev` (`panel/main.ts`) calls `main()` as a
  // plain function inside the PANEL's own process, which never sets that
  // variable — so this block correctly never runs there, and dev keeps the
  // meaningful cwd `nx run edge:serve` already gives it (`apps/edge`, per
  // that target's own `cwd` option). `NODE_ENV !== 'test'` stays as a second
  // guard so Jest — which could inherit `ELECTRON_RUN_AS_NODE` from a parent
  // shell — never spawns a real shell or touches the test process's cwd.
  if (process.env.ELECTRON_RUN_AS_NODE === '1' && process.env.NODE_ENV !== 'test') {
    // `discoverHarnesses()` (below, via `EdgeDaemon`) reads `process.env.PATH`
    // to find every harness — and launchd hands this process a bare
    // `/usr/bin:/bin:/usr/sbin:/sbin`, not a real shell's PATH. Found live
    // (2026-09-11): a machine with `claude` genuinely on PATH in every
    // interactive shell had Edge report it not installed, because discovery
    // ran against launchd's PATH, not the user's. See `harness/shell-path.ts`'s
    // `resolveLoginShellPath` for the full account, including why it lives in
    // its own file rather than in `discover.ts` alongside the harness probes
    // it fixes.
    process.env.PATH = resolveLoginShellPath();

    // `EdgeDaemon.workspaceDir` (below) and `workspaceKey()`
    // (`ipc/socket-path.ts`) BOTH default to `process.cwd()` when nothing else
    // is configured — and launchd gives a system-wide agent with no
    // `WorkingDirectory` key a cwd of `/`. Found live (2026-09-11), chasing
    // "I clicked Install on Claude Code, nothing happened": the daemon's real
    // answer, once the silent-failure bug above it was fixed, was `Error:
    // ENOENT: no such file or directory, mkdir '/.claude'` — it was trying to
    // write the hook file at `/.claude/settings.json` instead of
    // `~/.claude/settings.json`.
    //
    // Fixed here, once, for BOTH consumers, rather than by editing either
    // default separately: `process.chdir()` makes `process.cwd()` itself
    // correct, so `workspaceDir` and `workspaceKey()` need no changes and stay
    // exactly as dev mode already relies on them. The PANEL process gets the
    // same fix independently (`panel/main.ts`'s `bootstrapPanel`, gated on
    // `app.isPackaged` there since this process may not import `electron` to
    // check `app.isPackaged` itself) — both must agree, because
    // `workspaceKey()` is also what the socket path is hashed from; fixing
    // only one side would make the panel and daemon compute two different
    // sockets and stop being able to talk to each other at all.
    try {
      process.chdir(homedir());
    } catch (error) {
      // Fail soft, same direction as the PATH fix above: a `chdir` failure
      // (a deleted home directory, an unusual permission setup) must not
      // block daemon startup — FR-042 requires the daemon running BEFORE an
      // incident, not eventually. Discovery and hook installation keep
      // today's (wrong-on-a-fresh-machine, but not crashing) behavior instead.
      log('startup: could not chdir to the home directory', error);
    }
  }
  const daemon = new EdgeDaemon({ ...options, log });
  try {
    await daemon.start();
  } catch (error) {
    if (error instanceof DaemonAlreadyRunningError) {
      // Exit CLEANLY. launchd's `KeepAlive{SuccessfulExit:false}` restarts on a
      // non-zero exit, so exiting non-zero here would make a second daemon
      // restart-loop against the first one forever.
      log(error.message);
      process.exitCode = 0;
      return daemon;
    }
    throw error;
  }

  const shutdown = () => {
    void daemon.stop().finally(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  return daemon;
}

// Run only when executed directly, never on import.
if (require.main === module) {
  void main().catch((error: unknown) => {
    process.stderr.write(`[landfall-edge] fatal: ${String(error)}\n`);
    process.exit(1);
  });
}
