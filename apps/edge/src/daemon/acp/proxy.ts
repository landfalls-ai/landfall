// proxy.ts — the Full tier's forwarding layer (Landfall Edge T149;
// `contracts/acp-extension.md` §0 Correction 1, §2, §4, §5, §6).
//
// ⚠️ THIS IS A BUILD, NOT THE FILLING OF A STANDARD PROTOCOL ROLE, AND THE
// PLAN'S CONSTITUTION CHECK SAYS SO RATHER THAN BORROWING CREDIT FOR IT.
// **ACP v1 defines no proxy role.** Grepping the pinned
// `@agentclientprotocol/sdk@1.4.0` for `proxy/` returns ZERO methods across
// `schema/schema.json`, `schema/v2/schema.unstable.json` and all of `dist/`; the
// only occurrences of the word in the whole package are 18 instances of
// *proxying* inside boilerplate `_meta` descriptions, and `Conductor` appears
// zero times. A proxy role is an RFD-stage concept with Rust-only conveniences.
// What the protocol genuinely supplies — and what keeps this a MODEST build — is
// both halves of the pipe on the stable `"."` entrypoint (`AgentSideConnection`,
// `ClientSideConnection implements Agent`, `ndJsonStream`) plus the three hooks
// this design hangs off: `session/request_permission` points agent→client,
// `mcpServers` at `session/new` gives zero-config tool wiring, and
// `promptCapabilities.embeddedContext` gives a standard context channel. The
// forwarding between the two connection classes is ours to write and to test.
//
// ⚠️ THE ROLES, WHICH SPEC APPENDIX A2 STATES BACKWARDS (§0 Correction 1):
//
//     investigator's editor / ACP client
//               │   Edge presents itself as an AGENT   (AgentSideConnection)
//               ▼
//        ┌──────────────────────────────┐
//        │  Landfall Edge — ACP proxy   │  never the agent itself (A2)
//        └──────────────────────────────┘
//               │   Edge functions as a CLIENT         (ClientSideConnection)
//               ▼
//        harness ACP adapter subprocess (spawned, stdio)
//
// ⚠️ EVERY FRAME STAYS ON ONE MACHINE. THE ONLY NETWORK HOP IS EDGE'S OWN
// OUTBOUND CONTROL-PLANE CONNECTION. That boundary is a HARD CONSTRAINT, not a
// deployment detail: a later "just proxy ACP to the server" shortcut would
// reintroduce `specs/OPEN-WORK.md` gap #7's blocker — the reason feature 033 was
// killed. `us6-contract-prohibited.spec.ts` asserts this file opens no socket,
// imports no HTTP/WS transport, and touches none of the SDK's `./experimental/`
// entrypoints.
//
// ── WHAT THIS FILE DOES AND DOES NOT DECIDE ────────────────────────────────
//
// It forwards, and at four points it does something else, each of which lives in
// its own module so this one stays reviewable as a pipe:
//
//   initialize      record what the adapter advertised (`capabilities.ts`),
//                   advertise `subagent-transcript` toward it (§1)
//   session/new     declare Landfall's MCP server (`mcp-servers.ts`) and the
//                   standing frame (`session-new.ts`)
//   session/prompt  splice the inbound context block (`context-block.ts`) and
//                   mark the turn boundary FR-021 depends on
//   request_permission   ask the local PDP (`guardrails/pdp.ts`)
//
// Everything else is a pass-through, and pass-through means BY REFERENCE: FR-035
// forbids modifying the investigator's prompt content or the agent's output, and
// the cheapest way to keep that true is never to construct a replacement for
// either.
import {
  RequestError,
  type Agent,
  type Client,
  InitializeRequest,
  InitializeResponse,
  NewSessionRequest,
  NewSessionResponse,
  PromptRequest,
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionNotification,
} from '@agentclientprotocol/sdk';
import type { IncidentDelivery } from '@landfall/contracts';

import type { HarnessEvent } from '../capture/classify';
import { decidePermission, refusalMeta, type PdpDecision, type PdpOptions } from '../guardrails/pdp';
import { NO_ADAPTER_CAPABILITIES, readAdapterCapabilities, type AdapterCapabilityRecord } from './capabilities';
import { buildContextBlock, contextDegradation, withContextBlock, type ContextDegradation } from './context-block';
import { tapSessionUpdate } from './capture-tap';
import { landfallMcpServer, withLandfallMcpServer, type LandfallMcpServerInput } from './mcp-servers';
import { buildSessionFraming, withSessionFraming, type SessionFramingInput } from './session-new';
import { noticeBlock } from './notices';
import type { ResourceContentBlock } from './context-block';

/**
 * The `_meta` capability §1 requires Edge advertise as a CLIENT, so nested
 * subagent transcripts are not flattened onto the root session.
 *
 * DRAFT and bilateral: Edge advertising it is necessary and not sufficient. When
 * the adapter does not reciprocate, `capture-tap.ts` reports the flattening
 * rather than absorbing it.
 */
export const SUBAGENT_TRANSCRIPT_CAPABILITY = 'subagent-transcript';

/** Edge's own identity, advertised toward the adapter under a namespaced key. */
export const EDGE_META_NAMESPACE = 'ai.landfalls.edge';

/**
 * The adapter-facing half: everything Edge CALLS on the adapter.
 *
 * Structurally typed rather than `ClientSideConnection`, for the reason
 * `interrupt.ts` gives for its own port: it keeps the forwarding logic testable
 * against a fake without spawning a real adapter, and it makes the surface Edge
 * uses ENUMERABLE FROM SOURCE — which is what the prohibited-by-contract
 * assertions read.
 */
export interface AdapterSide extends Agent {
  request?(method: string, params?: unknown): Promise<unknown>;
  notify?(method: string, params?: unknown): Promise<void>;
}

/** The editor-facing half: everything Edge CALLS on the editor. */
export interface EditorSide {
  sessionUpdate(params: SessionNotification): Promise<void>;
  requestPermission(params: RequestPermissionRequest): Promise<RequestPermissionResponse>;
}

export interface AcpProxyOptions {
  /** The harness this session fronts, and the adapter pin (T150). Recorded on
   * the session so an attach failure NAMES THE PIN. */
  harnessId: string;
  adapterVersion: string;
  /** The guardrail PDP's inputs (T160/T174). Read per call — a rule set
   * refreshed mid-session takes effect on the next tool call, and an enforcement
   * mode is a fact about the session rather than about this object. */
  pdp: () => PdpOptions;
  /** Everything needed to declare Landfall's own MCP server (T168). `incidentId`
   * and `slug` here are the values at construction; when {@link getIncident} is
   * supplied it wins, per session and per prompt. */
  mcpServer: LandfallMcpServerInput;
  /**
   * ⚠️ REBIND (feature 20260905-104436, T032; spec FR-008). The incident this
   * session is bound to, read PER `session/new` AND PER `session/prompt` rather
   * than frozen at construction. A Buzz-spawned session starts before any join
   * — the `/j/` link arrives INSIDE a prompt — so a proxy that captured
   * `incidentId` once would carry an empty incident for the life of the
   * process, and every context block and MCP declaration after the join would
   * name nothing. `refreshIncident` is awaited first so the caller can re-read
   * the daemon; it MUST NOT throw when the daemon is absent.
   */
  getIncident?: () => { incidentId: string; slug: string };
  refreshIncident?: () => Promise<void>;
  /**
   * The daemon cannot be reached (feature 20260905-104436, T033; FR-009). When
   * true, the FIRST prompt of each session carries an in-band notice that
   * capture and the guardrail are off — once per session, never per prompt.
   */
  daemonAbsent?: () => boolean;
  /**
   * Further in-band notices for THIS session's next prompt (PR #2185 review):
   * the daemon-error and rebound sentences `acp-agent/main.ts` decides on,
   * with the once-per-session / once-per-change bookkeeping kept where the
   * facts are. Called after the daemon-absent notice, per prompt; an empty
   * array is the normal answer.
   */
  extraNotices?: (sessionId: string) => ResourceContentBlock[];
  /**
   * A HOST gate (feature 20260905-104436, T038; FR-010). Called on every
   * `session/new` with the request; a returned string is the reason this
   * session is refused — the `session/new` fails with it, so the host logs the
   * sentence and no adapter session is ever created. `undefined` admits.
   */
  hostGate?: (params: NewSessionRequest) => string | undefined;
  /** The standing session frame (T156). */
  framing: Omit<SessionFramingInput, 'attachTier'>;
  /** What is waiting for a turn boundary. Drained on the NEXT prompt (FR-021);
   * `DeliverySurface` owns the queue and this asks it. */
  drainForNextTurn: () => IncidentDelivery[];
  /** Capture (T158). Called with normalized events; MUST return immediately —
   * FR-013. */
  onCapture?: (event: HarnessEvent) => void;
  /** A decided permission, for the audit/room-visible path (T162/T164/T165). */
  onDecision?: (decision: PdpDecision, call: { name?: string; command?: string }) => void;
  /** T155's degradation, recorded and surfaced rather than silently assumed. */
  onDegradation?: (degradation: ContextDegradation) => void;
  /** Turn boundaries, so `DeliverySurface` can hold `next-turn` entries. */
  onTurnStart?: () => void;
  onTurnEnd?: () => void;
  /** Mirror freshness for FR-004's stale marker on the context block. */
  freshness?: () => { freshnessMs: number; stale: boolean };
  /**
   * ⚠️ FREEZE-ON-CLOSE (T175; spec.md:229's edge case *"an incident is closed
   * while an investigator's agent is mid-turn"*).
   *
   * When the incident closes, Landfall stops CONTRIBUTING to the session — no
   * context block, no interrupt — and does NOTHING ELSE. Specifically it does
   * not cancel the running turn, does not refuse the prompt, and does not
   * detach: the investigator is mid-thought in their own agent, and a closed
   * incident is Landfall's state change, not theirs. A freeze that cancelled the
   * turn would make "somebody resolved the incident" indistinguishable from
   * "your harness crashed", which is the failure SC-012 exists to prevent
   * arriving from the opposite direction.
   *
   * Absent means never frozen.
   */
  frozen?: () => boolean;
  log?: (message: string, error?: unknown) => void;
}

/**
 * The forwarding layer.
 *
 * ⚠️ IT HOLDS NO MODEL CREDENTIAL, ORIGINATES NO MODEL CALL, AND IS NOT IN THE
 * PATH OF MODEL API TRAFFIC (FR-034, §8). The adapter talks to the model; Edge
 * talks to the adapter. Nothing in this class constructs a provider client,
 * reads an API key, or knows a model name.
 */
export class AcpProxy {
  private adapter?: AdapterSide;
  private editor?: EditorSide;
  private capabilities: AdapterCapabilityRecord = NO_ADAPTER_CAPABILITIES;
  private subagentTranscriptNegotiated = false;
  /** Turns currently running, by session id. FR-021's boundary, tracked here
   * because the prompt round trip is the only place both edges are visible. */
  private readonly activeTurns = new Set<string>();
  /**
   * ⚠️ HOW MANY `session/request_permission` REQUESTS THIS SESSION HAS ACTUALLY
   * SEEN (T145). Not a metric — the evidence.
   *
   * The guardrail can fail OPEN, SILENTLY, and this repo already found the
   * defect once: the Claude adapter passes `settingSources:
   * ['user','project','local']`, so a responder's own `allowedTools` allow-rules
   * auto-approve BEFORE `canUseTool` is consulted, and
   * `tools/spikes/agent-sdk-streaming/FINDINGS.md` §3 measured FOUR TOOL CALLS
   * RUNNING UNBROKERED. A zero here after a turn that used tools does not mean
   * "nothing needed permission"; it means the PDP was never asked, and the
   * guardrail is not live. `attach-probe.ts` is what turns that into a verdict.
   */
  private permissionsObserved = 0;
  /** How many `session/update` notifications carried a subagent id while the
   * bilateral capability was NOT negotiated (§1) — i.e. child interactions
   * arriving FLATTENED onto the root session. Reported rather than absorbed. */
  private flattenedSubagentUpdates = 0;
  /** Sessions that have already carried the daemon-absent notice (T033). */
  private readonly noticedAbsent = new Set<string>();

  constructor(private readonly options: AcpProxyOptions) {}

  /** Bind the two halves. Separate from the constructor because each connection
   * class needs a handler factory that closes over THIS object — the SDK's own
   * `toAgent`/`toClient` shape. */
  bind(parts: { adapter?: AdapterSide; editor?: EditorSide }): void {
    if (parts.adapter) this.adapter = parts.adapter;
    if (parts.editor) this.editor = parts.editor;
  }

  /** The incident this proxy currently names — the rebind seam (T032). */
  private incident(): { incidentId: string; slug: string } {
    return this.options.getIncident?.() ?? {
      incidentId: this.options.mcpServer.incidentId,
      slug: this.options.mcpServer.slug,
    };
  }

  /** What the adapter advertised, as recorded at `initialize` (T151). */
  get adapterCapabilities(): AdapterCapabilityRecord {
    return this.capabilities;
  }

  /** True while the named session has a turn in flight. */
  isTurnActive(sessionId: string): boolean {
    return this.activeTurns.has(sessionId);
  }

  /** T145's evidence: how many permission requests the adapter has actually
   * asked this proxy. See {@link permissionsObserved}. */
  get observedPermissionRequests(): number {
    return this.permissionsObserved;
  }

  /** Whether the DRAFT `subagent-transcript` capability was reciprocated (§1). */
  get subagentTranscriptsNegotiated(): boolean {
    return this.subagentTranscriptNegotiated;
  }

  /** Updates that arrived FLATTENED because the capability above was not
   * negotiated. Non-zero means a subagent-heavy investigation is being captured
   * with its structure lost — reported, never absorbed. */
  get flattenedSubagentCount(): number {
    return this.flattenedSubagentUpdates;
  }

  // -------------------------------------------------------------------------
  // Editor → Edge → adapter (Edge as AGENT toward the editor)
  // -------------------------------------------------------------------------

  /**
   * The `Agent` handlers Edge presents to the editor.
   *
   * ⚠️ EVERY OPTIONAL METHOD IS FORWARDED CONDITIONALLY, ON THE ADAPTER'S
   * ACTUAL SUPPORT. Declaring a handler for something the adapter does not
   * implement would make Edge answer for a capability it cannot deliver — the
   * editor would call `session/load` on a proxy that advertises it and get an
   * error from a layer that should have been transparent.
   */
  agentHandlers(): Agent {
    const handlers: Agent = {
      initialize: (params) => this.onInitialize(params),
      newSession: (params) => this.onNewSession(params),
      authenticate: (params) => this.requireAdapter().authenticate(params),
      prompt: (params) => this.onPrompt(params),
      cancel: (params) => this.requireAdapter().cancel(params),
    };

    // Pass-throughs that exist only when the adapter has them.
    const adapter = this.adapter;
    if (adapter?.loadSession) handlers.loadSession = (params) => adapter.loadSession!(params);
    if (adapter?.setSessionMode) handlers.setSessionMode = (params) => adapter.setSessionMode!(params);
    if (adapter?.listSessions) handlers.listSessions = (params) => adapter.listSessions!(params);
    if (adapter?.closeSession) handlers.closeSession = (params) => adapter.closeSession!(params);
    if (adapter?.logout) handlers.logout = (params) => adapter.logout!(params);
    return handlers;
  }

  /**
   * `initialize` (§1).
   *
   * Toward the ADAPTER: Edge's own client capabilities, plus the DRAFT
   * `subagent-transcript` capability and a namespaced identity block.
   * Toward the EDITOR: the adapter's own `agentCapabilities`, FORWARDED — never
   * invented (`capabilities.ts`).
   */
  private async onInitialize(params: InitializeRequest): Promise<InitializeResponse> {
    const clientCapabilities = {
      ...(params.clientCapabilities ?? {}),
      _meta: {
        ...((params.clientCapabilities?._meta ?? {}) as Record<string, unknown>),
        [SUBAGENT_TRANSCRIPT_CAPABILITY]: true,
        [EDGE_META_NAMESPACE]: {
          attachTier: 'full',
          harnessId: this.options.harnessId,
          incidentId: this.incident().incidentId,
        },
      },
    };

    const response = await this.requireAdapter().initialize({ ...params, clientCapabilities });
    this.capabilities = readAdapterCapabilities(response, {
      harnessId: this.options.harnessId,
      adapterVersion: this.options.adapterVersion,
    });
    const meta = (response._meta ?? {}) as Record<string, unknown>;
    this.subagentTranscriptNegotiated = meta[SUBAGENT_TRANSCRIPT_CAPABILITY] === true;

    // Forwarded whole. Edge adds nothing to `agentCapabilities` — see
    // `capabilities.ts`'s `capabilitiesTowardEditor`.
    return response;
  }

  /**
   * `session/new` (§6, §2's standing context).
   *
   * ⚠️ THE INVESTIGATOR'S OWN DECLARED SERVERS ARE FORWARDED UNCHANGED ALONGSIDE
   * LANDFALL'S — never removed, never rewritten (FR-036).
   */
  private async onNewSession(params: NewSessionRequest): Promise<NewSessionResponse> {
    // T032: re-read the binding before declaring the MCP server, so a join that
    // happened since construction is what this session's tools point at. This
    // is ALSO where the caller learns whether the machine is attached to a host
    // (one daemon read per session), which the gate below consults.
    await this.options.refreshIncident?.();
    // T038: a host that spawned this process without an attachment on this
    // machine is refused HERE, before an adapter session exists, with the
    // reason as the error the host logs.
    const refusal = this.options.hostGate?.(params);
    if (refusal) {
      this.options.log?.(refusal);
      // A `RequestError` rather than a bare `Error`: the SDK maps an unknown
      // exception to "Internal error" and DROPS the message, and the whole
      // point of refusing here is that the host's log names why.
      throw new RequestError(-32000, refusal);
    }
    const incident = this.incident();
    // `framing` is spread here, per session: a caller that wants the reference
    // to follow a rebind supplies it as a getter (`acp-agent/main.ts` does).
    const framing = buildSessionFraming({ ...this.options.framing, attachTier: 'full' });
    return this.requireAdapter().newSession({
      ...params,
      mcpServers: withLandfallMcpServer(
        params.mcpServers,
        landfallMcpServer({ ...this.options.mcpServer, incidentId: incident.incidentId, slug: incident.slug }),
      ),
      _meta: withSessionFraming(params._meta, framing),
    });
  }

  /**
   * `session/prompt` (§2, FR-021, FR-035).
   *
   * ⚠️ THE INVESTIGATOR'S OWN CONTENT BLOCKS PASS THROUGH BY REFERENCE. This
   * builds a NEW array with one element added; it never maps, rewrites or
   * normalizes an element the editor supplied. `us6-sentinel-roundtrip.spec.ts`
   * asserts identity (`toBe`) on every original element rather than deep
   * equality — a rewrite producing an equal-looking object passes `toEqual` and
   * is still FR-035's violation.
   *
   * ⚠️ AND THE TURN BOUNDARY IS MARKED AROUND THE WHOLE ROUND TRIP, INCLUDING
   * ITS FAILURE PATH. A turn that ends by throwing is still a turn that ended;
   * without the `finally`, one adapter error would leave `next-turn` deliveries
   * held forever and FR-021 would read as "delivery stopped".
   */
  private async onPrompt(params: PromptRequest): Promise<PromptResponse> {
    // T032: the binding is re-read per prompt, because a Buzz-spawned session's
    // join arrives inside a prompt and the NEXT prompt must carry that room.
    await this.options.refreshIncident?.();
    const incident = this.incident();

    // ⚠️ FREEZE-ON-CLOSE, AND IT IS AN OMISSION RATHER THAN AN INTERVENTION
    // (T175). A closed incident means Landfall stops adding to the session. The
    // prompt still goes through, unmodified, and the turn still completes — the
    // investigator keeps working in their own agent, which is the whole of
    // FR-040 and SC-012. The queue is deliberately NOT drained here: entries
    // held for a next turn stay held rather than being consumed by a prompt that
    // will not carry them.
    const drained = this.options.frozen?.() === true ? [] : this.options.drainForNextTurn();
    const freshness = this.options.freshness?.();
    const built = buildContextBlock({
      incidentId: incident.incidentId,
      deliveries: drained,
      embeddedContext: this.capabilities.embeddedContext,
      ...(freshness ? { freshnessMs: freshness.freshnessMs, stale: freshness.stale } : {}),
    });

    if (built.suppressedBy === 'capability' && drained.length > 0) {
      // T155: RECORDED and SURFACED. Never a silent assumption of delivery.
      this.options.onDegradation?.(
        contextDegradation(
          { harnessId: this.capabilities.harnessId, adapterVersion: this.capabilities.adapterVersion },
          drained.length,
        ),
      );
    }

    let prompt = withContextBlock(params.prompt ?? [], built.block);

    // T033: the daemon-absent notice, ONCE per session and only while the
    // condition holds. Prepended the same way the context block is — one
    // element added, nothing the investigator sent is touched (FR-035). (A host
    // refusal never reaches a prompt: `onNewSession` fails the session first.)
    if (this.options.daemonAbsent?.() === true && !this.noticedAbsent.has(params.sessionId)) {
      this.noticedAbsent.add(params.sessionId);
      prompt = [noticeBlock('daemon-absent'), ...prompt];
    }
    const extra = this.options.extraNotices?.(params.sessionId) ?? [];
    if (extra.length > 0) prompt = [...extra, ...prompt];

    const outbound: PromptRequest = {
      ...params,
      prompt: prompt as PromptRequest['prompt'],
      ...(built.meta
        ? { _meta: { ...((params._meta ?? {}) as Record<string, unknown>), ...built.meta } }
        : {}),
    };

    this.activeTurns.add(params.sessionId);
    this.options.onTurnStart?.();
    try {
      return await this.requireAdapter().prompt(outbound);
    } finally {
      this.activeTurns.delete(params.sessionId);
      this.options.onTurnEnd?.();
    }
  }

  // -------------------------------------------------------------------------
  // Adapter → Edge → editor (Edge as CLIENT toward the adapter)
  // -------------------------------------------------------------------------

  /**
   * The `Client` handlers Edge presents to the adapter.
   *
   * ⚠️ `sessionUpdate` FORWARDS FIRST AND TAPS SECOND, AND THE ORDER IS THE
   * REQUIREMENT (§4). Capture is a side effect and must never sit in the
   * forwarding path; tapping first would put a synchronous classification in
   * front of every token the investigator sees.
   */
  clientHandlers(): Client {
    return {
      sessionUpdate: async (params) => {
        // Forward UNCHANGED, by reference, and await it — the editor's own
        // notification ordering is its business, not something to reorder here.
        await this.requireEditor().sessionUpdate(params);
        this.tap(params);
      },
      requestPermission: (params) => this.onRequestPermission(params),
    };
  }

  /** The capture tap. Wrapped so a capture failure can never surface as a
   * forwarding failure — FR-013, and the reason this is called AFTER the await
   * rather than before it. */
  private tap(params: SessionNotification): void {
    try {
      const result = tapSessionUpdate(params, {
        harnessId: this.options.harnessId,
        subagentTranscriptNegotiated: this.subagentTranscriptNegotiated,
      });
      if (result.flattenedSubagent) this.flattenedSubagentUpdates += 1;
      if (!this.options.onCapture) return;
      for (const event of result.events) this.options.onCapture(event);
    } catch (error) {
      this.options.log?.('acp: capture tap failed; the forward was unaffected', error);
    }
  }

  /**
   * `session/request_permission` (§5, FR-037/FR-038).
   *
   * ⚠️ THE PDP IS ASKED FIRST AND LOCALLY, WITH NO NETWORK ON THE PATH. Three
   * outcomes, and each maps to one of the adapter's OWN options rather than to
   * an invented response shape — the adapter defines what "allow" and "reject"
   * mean for its own tool call, and Edge picks one of the offered kinds.
   *
   * ⚠️ A `require-human` RULE IS FORWARDED TO THE EDITOR, NOT ANSWERED HERE
   * (T166, US6 AC3). Edge holds the request open and passes the question on;
   * the human's answer is recorded against THEIR identity by the approval path.
   * Answering it here — in either direction — would be an automated approval,
   * which Principle V forbids outright.
   *
   * ⚠️ AND WHEN THE PDP DOES NOT APPLY, THE REQUEST IS FORWARDED UNTOUCHED. A
   * read is not a guardrail question, and a proxy that answered every permission
   * request itself would take the human out of decisions Landfall has no policy
   * about.
   */
  private async onRequestPermission(
    params: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    // T145's evidence, counted BEFORE anything can throw or return early: the
    // question being ASKED is the fact being asserted, independently of how it
    // is answered.
    this.permissionsObserved += 1;

    const call = readToolCall(params);
    const decision = decidePermission(call, this.options.pdp());

    if (decision.outcome !== 'not-applicable') {
      // Recorded for BOTH outcomes — FR-038's "every permission decision".
      this.options.onDecision?.(decision, call);
    }

    if (decision.outcome === 'refuse' && decision.enforcement === 'blocking') {
      const option = pickOption(params, 'reject');
      if (option) {
        return {
          outcome: { outcome: 'selected', optionId: option },
          // The agent is TOLD WHY, through a field it already reads (FR-037).
          _meta: refusalMeta(decision, {
            incidentId: this.incident().incidentId,
            decidedOffline: false,
          }),
        } as RequestPermissionResponse;
      }
      // ⚠️ NO REJECT OPTION MEANS THE ADAPTER OFFERED NONE — the refusal is
      // recorded and the question goes to the human rather than being silently
      // dropped or answered by picking an allow option "to keep things moving".
      this.options.log?.(
        'acp: a guardrail refused a tool call but the adapter offered no reject option; asking the investigator',
      );
    }

    return this.requireEditor().requestPermission(params);
  }

  private requireAdapter(): AdapterSide {
    if (!this.adapter) throw new Error('acp: no adapter is bound to this proxy');
    return this.adapter;
  }

  private requireEditor(): EditorSide {
    if (!this.editor) throw new Error('acp: no editor is bound to this proxy');
    return this.editor;
  }
}

/**
 * Read the tool call out of a permission request.
 *
 * ⚠️ THE COMMAND IS READ AND IS NOT RETAINED. It goes straight into
 * `classifyToolCall`, which returns one enum member; nothing on the returned
 * object is stored, published or audited (`guardrails/classify.ts`'s header).
 */
function readToolCall(params: RequestPermissionRequest): { name?: string; kind?: string; command?: string; path?: string } {
  const toolCall = (params.toolCall ?? {}) as Record<string, unknown>;
  const rawInput = (toolCall.rawInput ?? {}) as Record<string, unknown>;
  const locations = Array.isArray(toolCall.locations) ? toolCall.locations : [];
  const first = locations[0] as { path?: unknown } | undefined;
  return {
    ...(typeof toolCall.name === 'string' ? { name: toolCall.name } : {}),
    ...(typeof toolCall.kind === 'string' ? { kind: toolCall.kind } : {}),
    ...(typeof rawInput.command === 'string' ? { command: rawInput.command } : {}),
    ...(typeof rawInput.file_path === 'string'
      ? { path: rawInput.file_path }
      : typeof rawInput.path === 'string'
        ? { path: rawInput.path }
        : typeof first?.path === 'string'
          ? { path: first.path }
          : {}),
  };
}

/**
 * Pick one of the ADAPTER'S OWN offered options by kind.
 *
 * ⚠️ NEVER AN INVENTED OPTION ID. ACP lets the agent define the options for its
 * own tool call; a proxy that returned an id the adapter never offered would get
 * an error back, mid-turn, from a layer that is supposed to be transparent —
 * and the tool call would run or hang depending on how the adapter recovered.
 */
function pickOption(params: RequestPermissionRequest, want: 'reject' | 'allow'): string | undefined {
  const options = Array.isArray(params.options) ? params.options : [];
  const wanted = want === 'reject' ? ['reject_once', 'reject_always'] : ['allow_once', 'allow_always'];
  for (const kind of wanted) {
    const match = options.find((option) => (option as { kind?: unknown }).kind === kind);
    if (match && typeof (match as { optionId?: unknown }).optionId === 'string') {
      return (match as { optionId: string }).optionId;
    }
  }
  return undefined;
}
