// acp-harness.ts — a REAL ACP round trip, in one process (Landfall Edge US6
// test support).
//
// ⚠️ THIS IS NOT A MOCK OF THE PROTOCOL, AND THE DIFFERENCE IS THE WHOLE REASON
// IT EXISTS. plan.md's Post-Design Constitution Re-Check states the obligation:
// *"delivery itself must be asserted, not assumed"* — because M1 was a mechanism
// that type-checks, serializes, sends, is received, and is then DISCARDED, with
// no error anywhere. A test that handed `AcpProxy` a hand-written object would
// have passed for that design too.
//
// So both peers here are the SDK's own shipped connection classes, talking over
// the SDK's own `ndJsonStream` framing across real Node streams:
//
//     fake editor        Edge proxy (real)        fake adapter
//   ClientSideConnection ⇄ AgentSideConnection    ClientSideConnection ⇄ AgentSideConnection
//                          + ClientSideConnection
//
// Every frame is serialized to newline-delimited JSON and parsed back. A field
// the SDK drops on the way through is dropped here too.
//
// ⚠️ WHAT THIS STILL CANNOT PROVE, STATED SO NOBODY READS MORE INTO A GREEN RUN
// THAN IS THERE (quickstart.md §11): it does not prove what a real VENDOR
// adapter does with the frames — specifically that
// `@agentclientprotocol/claude-agent-acp`'s `promptToClaude()` renders the
// resource block into what the model is given. That needs the adapter binary and
// a model credential, and is gated behind `LANDFALL_EDGE_ACP_ADAPTER_CMD` in
// `us6-sentinel-roundtrip.spec.ts`. What this DOES prove is everything on
// Landfall's side of that boundary: that the block is built, spliced, framed,
// transmitted and received intact, and that the investigator's own blocks
// arrive byte-identical.
import { PassThrough, Readable, Writable } from 'node:stream';

import {
  AgentSideConnection,
  ClientSideConnection,
  ndJsonStream,
  PROTOCOL_VERSION,
  type Agent,
  type AgentCapabilities,
  type Client,
  type InitializeRequest,
  type InitializeResponse,
  type NewSessionRequest,
  type NewSessionResponse,
  type PromptRequest,
  type PromptResponse,
  type SessionNotification,
  type Stream,
} from '@agentclientprotocol/sdk';

import { AcpProxy, type AcpProxyOptions } from '../../src/daemon/acp/proxy';

/** One direction of a byte pipe. */
export interface DuplexPair {
  a: Stream;
  b: Stream;
  destroy(): void;
}

/**
 * Two SDK `Stream`s wired back to back over real Node streams.
 *
 * ⚠️ THE CROSSOVER IS THE EASY THING TO GET WRONG AND IT FAILS SILENTLY: a
 * connection whose output is wired to its own input hangs forever with no error.
 * `aToB` is what A writes and B reads; `bToA` is the reverse. Named rather than
 * inlined for that reason.
 */
export function duplexPair(): DuplexPair {
  const aToB = new PassThrough();
  const bToA = new PassThrough();
  return {
    a: ndJsonStream(
      Writable.toWeb(aToB) as WritableStream<Uint8Array>,
      Readable.toWeb(bToA) as ReadableStream<Uint8Array>,
    ),
    b: ndJsonStream(
      Writable.toWeb(bToA) as WritableStream<Uint8Array>,
      Readable.toWeb(aToB) as ReadableStream<Uint8Array>,
    ),
    destroy(): void {
      aToB.destroy();
      bToA.destroy();
    },
  };
}

/** What the fake adapter recorded, so a spec can assert on the REAL frames it
 * received rather than on what the proxy meant to send. */
export interface AdapterObservations {
  initialize: InitializeRequest[];
  newSession: NewSessionRequest[];
  prompts: PromptRequest[];
  cancels: string[];
  steering: Array<Record<string, unknown>>;
}

export interface FakeAdapterOptions {
  /** What `initialize` advertises. Defaults to the Claude Agent 0.70.0 shape
   * T002 measured: `embeddedContext: true`, steering supported, loadSession. */
  capabilities?: AgentCapabilities;
  steeringSupported?: boolean;
  /** When set, the adapter asks for permission on the first prompt of each
   * session, exercising the guardrail path end to end. */
  askPermissionFor?: { name: string; command?: string };
  /** Emitted as `session/update` while handling a prompt, so the capture tap
   * runs against real notifications. */
  updates?: SessionNotification['update'][];
  /** The adapter fails the turn. Used to prove FR-021's boundary closes on the
   * failure path too — without that, one adapter error holds `next-turn`
   * deliveries forever and delivery looks stopped from the outside. */
  promptThrows?: boolean;
}

/**
 * A fake harness ACP adapter, built on the SDK's own `AgentSideConnection`.
 *
 * It stands in for `@agentclientprotocol/claude-agent-acp` for everything up to
 * the model boundary — see this file's header for exactly where that boundary
 * is and what it does not cover.
 */
export class FakeAdapter {
  readonly observed: AdapterObservations = {
    initialize: [],
    newSession: [],
    prompts: [],
    cancels: [],
    steering: [],
  };
  private connection?: AgentSideConnection;
  private sessionCounter = 0;

  constructor(private readonly options: FakeAdapterOptions = {}) {}

  connect(stream: Stream): AgentSideConnection {
    this.connection = new AgentSideConnection((conn) => this.handlers(conn), stream);
    return this.connection;
  }

  private handlers(conn: AgentSideConnection): Agent {
    const agent: Agent & { extMethod?: (m: string, p: Record<string, unknown>) => Promise<Record<string, unknown>> } = {
      initialize: (params: InitializeRequest): InitializeResponse => {
        this.observed.initialize.push(params);
        return {
          protocolVersion: PROTOCOL_VERSION,
          agentCapabilities: this.options.capabilities ?? {
            loadSession: true,
            promptCapabilities: { embeddedContext: true },
          },
          _meta: {
            // The bilateral draft capability (§1): reciprocated only when the
            // client advertised it, which is what makes the negotiation real
            // rather than a constant.
            'subagent-transcript':
              (params.clientCapabilities?._meta as Record<string, unknown> | undefined)?.[
                'subagent-transcript'
              ] === true,
            steering: { supported: this.options.steeringSupported !== false },
          },
        };
      },
      newSession: (params: NewSessionRequest): NewSessionResponse => {
        this.observed.newSession.push(params);
        this.sessionCounter += 1;
        return { sessionId: `fake-session-${this.sessionCounter}` };
      },
      authenticate: () => ({}),
      cancel: (params) => {
        this.observed.cancels.push(params.sessionId);
      },
      prompt: async (params: PromptRequest): Promise<PromptResponse> => {
        this.observed.prompts.push(params);
        if (this.options.promptThrows) throw new Error('adapter died mid-turn');

        for (const update of this.options.updates ?? []) {
          await conn.sessionUpdate({ sessionId: params.sessionId, update });
        }

        if (this.options.askPermissionFor) {
          await conn.requestPermission({
            sessionId: params.sessionId,
            toolCall: {
              toolCallId: 'probe-1',
              title: this.options.askPermissionFor.name,
              name: this.options.askPermissionFor.name,
              kind: 'execute',
              rawInput: this.options.askPermissionFor.command
                ? { command: this.options.askPermissionFor.command }
                : {},
            },
            options: [
              { optionId: 'allow-1', name: 'Allow', kind: 'allow_once' },
              { optionId: 'reject-1', name: 'Reject', kind: 'reject_once' },
            ],
          });
        }

        return { stopReason: 'end_turn' };
      },
    };

    // `_session/steering` — an underscore-prefixed REQUEST, so it reaches the
    // SDK's extension hook rather than a named handler. Registered only when
    // advertised, which is what lets a spec prove Correction 2's rule: sending
    // it to a peer that never advertised it answers -32601 and BREAKS the turn.
    if (this.options.steeringSupported !== false) {
      agent.extMethod = async (method, params) => {
        if (method === '_session/steering') {
          this.observed.steering.push(params);
          return {};
        }
        throw new Error(`unknown ext method ${method}`);
      };
    }

    return agent;
  }
}

/** What the fake editor recorded. */
export interface EditorObservations {
  updates: SessionNotification[];
  permissionRequests: unknown[];
}

/**
 * A fake ACP client (the investigator's editor), built on the SDK's own
 * `ClientSideConnection`.
 *
 * `agent` is the object a spec calls to drive the proxy — `initialize`,
 * `newSession`, `prompt` — exactly as a real editor would.
 */
export class FakeEditor {
  readonly observed: EditorObservations = { updates: [], permissionRequests: [] };
  agent!: ClientSideConnection;
  /** What the editor answers a forwarded permission request with. Defaults to
   * the allow option, so a spec that asserts a REFUSAL is asserting the proxy's
   * refusal rather than the editor's. */
  answerPermissionWith: 'allow' | 'reject' = 'allow';

  connect(stream: Stream): ClientSideConnection {
    this.agent = new ClientSideConnection(() => this.handlers(), stream);
    return this.agent;
  }

  private handlers(): Client {
    return {
      sessionUpdate: (params) => {
        this.observed.updates.push(params);
      },
      requestPermission: (params) => {
        this.observed.permissionRequests.push(params);
        const options = (params.options ?? []) as Array<{ optionId: string; kind?: string }>;
        const wanted = this.answerPermissionWith === 'allow' ? 'allow_once' : 'reject_once';
        const option = options.find((o) => o.kind === wanted) ?? options[0];
        return { outcome: { outcome: 'selected', optionId: option?.optionId ?? 'allow-1' } };
      },
    };
  }
}

export interface WiredHarness {
  proxy: AcpProxy;
  adapter: FakeAdapter;
  editor: FakeEditor;
  destroy(): void;
}

/** Baseline proxy options, so each spec overrides only what it is about. */
export function proxyOptions(overrides: Partial<AcpProxyOptions> = {}): AcpProxyOptions {
  return {
    harnessId: 'claude-code',
    adapterVersion: '0.70.0',
    pdp: () => ({
      rules: { integrity: () => 'ok', activeRules: () => [] } as never,
      enforcement: 'blocking',
    }),
    mcpServer: {
      command: '/usr/local/bin/landfall-edge',
      incidentId: '11111111-1111-4111-8111-111111111111',
      slug: 'acme',
      socketPath: '/tmp/landfall-edge.sock',
    },
    framing: { incidentRef: 'INC-4821' },
    drainForNextTurn: () => [],
    ...overrides,
  };
}

/**
 * Stand up editor ⇄ proxy ⇄ adapter over two real pipes.
 *
 * ⚠️ THE ADAPTER SIDE IS CONNECTED BEFORE THE EDITOR SIDE, matching
 * `connect.ts`'s own ordering and for its stated reason: the editor-facing
 * handlers forward INTO the adapter, so binding the editor first leaves a window
 * where an `initialize` has nothing to forward to.
 */
export function wireHarness(
  options: Partial<AcpProxyOptions> = {},
  adapterOptions: FakeAdapterOptions = {},
): WiredHarness {
  const proxy = new AcpProxy(proxyOptions(options));
  const adapterPipe = duplexPair();
  const editorPipe = duplexPair();

  const adapter = new FakeAdapter(adapterOptions);
  adapter.connect(adapterPipe.b);
  const adapterConnection = new ClientSideConnection(() => proxy.clientHandlers(), adapterPipe.a);
  proxy.bind({ adapter: adapterConnection });

  const editor = new FakeEditor();
  const editorConnection = new AgentSideConnection(() => proxy.agentHandlers(), editorPipe.a);
  proxy.bind({ editor: editorConnection });
  editor.connect(editorPipe.b);

  return {
    proxy,
    adapter,
    editor,
    destroy(): void {
      adapterPipe.destroy();
      editorPipe.destroy();
    },
  };
}
