// protocol.ts — the panel⇄daemon verb surface, declared once
// (`contracts/panel-daemon-ipc.md`; Landfall Edge T023).
//
// Newline-delimited JSON-RPC 2.0 — the same framing the CLI's MCP stdio server
// uses, so no new serialization is introduced.
//
// THE VERB SURFACE IS RE-DERIVED HERE, NOT WIDENED BY DEFAULT.
// `EDGE_AGENT_INTEGRATION.md` §6.1.1 keeps a deliberately minimal three-verb
// surface (`status`/`peek`/`consume`) with no verb that writes to the room and
// no verb that returns a token. The panel genuinely needs writes — a human casts
// votes and claims lines from it — so this contract widens that surface, and
// the boundary is stated rather than assumed.
//
// THREE RULES HOLD FOR EVERY WRITE VERB, and each closes a real hole:
//
//   1. THE PANEL SUPPLIES NO IDENTITY. `humanActorId` is the daemon's
//      edge-session subject, which is the verified session subject server-side
//      (`req.user.sub`) — never a value the panel can name. An attention feed or
//      a vote keyed on a client-supplied identity is a read of, or a write as,
//      somebody else's queue.
//   2. EVERY WRITE CARRIES A CLIENT-GENERATED `idempotencyKey` and is ENQUEUED
//      on the outbound spool, never issued synchronously — so a panel crash
//      between enqueue and publish can neither duplicate nor lose it.
//   3. A WRITE RETURNS `accepted`/`rejected-locally`, NEVER THE SERVER'S
//      VERDICT. The verdict arrives back through the normal mirror update, so
//      there is exactly one path by which state becomes true.
import type {
  ClaimLine,
  HumanVote,
  OpenProposal,
  ReleaseLine,
  TransferLine,
  WithdrawProposal,
} from '@landfall/contracts';

/** Read verbs. Every one is served from the LOCAL MIRROR, never the network
 * (Appendix A6). A control-plane partition degrades a read to stale-marked-with-
 * its-age; never a hang, never an error, never an empty view (US1 AS4).
 *
 * ⚠️ `guardrails` WAS ADDED IN T160/T161 AND IS WIDENED DELIBERATELY, not by
 * default — this file's own rule. `status.guardrail` already reports the STATE
 * (`active`/`inactive`/`stale`), which is all the panel needs. The Full tier's
 * PDP needs the RULES THEMSELVES, and it runs in a different process from the
 * daemon that holds the cache: the ACP proxy is spawned by the investigator's
 * EDITOR, not by launchd. Without this verb that process would have to either
 * open the encrypted mirror itself — a second writer to a store whose own
 * contract says "assumes a single owner per file and takes no cross-process
 * lock" — or fetch the rule set per tool call, which A6, SC-008 and FR-013 each
 * forbid independently. It returns rules, never a credential, so
 * `FORBIDDEN_VERBS` below is unaffected.
 *
 * ⚠️ `health` WAS ADDED IN T218 AND IS THE SECOND DELIBERATE WIDENING, for a
 * reason this file's own rule demands be stated here. It is NOT a second
 * `status`. `status` is the PANEL's read — raw values for the person the values
 * are about. `health` is the OPERATOR's read: the same `StatusResult`, folded
 * into a per-component VERDICT (`ok`/`degraded`/`down`) against thresholds, so a
 * fleet of daemons can be alerted on without every operator re-deriving them.
 * T218 requires the two stay distinct precisely because collapsing them serves
 * neither — the panel would render an operator's thresholds at somebody who can
 * already see they are offline, and the fleet view would inherit a shape with no
 * verdict in it. It derives from the SAME object rather than a second source,
 * so the two can never disagree, and it returns no credential and no room
 * content, so `FORBIDDEN_VERBS` below is unaffected. */
export const READ_VERBS = [
  'status',
  'frame',
  'timeline',
  'deliveries',
  'harnesses',
  'guardrails',
  'health',
  /**
   * ⚠️ `hosts` WAS ADDED BY THE BUZZ INTEGRATION (feature 20260905-104436, T034/
   * T037) AND IS THE THIRD DELIBERATE WIDENING. An attach HOST is not a harness:
   * Buzz Desktop is an ACP CLIENT that spawns `landfall-edge acp`, and the
   * harness Edge fronts is still claude-code. `harnesses` answers "what can I
   * instrument?"; this answers "which third-party hosts can spawn Edge, is each
   * one present, and what state is its attachment in?" — including the paste
   * values an owner needs and whether the poll for their approval has
   * completed. It is a LOCAL-MACHINE read like `harnesses` (a probe for an app
   * bundle and a row in the mirror), never the network, and it returns no
   * credential: the one file it reads is parsed through an allow-list that
   * discards key material before anything is returned.
   */
  'hosts',
  /**
   * ⚠️ `icons` — A HARNESS'S OWN ICON, READ FROM ITS OWN APP BUNDLE (operator
   * directive, 2026-09-11: real harness icons, not a placeholder monogram).
   * Local-machine and read-only exactly like `harnesses`/`hosts` above (a
   * probe for a file already on disk, converted with `sips`, never the
   * network, never a credential) — see `daemon/harness/icons.ts`'s header for
   * why extraction itself lives outside `discover.ts`. Keyed by harness id;
   * a harness with no GUI app bundle (every bare-CLI one) is simply absent
   * from the result rather than erroring, the same "explain, don't fabricate"
   * rule `FirstRun.tsx`'s monogram fallback already follows.
   */
  'icons',
  /**
   * `room.events` — the LONG-POLL behind the shared war-room surface's live
   * feed (specs/20260914-090029-edge-desktop-parity, transport-seam §4). The
   * panel's transport loops it in place of a Socket.IO client: mirror entries
   * after `sinceSeq`, the presence generation, pending deliveries and the
   * voice-partial ring, resolved immediately when anything is newer than the
   * caller's cursors and otherwise held open up to `timeoutMs` (≤ 20 s). A
   * read like every other here — served from the mirror and two in-memory
   * buffers, never awaiting the control plane — that merely takes its time
   * answering when there is nothing new to say.
   */
  'room.events',
  /**
   * `attention` — what this room is waiting on FROM THIS RESPONDER
   * (transport-seam §5, data-model §6): proposals awaiting their vote and
   * deliveries not yet surfaced, folded from the mirror with the same
   * `@landfall/vetting` fold the page uses, so the Dock badge and the page can
   * never disagree. Local, credential-free, per call.
   */
  'attention',
  /**
   * `components` — what this install carries, what it can install, and what
   * only a vendor can provide (specs/20260914-090029-edge-desktop-parity,
   * self-install §3; data-model §7). The bundled config and adapters, the
   * `landfall` CLI (installable: `absent → installing → present | failed`),
   * the updater (signed builds only), and the third-party pieces with where to
   * get them. A local read like `harnesses`: paths and versions, never the
   * network, never a credential.
   */
  'components',
  /**
   * The `landfall` CLI's room daemon as this machine sees it (feature
   * 20260922-local-room-daemon, FR-012): which rooms the person's coding agents
   * have joined and every reader's cursor, so the panel shows the SAME room and
   * the SAME untold count the person's terminal does. A local-machine read like
   * `harnesses` — a Unix socket under the user's own runtime dir, polled in the
   * background and answered from the cache; never the network, never a
   * credential, no room content beyond ids and cursors. `available: false` when
   * no daemon is running, which is the common case.
   */
  'cliRooms',
] as const;
export type ReadVerb = (typeof READ_VERBS)[number];

/**
 * ⚠️ THE PROXY (specs/20260914-090029-edge-desktop-parity, transport-seam §2).
 * One verb, `api.request`, through which the shared war-room surface makes
 * every HTTP call it would have made with `fetch` in the browser. The daemon
 * — never the panel — supplies the origin (`resolveApiBase()`) and the
 * bearer (the org session when signed in, the incident session for a guest),
 * checks `(method, path)` against `proxy-allowlist.ts`, and hands back an
 * envelope carrying status, ok and body and NOTHING ELSE: no token, no
 * cookie, no header other than the content type. `FORBIDDEN_VERBS` below is
 * unaffected because nothing here approves, executes or permits — the
 * allow-list has no row for any of those and `proxy-allowlist.spec.ts`
 * asserts it stays that way.
 *
 * Panel-callable (`panel/main.ts`'s bridge and `preload.ts`'s `ALLOWED` both
 * spread it). Not a read (it reaches the network — except for the rows the
 * mirror answers) and not a write (no spool, no idempotency key: the lib gets
 * the server's answer or a visible failure, spec FR-009 as amended).
 */
export const PROXY_VERBS = ['api.request'] as const;
export type ProxyVerb = (typeof PROXY_VERBS)[number];

export interface ApiRequestParams {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** MUST start with `/`; MUST NOT contain `://`, `..` or a fragment. The
   * origin is the daemon's. */
  path: string;
  /** JSON body; ≤ 512 KiB serialized (`ipc/server.ts` caps the frame at 1 MiB). */
  body?: unknown;
  /** `blob` ⇒ the body comes back base64; over ~700 KB is refused with
   * `open externally` (research R16). */
  accept?: 'json' | 'blob';
}

/** The proxied answer, or the daemon's own refusal. Both are ORDINARY RESULTS
 * rather than JSON-RPC errors, because the panel's transport rebuilds a
 * `Response` from either and the lib's `fetchJson` already knows what to do
 * with a 401 or a 403 — a refusal is a status, not an outage. */
export type ApiRequestResult =
  | {
      outcome: 'answered';
      status: number;
      ok: boolean;
      body: unknown | { base64: string; contentType: string };
      servedFrom: 'network' | 'mirror';
      /** Present when `servedFrom === 'mirror'`. */
      freshnessMs?: number;
      /** A 401 on the incident session (there is no refresh for it, 8 h TTL):
       * the page shows the join affordance. */
      reason?: 'rejoin';
    }
  | {
      outcome: 'rejected-locally';
      /** 403 for a path outside the allow-list; 401 for a guest on a row that
       * needs an organization session; 413 for a body or blob over its cap. */
      status: 401 | 403 | 413;
      reason: 'not an allowed Landfall call' | 'sign in to use this' | 'body too large' | 'open externally';
    };

export interface RoomEventsParams {
  incidentId: string;
  /** Entries after this seq are returned; `-1` for everything. */
  sinceSeq: number;
  /** The `generation` from the previous answer. Anything that changed the
   * room since — an entry, a frame refresh, a delivery, a voice partial —
   * bumps it, and a call whose value is behind resolves at once. */
  generation?: number;
  /** ≤ 20 000; the panel's RPC client passes a matching longer timeout. */
  timeoutMs?: number;
}

export interface RoomEventsResult {
  /** Mirror entries after `sinceSeq`, in the lib's `IncidentEvent` shape. */
  events: Array<{ seq: number; type: string; actorType?: string; actorId?: string; payload: Record<string, unknown>; occurredAt: string }>;
  asOfSeq: number;
  generation: number;
  presenceGeneration: number;
  deliveries: unknown[];
  voicePartials: Array<{ voiceSeq: number; payload: unknown }>;
  connected: boolean;
  freshnessMs: number;
}

/** data-model §6. */
export interface Attention {
  /** `displayId` ("Landfall 153") when the daemon can name the incident
   * without a raw id — the badge and the notification never show a UUID. */
  votesWaiting: Array<{ incidentId: string; slug: string; proposalId: string; statement: string; displayId?: string }>;
  urgentDeliveries: number;
  asOfSeq: number;
  freshnessMs: number;
}

/** Write verbs. Enqueued to the outbound spool; see rule 2 above.
 *
 * ⚠️ THE FIRST SIX ARE NOT USED BY THE PANEL ONCE THE INCIDENT PAGE MOUNTS THE
 * SHARED LIB (specs/20260914-090029-edge-desktop-parity, transport-seam §2
 * rule 7; spec FR-009 as amended). The lib's own write paths go through
 * `api.request` and get the server's answer or a visible failure — nothing is
 * spooled on the page's behalf, because a vote that "succeeded" into a queue
 * during a partition is exactly the false reassurance FR-009 rules out.
 * `vote`/`proposeOpen`/`proposeWithdraw`/`lineClaim`/`lineRelease`/
 * `lineTransferConfirm` stay here for the ACP/MCP surfaces and their tests;
 * `attach`/`detach` are the panel's.
 *
 * ⚠️ `installComponent` IS A RECORDED WIDENING OF THE PANEL-VERB RULES
 * (specs/20260914-090029-edge-desktop-parity, self-install §3; senior review
 * F6). `preload.ts` and `FORBIDDEN_VERBS` say no panel-callable verb
 * "executes a command, spawns a process, or writes to a harness's
 * configuration"; this one downloads a binary and runs the CLI's own
 * installer. It is admitted with the same kind of reasoned note `hosts`,
 * `icons` and `ORG_VERBS` carry, and with these limits, each asserted by
 * `cli-install.spec.ts` and `us6-contract-prohibited.spec.ts`: `id` is a
 * closed enum (`'landfall-cli'` only); the release URL, the version and the
 * checksum source are compiled in (`harness/cli-install.ts`); no path, URL
 * or argument comes from the renderer beyond a harness id that must match
 * discovery's registry; the spawned command is the CLI's installer with a
 * fixed argv. Not spooled — it is local, not outbound — it is
 * accepted-then-progress, acknowledged `{ outcome: 'accepted' }` and
 * observed through `components`. */
export const WRITE_VERBS = [
  'vote',
  'proposeOpen',
  'proposeWithdraw',
  'lineClaim',
  'lineRelease',
  'lineTransferConfirm',
  'attach',
  'detach',
  'installComponent',
] as const;
export type WriteVerb = (typeof WRITE_VERBS)[number];

/** The one component the panel may ask to be installed (self-install §3). */
export const INSTALLABLE_COMPONENTS = ['landfall-cli'] as const;
export type InstallableComponent = (typeof INSTALLABLE_COMPONENTS)[number];

/** data-model §7. Reported by `components`. */
export interface ComponentStatus {
  id:
    | 'control-plane-config'
    | 'adapter:claude-code'
    | 'adapter:codex'
    | InstallableComponent
    | 'updater'
    | 'buzz-desktop'
    | `harness:${string}`;
  kind: 'bundled' | 'installable' | 'third-party';
  state: 'present' | 'absent' | 'installing' | 'failed';
  displayName: string;
  version?: string;
  path?: string;
  /** Why `absent`/`failed`, or a caveat on `present` (the managed CLI is not
   * on the harness's PATH). Short, non-sensitive. */
  reason?: string;
  /** Third-party: where a person gets it. Never fetched by Edge. */
  obtainFrom?: string;
}

/**
 * Lifecycle verbs — what the DAEMON is attached to, not what the room contains.
 *
 * ⚠️ ADDED IN T054, AND ADDED DELIBERATELY RATHER THAN QUIETLY.
 * `contracts/panel-daemon-ipc.md` lists five read verbs and eight write verbs
 * and says the surface is *"re-derived here rather than widened by default"* —
 * so widening it needs a reason stated in the same place. The reason is that
 * without one of these the panel cannot join an incident AT ALL: every read verb
 * serves the local mirror, and a mirror for an incident nobody ever joined is
 * empty forever.
 *
 * THEY ARE NOT WRITE VERBS AND THE DISTINCTION IS REAL. A write verb enqueues
 * something onto the outbound spool that will become part of the incident
 * record — a vote, a claim. These change nothing on the timeline; they tell the
 * daemon which room to follow. That is why they are their own group rather than
 * two more entries in `WRITE_VERBS`, whose three rules (no identity, an
 * idempotency key, accepted-not-a-verdict) do not apply to either of them.
 *
 * ⚠️ AND `join` STILL RETURNS NO TOKEN. It takes the `/j/<code>` a human pasted,
 * and the DAEMON redeems it — §6.1.1's rule that no verb returns a credential is
 * intact, and `FORBIDDEN_VERBS` below is what asserts it. The panel hands over a
 * one-time code it already had on its clipboard and receives back only which
 * incident it is now looking at.
 */
export const LIFECYCLE_VERBS = ['join', 'leave'] as const;
export type LifecycleVerb = (typeof LIFECYCLE_VERBS)[number];

/**
 * Capture verbs — one harness hook delivery, forwarded into `CapturePipeline`.
 *
 * ⚠️ ITS OWN CATEGORY, NOT A NINTH WRITE VERB, AND THE DISTINCTION IS THE SAME
 * ONE `LIFECYCLE_VERBS` MAKES. `WRITE_VERBS` carries three rules — a
 * client-generated `idempotencyKey`, an enqueue onto the outbound spool before
 * the call returns, and an `accepted`/`rejected-locally` acknowledgement instead
 * of a verdict — and `hookEvent` follows none of them, because it goes through a
 * different real mechanism: `CapturePipeline.offer()`, a bounded in-memory
 * channel that classifies, redacts and summarizes BEFORE anything is spooled.
 * Filing it under `WRITE_VERBS` would either force a fake idempotency key onto a
 * caller that has nothing to be idempotent about, or quietly make one of those
 * three rules untrue for one member of the group.
 *
 * ⚠️ AND IT IS NOT `installHook`. `FORBIDDEN_VERBS` below forbids a verb that
 * WRITES a harness's configuration; this one only carries an event OUT of a
 * harness that was already configured. Nothing here executes a command, spawns a
 * process or touches a config file.
 *
 * ⚠️ THE CALLER IS `daemon/capture/hook-bridge.ts`, NOT THE PANEL. The socket's
 * access control is `0700` on the run directory (`ipc/server.ts`) — it admits
 * this user's processes and nobody else's — so the bridge is exactly as
 * privileged as the panel, and the payload it forwards is one this user's own
 * harness just produced.
 */
export const CAPTURE_VERBS = ['hookEvent'] as const;
export type CaptureVerb = (typeof CAPTURE_VERBS)[number];

/**
 * The Default tier's GUARDRAIL GATE — one PRE-execution delivery, answered with
 * a verdict (Landfall Edge T174; FR-037).
 *
 * ⚠️ ITS OWN CATEGORY BECAUSE IT IS THE ONE VERB IN THIS FILE THAT RETURNS A
 * VERDICT. Every write verb returns `accepted`/`rejected-locally` and never the
 * server's answer (rule 3 above); `hookEvent` returns a count; every read serves
 * the mirror. This one is a QUESTION the caller is blocking on — a `PreToolUse`
 * hook process is holding the investigator's tool call open until it answers —
 * and folding it into `CAPTURE_VERBS` would make "capture is fire-and-forget and
 * may never delay a turn" untrue for one of its members.
 *
 * ⚠️ AND IT IS NOT `approve`. `FORBIDDEN_VERBS` below forbids a verb that
 * bypasses the PDP or answers a permission request on the agent's behalf. This
 * one is the PDP: it takes a tool call, runs `guardrails/pdp.ts` — the same
 * engine, the same rule set, the same fail-closed-on-rules posture the Full tier
 * uses — and returns what that decided. It cannot allow anything the rules
 * refuse, and it has no parameter that could ask it to.
 *
 * ⚠️ NOT PANEL-CALLABLE, for the same reason `hookEvent` is not: `panel/main.ts`
 * admits `READ_VERBS + WRITE_VERBS + LIFECYCLE_VERBS` only. The caller is
 * `daemon/capture/hook-bridge.ts`, running as this user, inside this user's own
 * harness.
 */
export const GATE_VERBS = ['hookGate'] as const;
export type GateVerb = (typeof GATE_VERBS)[number];

/**
 * The two verbs the FULL TIER'S ACP PROCESS calls — and they are their own
 * category rather than two more capture or write verbs, for the reason this file
 * demands of every widening.
 *
 * ⚠️ WHY THEY EXIST AT ALL: THE FULL TIER RUNS IN A DIFFERENT PROCESS FROM THE
 * THING THAT CAN RECORD. `contracts/acp-extension.md` §0 Correction 1 — in ACP
 * the CLIENT spawns the AGENT, so the investigator's EDITOR spawns
 * `src/acp-agent/main.ts`; launchd spawns the daemon. That process holds the ACP
 * pipe and therefore makes every Full-tier guardrail decision and sees every
 * `session/update`, and it owns NEITHER of the two things those facts have to
 * reach: the outbound spool (`data-model.md` §10's single-owner rule — one
 * writer per file, and it is the daemon) and `CapturePipeline`. Without these
 * verbs the Full tier enforces correctly and records NOTHING — FR-038's "every
 * permission decision" silently means "every Default-tier permission decision",
 * and every classified session event is discarded on the floor. `READ_VERBS`'
 * `guardrails` is the same widening in the opposite direction and for the same
 * reason: rules OUT to that process, decisions and captures back IN.
 *
 * ⚠️ NEITHER IS PANEL-CALLABLE. `panel/main.ts`'s bridge admits `READ_VERBS +
 * WRITE_VERBS + LIFECYCLE_VERBS` and nothing else, so the sandboxed renderer
 * cannot reach either of these — the same containment `hookEvent` already has.
 *
 * ⚠️ AND `guardrailDecision` IS NOT `approve`. `FORBIDDEN_VERBS` below forbids a
 * verb that BYPASSES the PDP or answers a `session/request_permission` on the
 * agent's behalf. This one answers nothing and permits nothing: the decision was
 * already made, locally, by the same `guardrails/pdp.ts` the Default tier runs,
 * and was already enforced on the ACP handshake before this verb is called. It
 * carries the RECORD of that decision to the queue that publishes it. A
 * `held-for-human` outcome is deliberately recorded by NOBODY here (T166) — the
 * human's answer belongs to the human's identity, on the approval path.
 */
export const ACP_VERBS = ['captureEvent', 'guardrailDecision'] as const;
export type AcpVerb = (typeof ACP_VERBS)[number];

/**
 * The two verbs `landfall-edge mcp-serve` calls that no other caller needed
 * (feature 20260905-104436-buzz-acp-integration, T030; contracts/edge-buzz-attach.md §3).
 *
 * ⚠️ THEIR OWN CATEGORY, FOR THE REASON THIS FILE DEMANDS OF EVERY WIDENING.
 * `search` is NOT a read verb: every `READ_VERBS` member is served from the
 * LOCAL MIRROR (Appendix A6) and this one is a network read — the mirror holds
 * no search index, `GET …/edge/context/search` does. Filing it under reads
 * would make "a read never awaits the network" untrue for one member.
 * `contribute` is NOT a write verb either: `WRITE_VERBS` carries the panel's
 * DECISION writes with a `.strict()` DTO each, whereas a contribution is the
 * shipped `POST …/edge/contributions` body — the same spool path `finding`
 * and `capture` already take, redacted before it touches disk, staged through
 * the server's admission gate exactly like the CLI's `share_with_room`.
 *
 * ⚠️ NEITHER PERMITS ANYTHING. A contribution of kind `action` lands as a
 * propose-only, human-decided suggestion (`edge.action.proposed`); the server
 * drops any execution field before the event exists (Constitution V), and
 * `FORBIDDEN_VERBS` below is unchanged.
 *
 * ⚠️ NEITHER IS PANEL-CALLABLE: `panel/main.ts` admits `READ_VERBS +
 * WRITE_VERBS + LIFECYCLE_VERBS` only. The caller is the MCP tool server the
 * Full tier declares on `session/new`, running as this user beside the agent.
 */
/*
 * `signals.catalog` and `signals.query` (20260906-204144-data-source-sdk, T021;
 * research R4; data-model.md §6) are TOOL verbs for the same reason `search` is:
 * both await the network. The catalog is the control plane's incident-scoped
 * listing (`GET …/incidents/:id/plugins?agentInstanceId=`) and a query is the
 * shipped proxied read (`POST …/plugins/:source/invoke`), grant-checked
 * server-side against the live `SignalsProxyGrant` this daemon's instance id
 * names. The mirror holds no catalog and no provider data, so neither can be
 * a `READ_VERBS` member without making "a read never awaits the network" false.
 * Neither permits anything: every operation a source advertises is a read, and
 * `FORBIDDEN_VERBS` is unchanged.
 */
export const TOOL_VERBS = ['search', 'contribute', 'signals.catalog', 'signals.query'] as const;
export type ToolVerb = (typeof TOOL_VERBS)[number];

/**
 * Org sign-in and dashboard (specs/20260911-153730-org-signin-dashboard,
 * research.md R1/R4/R6). Structurally like `TOOL_VERBS` — every one is an
 * outbound HTTPS call the daemon proxies and returns over the socket — but
 * with the OPPOSITE precondition: every `TOOL_VERBS` handler requires a room
 * already joined (`us7-daemon-verbs.spec.ts:91`), while every `ORG_VERBS`
 * handler must work with NO room joined at all — signing in and seeing the
 * dashboard is independent of ever joining an incident (FR-001, FR-004).
 *
 * ⚠️ IS PANEL-CALLABLE, unlike `TOOL_VERBS` — this is the one place this
 * category differs from its transport precedent. `panel/main.ts` and
 * `panel/preload.ts` both admit `ORG_VERBS` alongside `READ_VERBS +
 * WRITE_VERBS + LIFECYCLE_VERBS`.
 *
 * ⚠️ `org.session` IS NOT `FORBIDDEN_VERBS`' bare `'session'` — a distinct
 * string, and unlike that name, it never returns a token or credential (see
 * `FORBIDDEN_VERBS`'s own comment below): it returns an `AgedOrg<
 * OrgSessionSummary>` display summary the daemon derives from its own,
 * panel-invisible session state. `data-model.md` §1 and
 * `contracts/edge-org-verbs.md` are the authoritative shapes.
 */
export const ORG_VERBS = [
  'org.session',
  'org.dashboard',
  'org.list',
  'org.signIn',
  'org.switch',
  'org.signOut',
  /**
   * "Open an incident from the dashboard as a live war room" (FR-005),
   * discovered during implementation to need real wiring rather than
   * literally reusing `LIFECYCLE_VERBS`' `join` (which redeems a `/j/<code>`
   * SHORT-LINK TICKET — the dashboard has no ticket for an incident it
   * already knows about). Source-verified instead: `EdgeController`
   * (`edge.controller.ts`) and its `join`/`context/frame`/etc. routes carry
   * the exact same `SessionAuthGuard` + `PoliciesGuard` +
   * `@RequirePermission('member', ...)` stack as `IncidentsController` — a
   * plain org session that is a member of the org is sufficient; nothing
   * about those routes requires the incident-scoped `aud: landfall-edge`
   * ticket family specifically. So this verb calls the SAME `joinRoom()`
   * `LIFECYCLE_VERBS`' `join` uses, with `accessToken: orgAccessToken`
   * instead of a redeemed ticket — no new core-api surface, no new
   * credential, just a second way to reach an already-guarded route.
   */
  'org.openIncident',
] as const;
export type OrgVerb = (typeof ORG_VERBS)[number];

/**
 * ⚠️ THE ONE MACHINE-LEVEL PREFERENCE THIS FEATURE INTRODUCES (FR-009,
 * data-model.md §5) IS DELIBERATELY **NOT** AN IPC VERB. `settings.json`
 * (`app.getPath('userData')`) and `app.setLoginItemSettings` are Electron
 * `app` APIs, available only in the panel's own main process — the SAME
 * reason `signIn()`'s `openBrowser` had to be injected rather than imported
 * (research.md R1: "the daemon process cannot assume Electron's
 * `shell.openExternal` is available to it"). Routing settings through the
 * daemon's Unix-socket verb system, as an earlier draft of this file did,
 * would mean the headless daemon process (`ELECTRON_RUN_AS_NODE=1`, which
 * never imports `electron`) trying to call an Electron API it structurally
 * cannot reach. Found and corrected during implementation, not assumed
 * away: settings are served by a SEPARATE, panel-native preload channel
 * (`preload.ts`'s `landfallEdgeSettings`), never crossing the socket to the
 * daemon at all. See `panel/main.ts`'s `readSettings`/`writeSettings`.
 */
export const IPC_VERBS = [
  ...READ_VERBS,
  ...WRITE_VERBS,
  ...LIFECYCLE_VERBS,
  ...CAPTURE_VERBS,
  ...GATE_VERBS,
  ...ACP_VERBS,
  ...TOOL_VERBS,
  ...ORG_VERBS,
  ...PROXY_VERBS,
] as const;
export type IpcVerb = (typeof IPC_VERBS)[number];

/**
 * Verbs that MUST NOT exist, named so the absence is a decision with a test
 * behind it rather than a gap somebody fills later in good faith
 * (`contracts/panel-daemon-ipc.md`, "Verbs that must NOT exist").
 *
 *   - nothing returns a token or a credential. §6.1.1's original rule, kept:
 *     the panel authenticates by filesystem permission, not by holding a secret;
 *   - nothing executes a command, spawns a process, or writes to a harness's
 *     configuration. Those are daemon-internal, JOURNALED operations
 *     (`data-model.md` §11), not panel-callable;
 *   - nothing bypasses the guardrail PDP or answers a `session/request_permission`
 *     on the agent's behalf without a human in front of it.
 *
 * ⚠️ `'session'` HERE IS NOT `'org.session'` (`ORG_VERBS`, specs/20260911-
 * 153730-org-signin-dashboard). They are distinct strings and `IPC_VERBS`
 * membership is checked by exact match (`ipc-server.spec.ts`,
 * `panel-surface.spec.ts`, `us4-write-verbs.spec.ts`, `us6-contract-
 * prohibited.spec.ts`, `us7-daemon-verbs.spec.ts` all assert this via
 * `.not.toContain`), so no widening of this list happened. `org.session`
 * still satisfies this rule's INTENT despite the near-miss name: it never
 * returns a token or credential — see `ORG_VERBS`'s own doc comment above.
 */
export const FORBIDDEN_VERBS = [
  'token',
  'getToken',
  'credential',
  'session',
  'exec',
  'spawn',
  'run',
  'writeConfig',
  'installHook',
  'approve',
  'permit',
  'allowAction',
] as const;

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 framing
// ---------------------------------------------------------------------------

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccess {
  jsonrpc: '2.0';
  id: number | string;
  result: unknown;
}

export interface JsonRpcError {
  jsonrpc: '2.0';
  id: number | string | null;
  error: { code: number; message: string; data?: unknown };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

/** The JSON-RPC 2.0 reserved codes this server uses. `-32601` for an
 * unrecognized method is normative, and is what `contracts/acp-extension.md` §0
 * Correction 2 records the ACP SDK doing for the same case. */
export const JSON_RPC = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
} as const;

// ---------------------------------------------------------------------------
// Verb payloads
// ---------------------------------------------------------------------------

/** `status` — the one read the panel makes before anything else.
 *
 * `guardrail` is NOT decoration. `contracts/panel-daemon-ipc.md` requires that
 * guardrail-inactive be VISIBLE rather than inferred: a local PDP is only as
 * strong as the process running it, and FR-040/SC-012 *require* that an
 * investigator can quit Edge and keep working. A panel that could not say
 * "guardrails inactive" would let its absence be assumed. */
export interface StatusResult {
  daemon: { version: string; startedAt: string; pid: number };
  controlPlane: { connected: boolean; lastConnectedAt?: string; reason?: string };
  /** Attached tier per discovered harness (FR-032/FR-033). */
  attach: Array<{ harnessId: string; tier: 'full' | 'default' | 'minimum' | 'detached' }>;
  /**
   * ⚠️ TWO FACTS, NEVER COLLAPSED (T171/T174).
   *
   * `state` is about the RULE SET: is one cached, enabled and fresh? `active`
   * there means "this org has current rules", and it is what
   * `GuardrailRules.state()` answers.
   *
   * `enforcement` is about the MECHANISM: is anything going to consult those
   * rules BEFORE a tool runs? Those are independent, and reporting only the
   * first is how a panel says "Guardrails active — actions your organization
   * prohibits are refused before they run" on a machine where no pre-execution
   * hook is installed and nothing is refused at all. `blocking` requires a real,
   * measured deny path that is really registered right now; everything else,
   * including every unknown, is `advisory`.
   */
  guardrail: {
    state: 'active' | 'inactive' | 'stale';
    asOf?: string;
    enforcement: 'blocking' | 'advisory';
  };
  /** The mirror's position and age. FR-004: local state is marked with its age,
   * never served as current. */
  mirror: { asOfSeq: number; freshnessMs: number };
  /**
   * ⚠️ CAPTURE'S OWN COUNTERS, AND THEY ARE A REQUIREMENT RATHER THAN
   * DIAGNOSTICS (Landfall Edge T058/T059/T065; FR-009's settled drop rule and
   * FR-013's drop-capture-not-the-turn).
   *
   * Three of this feature's decisions are "drop it, and TELL the investigator":
   * an over-redacted entry is dropped rather than published (FR-009), capture is
   * dropped rather than the turn when the channel saturates (FR-013), and the
   * spool refuses at its bound rather than discarding silently (SC-011). Each of
   * those is only acceptable BECAUSE it is visible. Without these numbers, a
   * capture pipeline dropping everything and a capture pipeline that was never
   * attached look identical from the panel, which is exactly the quiet failure
   * FR-012 exists to prevent.
   */
  capture: {
    offered: number;
    spooled: number;
    droppedOverRedacted: number;
    droppedForBackpressure: number;
    refusedSpoolFull: number;
    refusedRedactionViolation: number;
    errors: number;
    /** Which meaningfulness threshold produced `droppedOverRedacted`. On the
     * wire so "the redactor is too aggressive" is answerable without reading
     * the daemon's source. */
    meaningfulnessRuleId: string;
    /** Entries queued and not yet published. */
    pending: number;
  };
  /** FR-010/FR-014: what the last retention pass took while it was still
   * awaiting publication, and the sentence the panel shows the participant.
   * `undefined` when the last pass dropped nothing unpublished. */
  retention?: {
    unpublishedDropped: number;
    oldestDroppedAt?: string;
    newestDroppedAt?: string;
    message: string;
  };
  /** Which control plane the daemon resolved, and from where
   * (specs/20260914-090029-edge-desktop-parity, T008; contracts/self-install.md
   * §1). `bundled` is the packaged default (`Contents/Resources/edge-config.json`),
   * `env` a developer's `LANDFALL_*_BASE`, `options` a test's constructor
   * argument, `unset` the state every sign-in and join throws on. Shown on the
   * panel's Settings page so "which Landfall am I signed into" is answerable
   * without reading a plist. */
  config?: {
    apiBase?: string;
    webBase?: string;
    source: 'options' | 'env' | 'bundled' | 'unset';
  };
  /**
   * WHO THE PANEL IS, as a SUBJECT and never a credential (transport-seam §5).
   * The shared surface derives "me" from the token in the browser
   * (`WarRoomPage.tsx`); the panel has no token, so the daemon states the
   * subject of whichever session it holds — the same `humanActorId` every
   * participant row already carries. `org` when signed in (that session
   * authorizes every call), `incident` for a guest joined by link, `null`
   * for neither. `us6-contract-prohibited.spec.ts` asserts nothing
   * token-shaped ever appears here.
   */
  viewer?: {
    humanActorId: string | null;
    source: 'org' | 'incident' | null;
  };
}

/** Every read carries its age, so the panel can never present stale state as
 * current. This is the shape that makes that structural. */
export interface Aged<T> {
  value: T;
  asOfSeq: number;
  freshnessMs: number;
  /** True when the daemon is not currently connected to the control plane. */
  stale: boolean;
}

/**
 * `Aged<T>`'s sibling for org-wide data (specs/20260911-153730-org-signin-dashboard,
 * research.md R4's corrected decision). `Aged<T>.asOfSeq` is a TIMELINE
 * CURSOR — meaningful for one incident's event log, meaningless for an
 * org-wide list that has no timeline (the org session, the dashboard's
 * incidents/postmortems/members sub-views, the org list). `fetchedAt` plays
 * the same structural role `asOfSeq` does — "how do we know this might be
 * stale" — without pretending a seq exists where none does.
 */
export interface AgedOrg<T> {
  value: T;
  fetchedAt: string;
  freshnessMs: number;
  stale: boolean;
}

/**
 * What crosses the preload bridge.
 *
 * An ENVELOPE rather than a thrown error, because the renderer needs to tell
 * three states apart and only one of them is an exception in the ordinary sense
 * (`contracts/panel-daemon-ipc.md`'s lifecycle table, T055): the daemon is not
 * running; the socket exists but cannot be used; the verb itself failed. A
 * rejected promise carrying a string would collapse the first two into "an
 * error occurred", and "the daemon is not running" and "your XDG_STATE_HOME is
 * too long" send whoever hits them to completely different places.
 */
export type EdgeRpcEnvelope<T = unknown> =
  | { ok: true; result: T }
  | {
      ok: false;
      kind: 'daemon-absent' | 'socket-unusable' | 'verb-failed';
      message: string;
    };

/** What a write verb returns. Rule 3 above: acceptance, never a verdict. */
export interface WriteAck {
  outcome: 'accepted' | 'rejected-locally';
  /** Echoed so the panel can correlate its own optimistic state. */
  idempotencyKey: string;
  /** Present on `rejected-locally`: a short, non-sensitive reason (the spool is
   * full, the daemon has no session yet, redaction refused the text). Never a
   * server verdict, and never a sample of what was refused. */
  reason?: string;
  /**
   * Present only on an `attach`/`detach` naming a HOST (Buzz Desktop, feature
   * 20260905-104436). Not a verdict — the owner's approval arrives through
   * `hosts` — but the two things the panel must show the moment the write is
   * accepted: what to paste into the third party's form, and what the owner
   * does next. Absent for every harness-only write, so rule 3's shape holds.
   */
  hostAttach?: HostAttachAck;
  /**
   * How many values FR-009's redaction removed from what the investigator typed,
   * before this write reached the spool (`write-verbs.ts` rule 4).
   *
   * ⚠️ PRESENT ONLY WHEN SOMETHING WAS ACTUALLY REMOVED, so the ordinary ack
   * keeps rule 3's two-field shape. It is NOT a server verdict — it is local,
   * already applied, and reported for the reason `redact.ts` states as its
   * second earned behaviour: redaction never silently rewrites what somebody
   * wrote, so an over-aggressive detector is visible rather than a mystery about
   * why a teammate's vote reason reads oddly.
   */
  redactionCount?: number;
}

/** `join` — the panel hands over a pasted `/j/<code>`; the daemon redeems it,
 * hydrates the mirror and starts following the room. Returns which incident it
 * is now attached to, and NOTHING ELSE — no token, no session, no claims. */
export interface JoinParams {
  code: string;
  /** Where core-api lives. Configured at install time, not asserted per join —
   * but carried here so a dev build can point at a local control plane without
   * a rebuild. */
  apiBase?: string;
  /** Set when redeeming as a named guest (feature 024, server-gated by the
   * org's `guestJoinEnabled`). */
  guestDisplayName?: string;
}

export interface JoinResult {
  slug: string;
  incidentId: string;
  /** The name the SERVER resolved for this participant. Echoed so the panel can
   * show who it joined as; the panel never asserts it. */
  displayName?: string;
  kind: string;
}

/** The typed parameter shapes, so the panel and the daemon agree in one place.
 * Each reuses the `libs/contracts` DTO the server validates, minus nothing —
 * the panel builds exactly the body that will be published. */
export interface WriteParams {
  vote: { proposalId: string } & HumanVote;
  proposeOpen: OpenProposal;
  proposeWithdraw: { proposalId: string } & WithdrawProposal;
  lineClaim: ClaimLine;
  lineRelease: { claimId: string } & ReleaseLine;
  lineTransferConfirm: { claimId: string } & TransferLine;
  attach: {
    harnessId: string;
    tier: 'full' | 'default' | 'minimum';
    idempotencyKey: string;
    /** A third-party HOST that spawns Edge (`'buzz'`), with the channel the
     * agent is drafted into. Absent for a plain harness attach. */
    host?: string;
    channelId?: string;
  };
  detach: { harnessId: string; idempotencyKey: string; host?: string };
  /** Self-install §3. `harnessId` names which harness the CLI registers
   * itself with once placed; omitted, it registers none (the binary only). */
  installComponent: { id: InstallableComponent; harnessId?: string; idempotencyKey: string };
}

/**
 * What an `attach` naming a host hands back (feature 20260905-104436, T037;
 * one owner action since specs/20260914-090029-edge-desktop-parity T099,
 * contracts/buzz-one-action.md §2).
 *
 * `state` is `pending` until the daemon's read-only poll sees the owner's
 * imported agent naming `landfall-edge`, then `verified`. While pending, the
 * daemon has written its own import snapshot (`snapshotPath`, revealed in
 * Finder) and the sheet shows `instruction`, one sentence; nothing is typed.
 * Edge never writes into the third party itself (FR-036 by construction).
 */
export interface HostAttachAck {
  hostId: string;
  state: 'pending' | 'verified' | 'failed' | 'detached';
  /** The one sentence the sheet shows while pending. */
  instruction?: string;
  /** Edge's own snapshot file, for the sheet's "Show file" button. */
  snapshotPath?: string;
  nextStep?: string;
  /** On detach: the one command the OWNER runs, since Edge cannot and must not
   * stop a process the third party supervises. */
  ownerStep?: string;
  detail?: string;
}

/** One attach host as the `hosts` read verb reports it. */
export interface AttachHostStatus {
  hostId: string;
  displayName: string;
  installed: boolean;
  /** Why not, when `installed` is false. */
  reason?: string;
  /** The attachment on THIS machine, if any. `channelId` is filled only
   * when the host's own file reports one (buzz-one-action §1). */
  attachment?: {
    state: 'pending' | 'verified';
    channelId?: string;
    agentPubkey?: string;
    displayName?: string;
    verifiedAt?: string;
  };
  /** While `pending`: the one sentence and the snapshot file, repeated here
   * so a panel reopened mid-flow can still show them (buzz-one-action §2). */
  instruction?: string;
  snapshotPath?: string;
}

/** `search` — one query against the room, answered by the control plane's own
 * search route. NOT a mirror read; see `TOOL_VERBS`. */
export interface SearchParams {
  query: string;
}

export interface SearchResult {
  hits: unknown[];
}

/**
 * `contribute` — one contribution onto the outbound spool, in the shipped
 * `POST …/edge/contributions` shape. Redacted before it is durable, deduped on
 * key or content, staged server-side through the admission gate.
 */
export interface ContributeParams {
  kind: 'finding' | 'note' | 'action';
  /** `finding`/`note`: what was found or noted. */
  text?: string;
  confidence?: 'low' | 'medium' | 'high';
  resource?: string;
  provenance?: unknown[];
  /** `action`: a propose-only remediation suggestion for a HUMAN to apply. */
  description?: string;
  dryRunPreview?: string;
  idempotencyKey?: string;
}

export type ContributeAck =
  | { outcome: 'accepted'; id: string; redactionCount: number }
  | { outcome: 'duplicate'; id: string }
  | { outcome: 'refused'; reason: string };

/**
 * `signals.catalog`: the incident-scoped source catalog for the joined
 * incident, answered by the control plane. One entry per connected source
 * (`ConnectedPlugin` in `@landfall/signals`: `source`, `kinds`, `operations`,
 * and the connection/account hints an agent passes back on a query).
 * Typed structurally here so this package does not import `@landfall/signals`.
 */
export type SignalsCatalogParams = Record<string, never>;

export interface SignalsCatalogEntry {
  source: string;
  kinds: string[];
  operations: Array<{ operation: string; description: string; params: Record<string, string>; kind: string; [k: string]: unknown }>;
  connectionId?: string;
  label?: string;
  accountId?: string;
  contextHint?: string;
  [k: string]: unknown;
}

export type SignalsCatalogResult = SignalsCatalogEntry[];

/**
 * `signals.query`: one read against one source of the joined incident, in
 * the shipped `POST …/plugins/:source/invoke` body shape. `connection` and
 * `account` are the catalog entry's `connectionId`/`accountId`, required only
 * when the organization has more than one; the server refuses an ambiguous
 * or unknown one rather than guessing.
 */
export interface SignalsQueryParams {
  source: string;
  operation: string;
  params?: Record<string, unknown>;
  connection?: string;
  account?: string;
}

/** The provider's `RawResult` envelope, verbatim: `partial: true` plus `error`
 * is a degraded read, never a refusal (a refusal is a thrown error). */
export interface SignalsQueryResult {
  source: string;
  operation: string;
  params: Record<string, unknown>;
  fetchedAt: string;
  raw: unknown;
  partial?: boolean;
  error?: string;
}

/** `hookEvent` — one raw post-execution delivery from a harness hook.
 *
 * The payload is passed through UNINTERPRETED. `capture/hooks/index.ts` owns
 * every per-host shape (`normalizeHookEvent`), and a bridge that pre-digested it
 * would be a second, drifting copy of that knowledge running outside the
 * daemon's tests. */
export interface HookEventParams {
  host: string;
  event: string;
  payload: unknown;
}

/** What the daemon accepted. `0` is an ordinary answer — an event this host does
 * not treat as post-execution, or capture dropped for backpressure (FR-013) —
 * and both are already counted in `StatusResult.capture`. */
export interface HookEventAck {
  accepted: number;
}

/**
 * `hookGate` — one raw PRE-execution delivery, awaiting a verdict.
 *
 * Same passthrough discipline as {@link HookEventParams}: the payload is
 * UNINTERPRETED here. `capture/hooks/index.ts` owns every per-host shape
 * (`normalizeGateEvent`), and a bridge that pre-digested it would be a second,
 * drifting copy of that knowledge running outside the daemon's tests — with the
 * added cost that the copy would be deciding whether a destructive action runs.
 */
export interface HookGateParams {
  host: string;
  event: string;
  payload: unknown;
}

/**
 * The verdict the hook process relays back to the harness (FR-037, T174).
 *
 * ⚠️ THE EXIT CODE IS ON THE WIRE, DELIBERATELY, AND THE BRIDGE STILL RE-CHECKS
 * IT. It is here because the DAEMON owns the enforcement decision — an advisory
 * session must be structurally incapable of emitting a blocking code, and
 * `guardrails/hook-gate.ts` is where that invariant is written and tested. It is
 * re-checked at the bridge because what arrives over a socket is untrusted
 * input: a `deny` carrying exit 0 would be a refusal that does not refuse, which
 * is the exact failure class this whole path exists to remove.
 */
export interface HookGateVerdictResult {
  /** `deny` only from a `blocking` session whose PDP refused. `warn` is an
   * advisory session's refusal: recorded, surfaced, and NOT stopped. */
  action: 'allow' | 'deny' | 'warn';
  /** `0` allows; `2` is what Claude Code reads as a block. */
  exitCode: 0 | 2;
  /** The sentence shown to the agent. Present on `deny` and `warn`. */
  message?: string;
  /** Which enforcement this session actually has, so an agent is never told it
   * was blocked by something that did not block it. */
  enforcement: string;
  /** The PDP outcome behind the verdict, for the bridge's stderr diagnostics and
   * for a caller that wants the reason without re-deriving it. */
  outcome: string;
}

/**
 * `captureEvent` — one ALREADY-NORMALIZED capture event from the Full tier's ACP
 * tap (`acp/capture-tap.ts`).
 *
 * ⚠️ IT IS NOT `hookEvent` AND MUST NOT BE FOLDED INTO IT. `hookEvent` carries a
 * RAW per-host hook payload and the daemon normalizes it through
 * `capture/hooks/`, because those three shapes differ and only the daemon should
 * know how. An ACP `session/update` went through no hook adapter at all — it is
 * host-agnostic by construction, which is the whole reason the Full tier is
 * worth building — so it arrives already reduced to the closed set of fields
 * `classify.ts` consumes. Routing it through `normalizeHookEvent` would ask a
 * per-host adapter to re-parse a shape no host produces, and it would silently
 * yield nothing.
 */
export interface CaptureEventParams {
  /** A `HarnessEvent`, re-validated field by field on arrival — see
   * `ipc/acp-verbs.ts`. Nothing outside the closed set survives the crossing. */
  event: Record<string, unknown>;
}

/** How many events the pipeline accepted: `1`, or `0` for an event that failed
 * validation or that capture dropped for backpressure (FR-013). Both are
 * ordinary answers, and both are already counted in `StatusResult.capture`. */
export interface CaptureEventAck {
  accepted: number;
}

/**
 * `guardrailDecision` — one Full-tier PDP decision, on its way to the audit and
 * room-visible path (FR-038).
 *
 * ⚠️ THE DECISION IS ALREADY MADE AND ALREADY ENFORCED WHEN THIS IS CALLED. See
 * `ACP_VERBS` above for why that is not an approval verb in disguise. The wire
 * shape is deliberately spelled out here rather than imported from
 * `guardrails/pdp.ts`: it arrives over a socket, so it is untrusted input to be
 * re-validated, not a typed object to be believed.
 */
export interface GuardrailDecisionParams {
  decision: {
    outcome: string;
    classification?: string;
    ruleId?: string;
    reason?: string;
    integrityRefusal?: boolean;
    enforcement: string;
  };
  /**
   * The tool's NAME, and deliberately nothing else — no command, no path, no
   * arguments. `guardrails/classify.ts`'s header is the governing rule: no field
   * in a decision record is wide enough to hold a command line, and the name is
   * sanitized to a bare identifier again on the daemon's side before it reaches
   * the hash-chained log.
   */
  call?: { name?: string };
}

/** Acceptance, never a verdict — `WriteAck`'s rule 3, applied to the one thing
 * that is not a panel write. `not-recorded` is an ORDINARY outcome: a
 * `held-for-human` decision belongs to the human's identity (T166), and a
 * decision taken before any room was joined has no timeline to land on. */
export interface GuardrailDecisionAck {
  outcome: 'queued' | 'not-recorded' | 'refused';
  reason?: string;
}
