// stub-control-plane.ts — a REAL HTTP server standing in for core-api
// (Landfall Edge, US1 tests T041/T043/T044/T045).
//
// ⚠️ A REAL `node:http` SERVER, NOT A MOCKED `fetch`. The difference is the
// point of several of these tests: T044 needs the control plane to actually STOP
// answering, and a mocked fetch that resolves a rejected promise proves the
// daemon handles a rejected promise, not that it handles a machine on a plane.
// A real socket that is closed produces the real `ECONNREFUSED` the client's
// `ControlPlaneUnreachableError` is written against, through the real
// `AbortSignal.timeout` path.
//
// It serves the FOUR shipped endpoints the daemon actually calls, at their real
// paths, with the real shapes:
//
//   GET  /o/:slug/incidents/:id/edge/context/frame
//   GET  /o/:slug/incidents/:id/edge/context/delta?sinceVersion=
//   GET  /o/:slug/incidents/:id/events?sinceSeq=
//   POST /j/:code/redeem
//   GET  /o/:slug/incidents/:id/edge/context/search?q=   (feature 20260905-104436, T030)
//   GET  /o/:slug/incidents/:id/plugins?agentInstanceId=  (20260906-204144-data-source-sdk)
//   POST /o/:slug/incidents/:id/plugins/:source/invoke   (20260906-204144-data-source-sdk)
//
// and it RECORDS every request, so a test can assert the frame→delta cursor
// chain was followed rather than assert on its consequences (T041). The chain is
// regression-tested server-side at
// `edge-context-frame-cursor-chaining.integration-spec.ts:36`; this asserts the
// client's half of it.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

export interface StubEvent {
  seq: number;
  type: string;
  actorType?: 'human' | 'system';
  actorId?: string;
  occurredAt?: string;
  payload?: Record<string, unknown>;
}

export interface StubBriefItem {
  seq: number;
  statement: string;
  by: string;
  basis: string;
}

/** One `POST …/edge/contributions` this stub accepted. */
export interface StubContribution {
  idempotencyKey: string;
  kind: string;
  agentInstanceId: string;
  body: Record<string, unknown>;
  /** The `seq` this stub assigned. A REPLAY returns the ORIGINAL — see
   * {@link StubControlPlane.contributions}. */
  seq: number;
}

export interface StubControlPlane {
  url: string;
  /** specs/20260911-153730-org-signin-dashboard: the org session this stub
   * mints on the FIRST `/auth/cli-handoff/poll`, simulating a browser that
   * has already completed authentication by the time the daemon's first poll
   * lands (real `signIn()` retries until this happens; the stub short-circuits
   * that to keep tests fast). Mutate `orgHandoffAccessToken` etc. to control
   * what's minted, or set `orgHandoffPending = true` to make polls return 404
   * until flipped false (simulating a not-yet-completed browser handoff). */
  orgHandoffPending: boolean;
  orgHandoffAccessToken: string;
  orgHandoffRefreshToken: string;
  /** Every `{refreshToken}` this stub has seen at `/auth/edge-refresh`, in
   * order — lets a test assert rotation happened. */
  edgeRefreshCalls: string[];
  /** Make `/auth/edge-refresh` answer 401 until reset — drives the
   * background-refresh-failure path (FR-011). */
  edgeRefreshFails: boolean;
  /** Every `{refreshToken}` presented at `/auth/edge-logout`, in order. */
  edgeLogoutCalls: string[];
  /** What `GET /me/organizations` returns. Mutate directly. */
  myOrganizations: Array<{ slug: string; name: string; role: string }>;
  /** What `POST /auth/switch-organization` returns for the next call — a
   * one-shot response a test sets before triggering a switch. */
  nextSwitchResult: { accessToken?: string; refreshToken?: string; expiresAt?: string; startUrl?: string };
  /** specs/20260911-153730-org-signin-dashboard, T038/T039: the dashboard's
   * three org-wide sub-views, keyed by slug so a test can seed
   * `STUB_SLUG`'s data directly. Mutate the arrays for `STUB_SLUG`; an
   * unknown slug 404s, matching every other org-scoped route here. */
  orgIncidents: Array<{ incidentId: string; number: number; title: string | null; status: string | null; severity: string | null }>;
  orgPostmortems: Array<{ incidentId: string; number: number; title: string | null; postmortemStatus: string; postmortemUpdatedAt: string }>;
  orgMembers: Array<{ userId: string; displayName: string; role: string }>;
  /** Make the three org-data routes answer 503 until reset — drives the
   * dashboard's stale-on-unreachable path (FR-010). */
  orgDataUnavailable: boolean;
  /** specs/20260914-090029-edge-desktop-parity (`api-request.spec.ts`):
   * extra routes the proxy may be pointed at, checked BEFORE the built-in
   * ones. Push `{ method, path, status, body }` and the stub answers it,
   * recording the request like every other. */
  routes: Array<{ method: string; path: string; status: number; body: unknown; once?: boolean }>;
  /** The authoritative timeline this stub serves. Mutate it directly. */
  events: StubEvent[];
  /** What `context/frame` returns for `brief`. */
  brief: {
    established: StubBriefItem[];
    workingTheory: StubBriefItem[];
    disproved: StubBriefItem[];
    open: StubBriefItem[];
  };
  participants: Array<Record<string, unknown>>;
  /** specs/20260921-101054-war-room-chat-context (T042): extra top-level
   * fields `context/frame` answers with (`attachments`, `instructions`,
   * `listening`, `focus`), spread onto the frame as the server would. Mutate
   * it directly; empty means the frame carries none of them. */
  frameExtras: Record<string, unknown>;
  /** Every request path this stub has served, in order. */
  requests: string[];
  /** The request headers of every request, index-aligned with `requests` —
   * so a test can assert the companion's `x-landfall-client` label rather than
   * its consequences (Main-Context Governance T039). */
  requestHeaders: Array<Record<string, string | undefined>>;
  /**
   * Every contribution ACCEPTED, in order — deduped on the CLIENT-SUPPLIED
   * `idempotencyKey`, which is the whole point of the endpoint existing here.
   *
   * ⚠️ quickstart.md §4 is explicit that the exactly-once check must run
   * "against a stub publish endpoint that records idempotency keys, so a
   * duplicate is DETECTED rather than assumed absent". Against an endpoint that
   * ignored the key, a client that published everything twice would produce a
   * perfectly passing test. This mirrors the shipped server's behaviour:
   * `ContextAppendIdempotency`'s `@@unique([incidentId, idempotencyKey])` plus
   * `postgres-context-driver.ts`'s replay-returns-the-original-seq path.
   */
  contributions: StubContribution[];
  /** Every POST body received, INCLUDING duplicates that were deduped. A
   * duplicate publish is invisible in `contributions` by construction, so a test
   * that wants to prove the client did not retry needlessly reads this. */
  contributionAttempts: Array<Record<string, unknown>>;
  /** Make the contributions endpoint answer with this status until reset. `0`
   * means "answer normally". Used to drive a permanent 4xx rejection. */
  contributeStatus: number;
  /** 20260906-204144-data-source-sdk: what `GET …/incidents/:id/plugins`
   * answers for the registered instance. Mutate it directly. */
  catalog: Array<Record<string, unknown>>;
  /** Every `POST …/plugins/:source/invoke` body this stub received, in order,
   * including the ones it refused. */
  invocations: Array<{ source: string; body: Record<string, unknown> }>;
  /** Append an event and return it. */
  append(event: Omit<StubEvent, 'seq'> & { seq?: number }): StubEvent;
  /** The seq the earliest event this stub will replay — set above the real
   * floor to simulate a server that has compacted past a stale cursor (T056). */
  replayFloor: number;
  stop(): Promise<void>;
}

export const STUB_SLUG = 'stub-org';
export const STUB_INCIDENT_ID = '0199a0f0-0000-7000-8000-0000000000aa';
export const STUB_JOIN_CODE = 'join-code-abc123';
/** The instance id `POST …/edge/join` issues here — the SERVER owns it, exactly
 * as `EdgeService.join` does. Exported because a test asserting that a later
 * request carried it has to name it. */
export const STUB_AGENT_INSTANCE_ID = '0199a0f0-0000-7000-8000-0000000000cc';

export async function startStubControlPlane(): Promise<StubControlPlane> {
  const state = {
    events: [] as StubEvent[],
    brief: {
      established: [] as StubBriefItem[],
      workingTheory: [] as StubBriefItem[],
      disproved: [] as StubBriefItem[],
      open: [] as StubBriefItem[],
    },
    participants: [] as Array<Record<string, unknown>>,
    frameExtras: {} as Record<string, unknown>,
    requests: [] as string[],
    requestHeaders: [] as Array<Record<string, string | undefined>>,
    replayFloor: -1,
    contributions: [] as StubContribution[],
    contributionAttempts: [] as Array<Record<string, unknown>>,
    contributeStatus: 0,
    agentInstanceId: STUB_AGENT_INSTANCE_ID,
    catalog: [
      {
        source: 'loki',
        kinds: ['logs'],
        operations: [
          { operation: 'queryRange', description: 'LogQL over a window', params: { query: 'LogQL' }, kind: 'logs' },
        ],
      },
    ] as Array<Record<string, unknown>>,
    invocations: [] as Array<{ source: string; body: Record<string, unknown> }>,
    orgHandoffPending: false,
    orgHandoffAccessToken: 'stub-org-access-token',
    orgHandoffRefreshToken: 'lf_refresh_stub',
    edgeRefreshCalls: [] as string[],
    edgeRefreshFails: false,
    edgeLogoutCalls: [] as string[],
    myOrganizations: [{ slug: STUB_SLUG, name: 'Stub Org', role: 'member' }] as Array<{
      slug: string;
      name: string;
      role: string;
    }>,
    nextSwitchResult: {} as { accessToken?: string; refreshToken?: string; expiresAt?: string; startUrl?: string },
    orgIncidents: [] as Array<{ incidentId: string; number: number; title: string | null; status: string | null; severity: string | null }>,
    orgPostmortems: [] as Array<{ incidentId: string; number: number; title: string | null; postmortemStatus: string; postmortemUpdatedAt: string }>,
    orgMembers: [] as Array<{ userId: string; displayName: string; role: string }>,
    orgDataUnavailable: false,
    routes: [] as Array<{ method: string; path: string; status: number; body: unknown; once?: boolean }>,
  };

  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://stub');
    state.requests.push(`${req.method} ${req.url}`);
    state.requestHeaders.push(
      Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])),
    );

    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    const readBody = (then: (parsed: Record<string, unknown>) => void): void => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        try {
          then(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>);
        } catch {
          json(400, { message: 'bad json' });
        }
      });
    };

    const extra = state.routes.find((r) => r.method === req.method && r.path === url.pathname);
    if (extra) {
      // A `once` route answers one request and is gone — the deterministic
      // way to script "401, then 200 after the refresh".
      if (extra.once) state.routes.splice(state.routes.indexOf(extra), 1);
      // Drain the body so a POST does not leave the socket half-read.
      readBody(() => json(extra.status, extra.body));
      return;
    }

    if (req.method === 'POST' && url.pathname.endsWith('/edge/join')) {
      // The shipped `EdgeService.join` shape: the SERVER issues the instance id.
      json(201, { agentInstanceId: state.agentInstanceId, displayName: 'Stub Member', kind: 'member' });
      return;
    }

    if (req.method === 'POST' && url.pathname.endsWith('/edge/contributions')) {
      readBody((body) => {
        state.contributionAttempts.push(body);
        if (state.contributeStatus > 0) {
          json(state.contributeStatus, { message: 'stub refusal' });
          return;
        }
        const key = String(body.idempotencyKey ?? '');
        const existing = state.contributions.find((c) => c.idempotencyKey === key);
        if (existing) {
          // REPLAY RETURNS THE ORIGINAL `seq`, and publishes nothing new — the
          // shipped driver's behaviour, and what makes "exactly once" checkable
          // from the client side (T035's own reason for returning `seq`).
          json(202, { ok: true, type: 'edge.capture.summarized', seq: existing.seq });
          return;
        }
        const seq = state.events.length ? Math.max(...state.events.map((e) => e.seq)) + 1 : 0;
        const kind = String(body.kind ?? '');
        // The shipped `contributionEvent` mapping, for the kinds this stub sees
        // (feature 20260905-104436 added `note` and `action`).
        const type =
          kind === 'capture'
            ? 'edge.capture.summarized'
            : kind === 'action'
              ? 'edge.action.proposed'
              : 'edge.finding';
        state.events.push({ seq, type, occurredAt: new Date().toISOString(), payload: body });
        state.contributions.push({
          idempotencyKey: key,
          kind,
          agentInstanceId: String(body.agentInstanceId ?? ''),
          body,
          seq,
        });
        json(202, { ok: true, type, seq });
      });
      return;
    }

    if (req.method === 'POST' && /^\/j\/[^/]+\/redeem$/.test(url.pathname)) {
      // Only the one minted code redeems — the shipped controller answers 404
      // for an unknown, expired or already-used ticket, and the Buzz specs
      // assert the "ask for a fresh link" path against exactly that.
      if (decodeURIComponent(url.pathname.split('/')[2] ?? '') !== STUB_JOIN_CODE) {
        json(404, { message: 'ticket not found, expired or already used' });
        return;
      }
      // The shipped redeem response shape (`EdgeShareService.redeem`). The
      // token is opaque to the daemon; what matters to these tests is that the
      // daemon never hands it back over the IPC surface.
      json(201, {
        token: 'stub-edge-session-token',
        tokenType: 'bearer',
        expiresIn: 8 * 60 * 60,
        humanActorId: '0199a0f0-0000-7000-8000-0000000000bb',
        kind: 'member',
        displayName: 'Stub Member',
        slug: STUB_SLUG,
        incidentId: STUB_INCIDENT_ID,
      });
      return;
    }

    // 20260906-204144-data-source-sdk: the incident-scoped catalog and the
    // shipped invoke route, grant-checked the way `SignalsController` checks
    // them: an edge caller without the instance id `edge/join` issued is 403.
    if (req.method === 'GET' && url.pathname.endsWith(`/incidents/${STUB_INCIDENT_ID}/plugins`)) {
      if (url.searchParams.get('agentInstanceId') !== state.agentInstanceId) {
        json(403, { message: 'out-of-scope' });
        return;
      }
      json(200, state.catalog);
      return;
    }

    const invokeMatch = /\/incidents\/[^/]+\/plugins\/([^/]+)\/invoke$/.exec(url.pathname);
    if (req.method === 'POST' && invokeMatch) {
      const source = decodeURIComponent(invokeMatch[1] ?? '');
      readBody((body) => {
        state.invocations.push({ source, body });
        if (body.agentInstanceId !== state.agentInstanceId) {
          json(403, { message: 'out-of-scope' });
          return;
        }
        json(200, {
          source,
          operation: String(body.operation ?? ''),
          params: (body.params as Record<string, unknown> | undefined) ?? {},
          fetchedAt: new Date().toISOString(),
          raw: { rows: [{ ts: '2026-09-06T14:02:00Z', value: 503 }] },
        });
      });
      return;
    }

    if (req.method === 'GET' && url.pathname.endsWith('/edge/context/search')) {
      // `EdgeController.contextSearch` (feature 116): `q` required, `{ hits }`
      // back. Reused as-is by the Full tier's `search_context` (T030).
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      if (!q) {
        json(400, { message: 'a non-empty search query `q` is required' });
        return;
      }
      const hits = state.events
        .filter((e) => JSON.stringify(e.payload ?? {}).toLowerCase().includes(q))
        .map((e) => ({ seq: e.seq, type: e.type, payload: e.payload }));
      json(200, { hits });
      return;
    }

    const headSeq = state.events.length ? Math.max(...state.events.map((e) => e.seq)) : -1;

    if (url.pathname.endsWith('/edge/context/frame')) {
      json(200, {
        // `version = asOfSeq + 1` — feature 116's own convention, and the
        // off-by-one `ControlPlaneClient.hydrationCursor` exists to encode.
        version: headSeq + 1,
        asOfSeq: headSeq,
        freshnessMs: 0,
        incident: {
          title: 'CloudFront 5xx',
          severity: 'sev2',
          status: 'investigating',
          alertSource: null,
          alertEntity: null,
        },
        brief: state.brief,
        participants: state.participants,
        ...state.frameExtras,
      });
      return;
    }

    if (url.pathname.endsWith('/edge/context/delta')) {
      const since = Number(url.searchParams.get('sinceVersion') ?? -1);
      const items = state.events
        .filter((e) => e.seq > since)
        .map((e) => ({ seq: e.seq, type: e.type, by: 'Stub', class: 'substantive', summary: e.type }));
      json(200, { sinceVersion: since, toVersion: headSeq, items, routineCount: 0 });
      return;
    }

    if (url.pathname.endsWith(`/incidents/${STUB_INCIDENT_ID}/events`)) {
      const rawSince = url.searchParams.get('sinceSeq');
      const since = rawSince === null ? -1 : Number(rawSince);
      json(
        200,
        state.events.filter((e) => e.seq > since && e.seq >= state.replayFloor),
      );
      return;
    }

    // specs/20260911-153730-org-signin-dashboard, T015/T016/T017-T021:
    // org-session endpoints. See `StubControlPlane`'s doc comments for how
    // each is driven from a test.
    if (req.method === 'POST' && url.pathname === '/auth/cli-handoff/poll') {
      if (state.orgHandoffPending) {
        json(404, { message: 'not yet redeemed' });
        return;
      }
      json(200, {
        accessToken: state.orgHandoffAccessToken,
        refreshToken: state.orgHandoffRefreshToken,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/auth/edge-refresh') {
      readBody((body) => {
        state.edgeRefreshCalls.push(String(body.refreshToken ?? ''));
        if (state.edgeRefreshFails) {
          json(401, { message: 'authentication_failed' });
          return;
        }
        json(200, {
          accessToken: `${state.orgHandoffAccessToken}-refreshed-${state.edgeRefreshCalls.length}`,
          refreshToken: `${state.orgHandoffRefreshToken}-rotated-${state.edgeRefreshCalls.length}`,
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/auth/edge-logout') {
      readBody((body) => {
        state.edgeLogoutCalls.push(String(body.refreshToken ?? ''));
        res.writeHead(204);
        res.end();
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/me/organizations') {
      json(200, state.myOrganizations);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/auth/switch-organization') {
      readBody(() => {
        json(200, state.nextSwitchResult);
      });
      return;
    }

    const orgIncidentsMatch = /^\/o\/([^/]+)\/incidents$/.exec(url.pathname);
    if (req.method === 'GET' && orgIncidentsMatch) {
      if (state.orgDataUnavailable) {
        json(503, { message: 'unavailable' });
        return;
      }
      if (decodeURIComponent(orgIncidentsMatch[1] ?? '') !== STUB_SLUG) {
        json(404, { message: 'organization not found' });
        return;
      }
      // The REAL wire shape: the shipped list route names the id `id`
      // (verified live 2026-09-14, specs/20260914-090029-edge-desktop-parity
      // T051). Tests seed `incidentId` for readability; the stub sends what
      // core-api sends so the client's mapping is what is exercised.
      json(200, {
        items: state.orgIncidents.map(({ incidentId, ...rest }) => ({ id: incidentId, ...rest })),
        nextCursor: null,
      });
      return;
    }

    const orgPostmortemsMatch = /^\/o\/([^/]+)\/postmortems$/.exec(url.pathname);
    if (req.method === 'GET' && orgPostmortemsMatch) {
      if (state.orgDataUnavailable) {
        json(503, { message: 'unavailable' });
        return;
      }
      if (decodeURIComponent(orgPostmortemsMatch[1] ?? '') !== STUB_SLUG) {
        json(404, { message: 'organization not found' });
        return;
      }
      json(200, { items: state.orgPostmortems, nextCursor: null });
      return;
    }

    const orgMembersMatch = /^\/o\/([^/]+)\/members$/.exec(url.pathname);
    if (req.method === 'GET' && orgMembersMatch) {
      if (state.orgDataUnavailable) {
        json(503, { message: 'unavailable' });
        return;
      }
      if (decodeURIComponent(orgMembersMatch[1] ?? '') !== STUB_SLUG) {
        json(404, { message: 'organization not found' });
        return;
      }
      json(200, { items: state.orgMembers });
      return;
    }

    json(404, { message: 'not found' });
  };

  const server: Server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    get events() {
      return state.events;
    },
    get routes() {
      return state.routes;
    },
    get brief() {
      return state.brief;
    },
    get participants() {
      return state.participants;
    },
    get frameExtras() {
      return state.frameExtras;
    },
    get requests() {
      return state.requests;
    },
    get requestHeaders() {
      return state.requestHeaders;
    },
    get replayFloor() {
      return state.replayFloor;
    },
    set replayFloor(value: number) {
      state.replayFloor = value;
    },
    get contributions() {
      return state.contributions;
    },
    get contributionAttempts() {
      return state.contributionAttempts;
    },
    get catalog() {
      return state.catalog;
    },
    get invocations() {
      return state.invocations;
    },
    get contributeStatus() {
      return state.contributeStatus;
    },
    set contributeStatus(value: number) {
      state.contributeStatus = value;
    },
    get orgHandoffPending() {
      return state.orgHandoffPending;
    },
    set orgHandoffPending(value: boolean) {
      state.orgHandoffPending = value;
    },
    get orgHandoffAccessToken() {
      return state.orgHandoffAccessToken;
    },
    set orgHandoffAccessToken(value: string) {
      state.orgHandoffAccessToken = value;
    },
    get orgHandoffRefreshToken() {
      return state.orgHandoffRefreshToken;
    },
    set orgHandoffRefreshToken(value: string) {
      state.orgHandoffRefreshToken = value;
    },
    get edgeRefreshCalls() {
      return state.edgeRefreshCalls;
    },
    get edgeRefreshFails() {
      return state.edgeRefreshFails;
    },
    set edgeRefreshFails(value: boolean) {
      state.edgeRefreshFails = value;
    },
    get edgeLogoutCalls() {
      return state.edgeLogoutCalls;
    },
    get myOrganizations() {
      return state.myOrganizations;
    },
    set myOrganizations(value) {
      state.myOrganizations = value;
    },
    get nextSwitchResult() {
      return state.nextSwitchResult;
    },
    set nextSwitchResult(value) {
      state.nextSwitchResult = value;
    },
    get orgIncidents() {
      return state.orgIncidents;
    },
    set orgIncidents(value) {
      state.orgIncidents = value;
    },
    get orgPostmortems() {
      return state.orgPostmortems;
    },
    set orgPostmortems(value) {
      state.orgPostmortems = value;
    },
    get orgMembers() {
      return state.orgMembers;
    },
    set orgMembers(value) {
      state.orgMembers = value;
    },
    get orgDataUnavailable() {
      return state.orgDataUnavailable;
    },
    set orgDataUnavailable(value: boolean) {
      state.orgDataUnavailable = value;
    },
    append(event) {
      const seq =
        event.seq ?? (state.events.length ? Math.max(...state.events.map((e) => e.seq)) + 1 : 0);
      const built: StubEvent = {
        seq,
        type: event.type,
        occurredAt: event.occurredAt ?? new Date().toISOString(),
        payload: event.payload ?? {},
        ...(event.actorType ? { actorType: event.actorType } : {}),
        ...(event.actorId ? { actorId: event.actorId } : {}),
      };
      state.events.push(built);
      return built;
    },
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
