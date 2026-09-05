// main.ts — the Full tier's process (Landfall Edge T149's entry point;
// `contracts/acp-extension.md` §0 Correction 1).
//
// ⚠️ A THIRD PROCESS, AND THE REASON IS THE PROTOCOL'S OWN SHAPE RATHER THAN A
// PREFERENCE. In ACP the CLIENT spawns the AGENT as a stdio subprocess. Edge
// presents itself as an AGENT toward the investigator's editor (Correction 1),
// so the EDITOR spawns THIS — the daemon cannot, and neither can the panel. It
// is a sibling of `src/uninstall/`, which is its own entry for the same class of
// reason: it runs at a moment, and under a parent, that the daemon does not
// control.
//
//     investigator's editor
//       └─ spawns ─▶ landfall-edge acp        ◀── this file
//                       ├─ stdio ⇄ editor      (AgentSideConnection)
//                       ├─ stdio ⇄ adapter     (ClientSideConnection, spawned)
//                       └─ unix socket ⇄ daemon (mirror, deliveries, rules)
//
// ⚠️ EVERY ACP FRAME STAYS ON THIS MACHINE. The only network hop in the whole
// design is the DAEMON'S own outbound control-plane connection, which this
// process never makes — it reaches the room through the daemon's socket, which
// is a local file. That boundary is the hard constraint §0 records: a later
// "just proxy ACP to the server" shortcut would reintroduce
// `specs/OPEN-WORK.md` gap #7's blocker.
//
// ⚠️ AND IT DEGRADES RATHER THAN FAILING WHEN THE DAEMON IS ABSENT (FR-040,
// SC-012). If Landfall Edge is not running, this process still proxies: the
// investigator's agent works, capture goes nowhere, and — critically — the
// GUARDRAIL IS OFF AND SAYS SO on stderr rather than pretending. That is the
// fail-open-on-absence direction the design requires; the fail-CLOSED direction
// applies to the RULES, which is `pdp.ts`'s business.
import { GuardrailRules } from '../daemon/guardrails/rules';
import { launchFor, type AdapterLaunch } from '../daemon/acp/adapters';
import { AcpProxy } from '../daemon/acp/proxy';
import { connectProxy, pipeFor, spawnAdapter, type BytePipe } from '../daemon/acp/connect';
import { socketPathFor, workspaceKey } from '../daemon/ipc/socket-path';
import { DaemonRpcClient, DaemonUnavailableError } from '../panel/rpc-client';
import { daemonErrorNotice, noticeBlockFor, reboundNotice } from '../daemon/acp/notices';
import type { ResourceContentBlock } from '../daemon/acp/context-block';
import type { Aged, AttachHostStatus, StatusResult } from '../daemon/ipc/protocol';
import type { IncidentDelivery } from '@landfall/contracts';
import type { NewSessionRequest } from '@agentclientprotocol/sdk';

/** The exit code a Buzz-spawned process leaves with when this machine is not
 * attached to Buzz (feature 20260905-104436, T038): EX_CONFIG — the session
 * was refused because of local configuration, not because anything crashed. */
export const HOST_NOT_ATTACHED_EXIT = 78;

/** Everything this process is told, by the editor that spawned it. */
export interface AcpAgentEnv {
  /** Which harness to front. Written into the editor's agent configuration when
   * the investigator chooses the Full tier. */
  harnessId: string;
  /** The daemon's socket. Defaults to the same derivation the panel uses — one
   * daemon per workspace, one mirror. */
  socketPath: string;
  /** Where the daemon binary lives, for the MCP server declaration (T168). */
  edgeBinary: string;
  /**
   * The third-party HOST that spawned this process, when one did (feature
   * 20260905-104436, T038). `buzz` means Buzz Desktop's `buzz-acp`, and a
   * session it opens is refused unless this machine is attached to Buzz. Unset
   * for an editor-spawned session; a `session/new` carrying `_meta.sessionTitle`
   * (which `buzz-acp --session-title` sets) is treated as Buzz-spawned too.
   */
  host?: string;
}

export function readEnv(env: NodeJS.ProcessEnv = process.env): AcpAgentEnv {
  return {
    harnessId: env.LANDFALL_EDGE_HARNESS ?? 'claude-code',
    socketPath: env.LANDFALL_EDGE_SOCKET ?? socketPathFor(workspaceKey()),
    edgeBinary: env.LANDFALL_EDGE_BINARY ?? process.execPath,
    ...(env.LANDFALL_EDGE_HOST ? { host: env.LANDFALL_EDGE_HOST } : {}),
  };
}

/** Does this `session/new` come from Buzz's harness? Its `--session-title`
 * rides `_meta`, and nothing else on this machine sets one. */
export function looksBuzzSpawned(params: NewSessionRequest): boolean {
  const meta = (params._meta ?? {}) as Record<string, unknown>;
  return typeof meta.sessionTitle === 'string' && meta.sessionTitle.length > 0;
}

/**
 * An in-memory rule cache, fed from the daemon.
 *
 * ⚠️ IT DOES *NOT* OPEN THE MIRROR. `data-model.md` §10 and the CLI's own spool
 * comment both record the rule: a store that "assumes a single owner per file
 * and takes no cross-process lock" must have exactly one writer. This process is
 * not it. So the rules arrive over the daemon's socket (the `guardrails` read
 * verb) and live here, in memory, for the life of the session.
 */
function memoryRules(): GuardrailRules {
  const map = new Map<string, string>();
  return new GuardrailRules({
    setMeta: (key, value) => void map.set(key, value),
    getMeta: (key) => map.get(key),
  });
}

/**
 * Refresh the rules from the daemon.
 *
 * ⚠️ ON A SCHEDULE AND AT ATTACH — **NEVER PER TOOL CALL** (A6, SC-008,
 * FR-013). A failure leaves the cached set in force: a stale set keeps enforcing
 * and may never relax, so dropping it because a socket read failed would be
 * exactly the relaxation that rule forbids, arriving as a blip rather than as a
 * decision.
 */
async function refreshRules(client: DaemonRpcClient, rules: GuardrailRules): Promise<void> {
  const answer = await client.call<Aged<unknown>>('guardrails');
  rules.apply(answer.value);
}

/** The interval the rules are re-read at. Minutes, not seconds: an organization
 * changes its guardrails rarely, and the realtime channel is what makes a change
 * arrive promptly at the DAEMON — this is the far cheaper hop from the daemon to
 * a process on the same machine. */
export const RULE_REFRESH_MS = 60_000;

/**
 * How long a fire-and-forget push waits for the daemon before giving up on that
 * one record.
 *
 * The same bound `capture/hook-bridge.ts` uses, for the same reason: the far end
 * is a local socket, and a half-open one must not be able to accumulate. This
 * never delays the investigator either way — nothing on the turn path awaits
 * these — but an unbounded wait would hold a file descriptor per event.
 */
export const DAEMON_PUSH_TIMEOUT_MS = 2_000;

/**
 * How many un-answered pushes this process holds open at once.
 *
 * ⚠️ A BOUND, BECAUSE THE PRODUCER IS AN AGENT AND HAS NO NATURAL ONE. A runaway
 * loop inside the investigator's harness produces tool calls as fast as the
 * model emits them; one socket per event with no ceiling is how a capture path
 * turns into `EMFILE` inside the process sitting between somebody and their
 * agent. Past the ceiling the record is DROPPED and the drop is counted and
 * said out loud — which is FR-013's own trade (capture is dropped, never the
 * investigator's work), applied at the one place it can actually be enforced.
 */
export const MAX_INFLIGHT_PUSHES = 32;

/**
 * The incident statuses that FREEZE Landfall's contribution to a live session
 * (T175; spec.md:229's *"an incident is closed while an investigator's agent is
 * mid-turn"*).
 *
 * The same two names `libs/context-frame/src/route.ts` already treats as the
 * closed set, read from the same server-computed frame — never a second opinion
 * about what "closed" means.
 */
const CLOSED_INCIDENT_STATUSES = ['resolved', 'closed'];

export interface AcpAgentHandle {
  proxy: AcpProxy;
  stop(): void;
}

/**
 * The two ends of the pipe, injectable.
 *
 * ⚠️ THIS SEAM IS WHAT MAKES THE FULL TIER TESTABLE END TO END. Without it the
 * only way to reach this function is to spawn a real pinned vendor adapter with
 * a real model credential, which no test can do — so nothing ever asserted that
 * the process the EDITOR runs wires its proxy correctly, and it shipped with no
 * `onDecision` and no `onCapture` at all. Production passes neither field and
 * gets exactly the behaviour it had: this process's own stdio toward the editor,
 * and a spawned pinned adapter.
 */
export interface AcpAgentPorts {
  /** Toward the editor that spawned this process. Defaults to its stdio. */
  editor?: BytePipe;
  /** How the harness adapter is started. Defaults to spawning the pin. */
  openAdapter?: (launch: AdapterLaunch) => { pipe: BytePipe; stop: () => void };
  /**
   * What happens after a host refusal (T038). Production sets the exit code to
   * {@link HOST_NOT_ATTACHED_EXIT} and exits once the refusal has been written
   * to the pipe; a spec observes the call instead of losing its process.
   */
  onHostRefusal?: (reason: string) => void;
}

/**
 * A bounded, fire-and-forget push to the daemon.
 *
 * ⚠️ NOTHING ON THE INVESTIGATOR'S TURN PATH AWAITS THIS, AND THAT IS THE WHOLE
 * CONTRACT. `AcpProxy` calls `onCapture` and `onDecision` synchronously from
 * inside `session/update` forwarding and the `session/request_permission`
 * handler — FR-013 and A6 both forbid a socket round trip there, and
 * `guardrails/flush.ts` already records why the audit write is asynchronous and
 * at-least-once rather than synchronous into the hash chain.
 *
 * ⚠️ AND THE DAEMON BEING ABSENT IS SAID ONCE, NOT ONCE PER EVENT. FR-040/SC-012
 * make "Edge is not running" a normal state; a process that logged it per tool
 * call would fill the editor's stderr with a condition the startup banner
 * already reported.
 */
function createDaemonPush(
  client: DaemonRpcClient,
  log: (message: string, error?: unknown) => void,
): (method: string, params: Record<string, unknown>) => void {
  let inFlight = 0;
  let dropped = 0;
  let saidAbsent = false;

  return (method, params) => {
    if (inFlight >= MAX_INFLIGHT_PUSHES) {
      dropped += 1;
      // Loud on the first, then rarely: the number matters, a line per drop
      // does not.
      if (dropped === 1 || dropped % 50 === 0) {
        log(`Landfall Edge is not keeping up: ${dropped} record(s) were dropped rather than delaying your agent.`);
      }
      return;
    }
    inFlight += 1;
    void client
      .call(method, params)
      .catch((error: unknown) => {
        if (error instanceof DaemonUnavailableError) {
          if (!saidAbsent) {
            saidAbsent = true;
            log(`Landfall Edge is not reachable, so ${method} records are going nowhere.`);
          }
          return;
        }
        log(`could not record ${method} with the Landfall Edge daemon`, error);
      })
      .finally(() => {
        inFlight -= 1;
      });
  };
}

/**
 * Start the Full-tier proxy against the editor on this process's stdio.
 *
 * Exported and separated from the module's side effects so a spec can drive it
 * over injected pipes, the same shape `EdgeDaemon` takes for the same reason.
 */
export async function startAcpAgent(
  env: AcpAgentEnv,
  log: (message: string, error?: unknown) => void = (message) =>
    process.stderr.write(`[landfall-edge acp] ${message}\n`),
  ports: AcpAgentPorts = {},
): Promise<AcpAgentHandle> {
  const launch = launchFor(env.harnessId);
  if ('error' in launch) {
    // A NAMED refusal, on stderr, before anything is spawned. The editor shows
    // it; the investigator can drop a tier. Spawning "whatever is on PATH" would
    // run an unknown program in the middle of their agent's traffic.
    throw new Error(launch.error);
  }

  const rules = memoryRules();
  const client = new DaemonRpcClient({ socketPath: env.socketPath });
  // A SECOND client, for the outbound half, and the only difference is its
  // timeout. See `DAEMON_PUSH_TIMEOUT_MS`: a read this process awaits at startup
  // can afford the default, and a push nobody awaits must not hold a descriptor
  // for five seconds per tool call.
  const push = createDaemonPush(
    new DaemonRpcClient({ socketPath: env.socketPath, timeoutMs: DAEMON_PUSH_TIMEOUT_MS }),
    log,
  );

  // Best-effort: the daemon may not be running, and FR-040/SC-012 require that
  // the investigator keeps working when it is not.
  let incidentId = '';
  let slug = '';
  let guardrailAvailable = false;
  // T033: whether the LAST daemon read failed with the daemon absent. Drives
  // the once-per-session in-band notice; re-evaluated on every rebind read, so
  // a daemon started mid-session stops the notice from being added to new
  // sessions.
  let daemonAbsent = false;
  // ⚠️ FR-004'S STALE MARKER, HELD RATHER THAN FETCHED PER PROMPT. The context
  // block says "this view is STALE" in the text the model reads, and it can only
  // do that if it is handed the mirror's age — an unset `freshness` makes every
  // block silently claim currency, which is the one thing FR-004 forbids.
  let freshness: { freshnessMs: number; stale: boolean } | undefined;
  // T175's freeze-on-close, likewise held. Polled rather than pushed, so it can
  // lag by up to one refresh interval — which is correct for an OMISSION: the
  // worst case is one more context block on an incident that just closed, not a
  // cancelled turn.
  let frozen = false;

  /**
   * Re-read everything this process holds ON A SCHEDULE — never per tool call
   * and never per prompt (A6, SC-008, FR-013).
   *
   * A failure leaves every cached value in force, which is the fail-closed
   * direction for the rules (see {@link refreshRules}) and the honest one for
   * the rest: a socket blip must not look like an incident closing, a mirror
   * becoming fresh, or a guardrail relaxing.
   */
  const readState = async (): Promise<Aged<Record<string, unknown> | null>> => {
    await refreshRules(client, rules);
    const frame = await client.call<Aged<Record<string, unknown> | null>>('frame');
    freshness = { freshnessMs: frame.freshnessMs, stale: frame.stale };
    frozen = isClosedIncident(frame.value);
    // T032: the binding is re-read every time state is — at start, on the
    // schedule, and on every `session/new` and `session/prompt` (see
    // `refreshIncident` below). A join that happened since the last read is
    // therefore what the next session and the next prompt name.
    incidentId = String(frame.value?.incidentId ?? '');
    slug = String(frame.value?.slug ?? '');
    daemonAbsent = false;
    return frame;
  };

  // ⚠️ HELD, NOT FETCHED INSIDE `drainForNextTurn`. That function runs on the
  // investigator's own turn path and must not await a socket — A6's rule applied
  // to the delivery side: a partition must degrade to "nothing new rode this
  // prompt", never to a prompt that waits.
  let drainedDeliveries: IncidentDelivery[] = [];

  /**
   * The per-session / per-prompt rebind read (T032). One local socket round
   * trip, awaited by the proxy BEFORE it builds the context block or the MCP
   * declaration — which is the whole point: a `/j/` link that arrived in the
   * previous prompt has been redeemed by the daemon by now, and this is how the
   * next prompt learns it. Never throws: the daemon being absent leaves every
   * cached value in force and flips the notice flag instead.
   */
  const refreshIncident = async (): Promise<void> => {
    try {
      await readState();
      const pending = await client.call<Aged<IncidentDelivery[]>>('deliveries');
      drainedDeliveries = pending.value;
      freshness = { freshnessMs: pending.freshnessMs, stale: pending.stale };
      lastDaemonError = undefined;
    } catch (error) {
      if (error instanceof DaemonUnavailableError) {
        daemonAbsent = true;
        return;
      }
      // ⚠️ REACHABLE BUT WRONG IS NOT ABSENT, AND IT USED TO BE DROPPED HERE
      // (PR #2185 review). A JSON-RPC error from the daemon — a verb this
      // process expects that an older daemon lacks, an exception inside
      // `frame` — left every cached value frozen with no log line and no
      // notice, so a broken rebind looked exactly like a healthy one. The
      // cache still stands (the honest direction), but the fact is said: once
      // on stderr per distinct message, and once in-band per session.
      const message = error instanceof Error ? error.message : String(error);
      lastDaemonError = message;
      if (!loggedDaemonErrors.has(message)) {
        loggedDaemonErrors.add(message);
        log(`Landfall Edge daemon answered with an error; context and capture may be stale: ${message}`);
      }
    }
  };

  /** The last daemon error a rebind read hit, cleared by the next clean read. */
  let lastDaemonError: string | undefined;
  const loggedDaemonErrors = new Set<string>();
  /** Sessions that have carried the daemon-error notice for the CURRENT error. */
  const noticedDaemonError = new Map<string, string>();
  /** The incident each session last saw, to notice a rebind UNDER it. */
  const sessionBinding = new Map<string, { incidentId: string; slug: string }>();

  /**
   * The per-prompt notices beyond daemon-absent (PR #2185 review). Pure over
   * the facts above; the proxy calls it after `refreshIncident`, so `incidentId`
   * is already the daemon's current answer.
   */
  const extraNotices = (sessionId: string): ResourceContentBlock[] => {
    const blocks: ResourceContentBlock[] = [];
    if (lastDaemonError !== undefined && noticedDaemonError.get(sessionId) !== lastDaemonError) {
      noticedDaemonError.set(sessionId, lastDaemonError);
      blocks.push(noticeBlockFor('daemon-error', daemonErrorNotice(lastDaemonError)));
    }
    const previous = sessionBinding.get(sessionId);
    if (previous === undefined) {
      sessionBinding.set(sessionId, { incidentId, slug });
    } else if (previous.incidentId !== incidentId) {
      // A first bind (empty → joined) is what T032 is for and is not noticed;
      // a CHANGE from one room to another is.
      if (previous.incidentId !== '' && incidentId !== '') {
        blocks.push(
          noticeBlockFor(
            'rebound',
            reboundNotice({ previousSlug: previous.slug, previousIncidentId: previous.incidentId, slug, incidentId }),
          ),
        );
      }
      sessionBinding.set(sessionId, { incidentId, slug });
    }
    return blocks;
  };

  try {
    await readState();
    const status = await client.call<StatusResult>('status');
    guardrailAvailable = status.guardrail.state !== 'inactive';
  } catch (error) {
    if (error instanceof DaemonUnavailableError) {
      daemonAbsent = true;
      // ⚠️ SAID OUT LOUD. A guardrail whose absence is silent is the one lie
      // T171 exists to prevent, and this process has no panel to show it in.
      log(
        'Landfall Edge is not running: your agent works normally, capture goes nowhere, and GUARDRAILS ARE OFF.',
      );
    } else {
      log('could not read state from the Landfall Edge daemon', error);
    }
  }

  /**
   * T038 — a Buzz-spawned session on a machine that is not attached to Buzz is
   * refused. Read from the daemon's `hosts` verb at `session/new` time (one
   * local call, once per session, never per tool call). When the daemon is
   * absent the session is ADMITTED: FR-040's fail-open-on-absence direction,
   * and the daemon-absent notice already tells the thread what is off.
   */
  let hostChecked: { attached: boolean } | undefined;
  const hostGate = (params: NewSessionRequest): string | undefined => {
    const fromBuzz = env.host === 'buzz' || looksBuzzSpawned(params);
    if (!fromBuzz) return undefined;
    if (hostChecked?.attached) return undefined;
    if (hostChecked && !hostChecked.attached) return refuseHost();
    return undefined;
  };
  const refuseHost = (): string => {
    const reason =
      'Landfall Edge: this machine is not attached to Buzz; open Landfall Edge → Attach → Buzz Desktop and approve the drafted agent';
    log(reason);
    (ports.onHostRefusal ?? defaultHostRefusal)(reason);
    return reason;
  };
  const checkHost = async (): Promise<void> => {
    try {
      const hosts = await client.call<Aged<AttachHostStatus[]>>('hosts');
      const buzz = hosts.value.find((h) => h.hostId === 'buzz');
      hostChecked = { attached: buzz?.attachment?.state === 'verified' };
    } catch {
      // Daemon absent or older than this process: admit (see above).
      hostChecked = { attached: true };
    }
  };

  const proxy = new AcpProxy({
    harnessId: env.harnessId,
    adapterVersion: launch.adapterVersion,
    pdp: () => ({ rules, enforcement: 'blocking' }),
    mcpServer: {
      command: env.edgeBinary,
      incidentId,
      slug,
      socketPath: env.socketPath,
    },
    // T032: the live binding, read through closures rather than captured.
    getIncident: () => ({ incidentId, slug }),
    refreshIncident: async () => {
      await refreshIncident();
      if (hostChecked === undefined) await checkHost();
    },
    // T033: the once-per-session in-band notice, driven by the last read.
    daemonAbsent: () => daemonAbsent,
    extraNotices,
    hostGate,
    // A GETTER, so the standing frame names the incident joined since start
    // (T032): the proxy spreads this object per `session/new`.
    framing: {
      get incidentRef(): string {
        return incidentId || 'an active incident';
      },
    },
    // Deliveries come from the daemon, already filtered and tiered by the
    // control plane — this process does NOT re-decide relevance (§2).
    drainForNextTurn: () => drainedDeliveries,

    /**
     * ⚠️ FR-038 — AND IT IS THE REASON THE `guardrailDecision` VERB EXISTS.
     * Enforcement happens in THIS process, because this is where the ACP
     * permission handshake is; the audit log and the room-visible timeline are
     * reached through the DAEMON, because it owns the outbound spool
     * (`data-model.md` §10's single-owner rule). Leaving this unset — which is
     * how the Full tier originally shipped — produced a guardrail that refused
     * correctly and recorded nothing, so "every permission decision is written
     * to the audit log" was false for every Full-tier decision ever made.
     *
     * The daemon runs the SAME `flushDecision` the Default tier's hook gate
     * runs, so a decision is recorded identically whichever tier made it.
     * `held-for-human` is deliberately not filtered out here: `flushDecision`
     * itself is what declines to record it under `actorType: 'agent'` (T166),
     * and duplicating that judgment on this side is how the two would come to
     * disagree.
     */
    onDecision: (decision, call) => {
      push('guardrailDecision', {
        decision,
        // ⚠️ THE NAME ONLY. `guardrails/classify.ts`'s bound: no field on a
        // decision record is wide enough to hold a command line, and the way to
        // keep that true is never to send one.
        call: call.name ? { name: call.name } : {},
      });
    },

    /**
     * ⚠️ FR-008 — the Full tier's capture, which is its whole purpose. The tap
     * has already classified and minimized this (`acp/capture-tap.ts`); the
     * pipeline that redacts, summarizes, gates and spools it lives in the
     * daemon, and this is the only way to it. Unset, every classified session
     * event was built and then dropped on the floor, and `status.capture` said
     * zero — indistinguishable from a tier nobody had attached.
     */
    onCapture: (event) => {
      push('captureEvent', { event });
    },

    /**
     * ⚠️ T155 — RECORDED AND SURFACED, NEVER A SILENT ASSUMPTION OF DELIVERY.
     * stderr is this process's only surface (it has no panel), which is the same
     * channel the daemon-absent notice above uses and for the same reason: an
     * investigator whose teammates' updates are not reaching their agent has to
     * be told, or they will read the agent's silence as "nothing is happening".
     */
    onDegradation: (degradation) => log(degradation.message),

    // ⚠️ DELIBERATELY NOT WIRED: `onTurnStart`/`onTurnEnd`. They exist so a
    // `DeliverySurface` can hold `next-turn` entries until a boundary — and this
    // process has no `DeliverySurface`; the daemon owns it. Here the boundary is
    // already structural: `drainForNextTurn` is called by `onPrompt` and by
    // nothing else, so an entry cannot be consumed mid-turn even in principle.
    // A callback wired to a no-op would read as a mechanism and be neither.

    // ⚠️ THE FALLBACK IS `stale: true`, NOT `false`. Never having read the
    // mirror is not the same as having read a fresh one, and of the two ways to
    // be wrong only one is safe: an unknown age reported as current is the exact
    // claim FR-004 forbids, while an unknown age reported as stale costs one
    // extra sentence in a context block.
    freshness: () => freshness ?? { freshnessMs: 0, stale: true },
    frozen: () => frozen,
    log,
  });

  const adapter = (ports.openAdapter ?? spawnPinnedAdapter(log))(launch);

  connectProxy(proxy, {
    editor: ports.editor ?? { output: process.stdout, input: process.stdin },
    adapter: adapter.pipe,
  });

  const timer = setInterval(() => {
    void (async () => {
      try {
        await readState();
        const pending = await client.call<Aged<IncidentDelivery[]>>('deliveries');
        drainedDeliveries = pending.value;
        freshness = { freshnessMs: pending.freshnessMs, stale: pending.stale };
      } catch {
        // The cached set stays in force. See `refreshRules`.
      }
    })();
  }, RULE_REFRESH_MS);
  timer.unref?.();

  if (!guardrailAvailable) {
    log('no guardrail rules are configured for this organization: nothing will be refused.');
  }

  return {
    proxy,
    stop(): void {
      clearInterval(timer);
      adapter.stop();
    },
  };
}

/** Production's answer to a host refusal: EX_CONFIG, after the refusal has
 * been written to the pipe. A spec injects `onHostRefusal` instead. */
function defaultHostRefusal(): void {
  process.exitCode = HOST_NOT_ATTACHED_EXIT;
  setTimeout(() => process.exit(HOST_NOT_ATTACHED_EXIT), 250).unref?.();
}

/** The production adapter: the pinned vendor binary, spawned on stdio. */
function spawnPinnedAdapter(
  log: (message: string, error?: unknown) => void,
): (launch: AdapterLaunch) => { pipe: BytePipe; stop: () => void } {
  return (launch) => {
    const child = spawnAdapter({ command: launch.command, args: launch.args });
    child.stderr.on('data', (chunk: Buffer) => log(`adapter: ${chunk.toString().trimEnd()}`));
    child.on('exit', (code) => log(`adapter exited with code ${String(code)}`));
    return { pipe: pipeFor(child), stop: () => void child.kill() };
  };
}

/**
 * Has this incident closed?
 *
 * Read off the SERVER-COMPUTED frame's own `incident.status`, against the same
 * two names `libs/context-frame/src/route.ts` treats as the closed set. A second
 * opinion about what "closed" means is how an investigator ends up with a
 * session Landfall thinks is live and a room that is not.
 */
function isClosedIncident(frame: Record<string, unknown> | null | undefined): boolean {
  if (!frame) return false;
  const incident = frame.incident;
  if (!incident || typeof incident !== 'object') return false;
  const status = (incident as { status?: unknown }).status;
  return typeof status === 'string' && CLOSED_INCIDENT_STATUSES.includes(status);
}

// Run only when executed directly, never on import — same rule `daemon/main.ts`
// follows, so a spec can import this module without spawning an adapter.
if (require.main === module) {
  void startAcpAgent(readEnv()).catch((error: unknown) => {
    process.stderr.write(`[landfall-edge acp] fatal: ${String(error)}\n`);
    process.exit(1);
  });
}
