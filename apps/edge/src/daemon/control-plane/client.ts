// client.ts — the daemon's REST client for the control plane (Landfall Edge
// T046; `contracts/control-plane.md` §1 and §3).
//
// ⚠️ EVERY ENDPOINT BELOW ALREADY EXISTS AND IS REUSED AS-IS. This file builds
// NO new read endpoint, and that is the point of it being small:
//
//   GET  /o/:slug/incidents/:id/edge/context/frame          RoomStateService.readFrame
//   GET  /o/:slug/incidents/:id/edge/context/delta?since…   RoomStateService.readDelta
//   GET  /o/:slug/incidents/:id/events?sinceSeq=…           IncidentsController.getTimeline
//   POST /j/:code/redeem                                    EdgeShortLinkController.redeem
//   GET  /o/:slug/incidents/:id/edge/context/search?q=…     EdgeController.contextSearch
//   GET  /o/:slug/incidents/:id/plugins?agentInstanceId=…   SignalsController.listIncidentPlugins
//   POST /o/:slug/incidents/:id/plugins/:source/invoke      SignalsController.invoke
//
// specs/20260911-153730-org-signin-dashboard added the ORG-SESSION methods
// near the bottom of this file (research.md R1/R2/R5/R6). They are called
// through a SECOND `ControlPlaneClient` instance the daemon constructs —
// same class, a different `getAccessToken` closure reading the org session's
// own token, never the incident session's (`main.ts`'s `orgAccessToken`
// field, deliberately distinct from `accessToken` — data-model.md §1):
//
//   POST /auth/edge-refresh                                  EdgeRefreshController
//   POST /auth/edge-logout                                   EdgeRefreshController
//   GET  /me/organizations                                   MeController
//   POST /auth/switch-organization                           AuthController
//   GET  /o/:slug/incidents                                  IncidentsController (existing, reused)
//   GET  /o/:slug/postmortems                                PostmortemsController (new)
//   GET  /o/:slug/members                                    MembersController (new)
// THE HYDRATION CHAIN IS A CHAIN, NOT TWO INDEPENDENT READS. `frame` returns
// `version = asOfSeq + 1` alongside `asOfSeq`, and the delta that follows must
// be asked for with `sinceVersion = asOfSeq` — NOT `version`, which would skip
// the entry that landed at the head. That off-by-one is regression-tested
// server-side (`edge-context-frame-cursor-chaining.integration-spec.ts:36`) and
// {@link ControlPlaneClient.hydrationCursor} is the one place this side of the
// wire encodes it.
//
// ⚠️ RECONCILIATION READS RAW, NOT THE DELTA, and that is a correctness
// requirement rather than a preference. `external/landfall-cli`'s
// `internal/mirror/mirror.go` records what happens otherwise: a delta-based
// mirror drops the viewer's OWN events — exactly what crash reconciliation has
// to find — and such a mirror *"would pass every test that does not kill the
// process at the wrong moment, and then republish duplicates in production."*
// So {@link ControlPlaneClient.readRawTimeline} exists beside `readDelta`, and
// `reconcile.ts` calls only the former.
//
// A FAILED READ IS A NAMED FAILURE, NEVER AN EMPTY ARRAY. FR-004 and US1 AS4
// require an offline read to render last-known state MARKED STALE — not an
// error, not an empty view. A client that swallowed a network failure into `[]`
// would make "the control plane is unreachable" indistinguishable from "the
// incident has no events", and the panel would confidently render an empty war
// room. The two error classes below are what let the caller tell them apart.
import type { ContextFrame, FrameDelta } from '@landfall/context-frame';
import { EDGE_COMPANION_CLIENT, LANDFALL_CLIENT_HEADER, type TimelineEvent } from '@landfall/contracts';

/** The control plane could not be reached at all: DNS, TCP, TLS, timeout, or a
 * laptop with no network. The caller degrades to the local mirror. */
export class ControlPlaneUnreachableError extends Error {
  constructor(
    readonly url: string,
    override readonly cause: unknown,
  ) {
    super(`Landfall control plane unreachable: ${url}`);
    this.name = 'ControlPlaneUnreachableError';
  }
}

/** The control plane answered, and said no. Distinct from unreachable because
 * the responses are opposite: a 401 needs a re-sign-in, a 404 needs a different
 * incident, and neither is fixed by waiting for the network. */
export class ControlPlaneHttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body: string,
  ) {
    super(`Landfall control plane returned ${status} for ${url}`);
    this.name = 'ControlPlaneHttpError';
  }
}

/** What redeeming a `/j/<code>` link yields — the SHIPPED 8-hour edge session
 * (`aud: landfall-edge`, claim `edge:{slug,incidentId}`), byte-identical to
 * what the CLI already redeems. No new credential family (T054). */
export interface EdgeSessionGrant {
  token: string;
  tokenType: string;
  expiresIn: number;
  humanActorId: string;
  kind: string;
  displayName?: string;
  slug: string;
  incidentId: string;
}

// ---------------------------------------------------------------------------
// Org session (specs/20260911-153730-org-signin-dashboard, research.md R1/R2/R5/R6)
// ---------------------------------------------------------------------------

/** `POST /auth/edge-refresh`'s response — the same `RefreshedSession` shape
 * `CliRefreshService.refresh()` returns for every one of its three clients. */
export interface OrgRefreshResult {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

/** `GET /me/organizations`'s response item. */
export interface MyOrganization {
  slug: string;
  name: string;
  role: string;
}

/** `POST /auth/switch-organization`'s two success shapes (research.md R6's
 * three outcomes: a re-mint, a `startUrl`, or neither — the daemon treats
 * "neither present" as the "no sign-in path available" terminal case). */
export interface SwitchOrganizationResult {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string;
  startUrl?: string;
}

export interface IncidentSummary {
  incidentId: string;
  number: number;
  title: string | null;
  status: string | null;
  severity: string | null;
}

/** What the list route actually sends — `id`, plus the fields above. */
interface RawIncidentRow extends Omit<IncidentSummary, 'incidentId'> {
  id?: string;
  incidentId?: string;
}

export interface PostmortemSummary {
  incidentId: string;
  number: number;
  title: string | null;
  postmortemStatus: 'draft';
  postmortemUpdatedAt: string;
}

export interface MemberSummary {
  userId: string;
  displayName: string;
  role: string;
}

export interface ControlPlaneClientOptions {
  /** core-api's origin, e.g. `https://api.landfalls.ai`. */
  apiBase: string;
  /**
   * The edge session bearer token, read PER REQUEST rather than captured, so a
   * re-sign-in after the 8-hour TTL is picked up without rebuilding the client
   * (`auth.ts`'s `EDGE_SESSION_TTL_HOURS` decision: make expiry recoverable
   * rather than lengthen it).
   */
  getAccessToken: () => string | null;
  /** Injected for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Per-request timeout. A hung socket must degrade to "unreachable" on a
   * bounded clock, not hold the mirror's catch-up open forever. */
  timeoutMs?: number;
  /**
   * The SERVER-ISSUED `agentInstanceId` (see {@link ControlPlaneClient.joinAsEdgeAgent}),
   * read per request because it is minted lazily after attach and re-minted on
   * a re-join. When present it is sent on every context read — frame, delta,
   * raw timeline — so the control plane can attribute the read to THIS agent
   * and record a pull (Main-Context Governance FR-014, research.md R4). A read
   * made before registration carries none and is, correctly, not a pull: the
   * server treats an unqualified read as a human's.
   */
  getAgentInstanceId?: () => string | null | undefined;
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export class ControlPlaneClient {
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: ControlPlaneClientOptions) {
    this.apiBase = options.apiBase.replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  /**
   * `sinceVersion` for the delta that follows a frame.
   *
   * Named rather than inlined because it is the one place the `version =
   * asOfSeq + 1` convention crosses this boundary, and because passing
   * `frame.version` here — the natural-looking mistake — silently skips the
   * head entry.
   */
  static hydrationCursor(frame: Pick<ContextFrame, 'asOfSeq'>): number {
    return frame.asOfSeq;
  }

  async readFrame(slug: string, incidentId: string): Promise<ContextFrame> {
    return this.getJson<ContextFrame>(
      `${this.incidentPath(slug, incidentId)}/edge/context/frame${this.agentQuery('?')}`,
    );
  }

  async readDelta(slug: string, incidentId: string, sinceVersion: number): Promise<FrameDelta> {
    return this.getJson<FrameDelta>(
      `${this.incidentPath(slug, incidentId)}/edge/context/delta?sinceVersion=${encodeURIComponent(
        String(sinceVersion),
      )}${this.agentQuery('&')}`,
    );
  }

  /** `?agentInstanceId=…` / `&agentInstanceId=…` when this daemon is registered
   * as an edge agent; empty otherwise (see `getAgentInstanceId`'s doc). */
  private agentQuery(separator: '?' | '&'): string {
    const id = this.options.getAgentInstanceId?.();
    return id ? `${separator}agentInstanceId=${encodeURIComponent(id)}` : '';
  }

  /**
   * The RAW ordered timeline strictly after `sinceSeq` — the reconciliation
   * read. See this file's header for why it is not the delta.
   *
   * `sinceSeq = -1` means "everything", which the server treats as no filter at
   * all because `parseThroughSeq` only applies the predicate for a parsed
   * number and `seq > -1` admits `seq 0`.
   */
  async readRawTimeline(
    slug: string,
    incidentId: string,
    sinceSeq: number,
  ): Promise<TimelineEvent[]> {
    const since = sinceSeq >= 0 ? `?sinceSeq=${encodeURIComponent(String(sinceSeq))}` : '';
    const query = `${since}${this.agentQuery(since ? '&' : '?')}`;
    const events = await this.getJson<TimelineEvent[]>(
      `${this.incidentPath(slug, incidentId)}/events${query}`,
    );
    return Array.isArray(events) ? events : [];
  }

  /**
   * Register this daemon as an edge agent on the incident and receive the
   * SERVER-ISSUED `agentInstanceId` (feature 006's `POST …/edge/join`).
   *
   * ⚠️ REQUIRED BEFORE ANY CONTRIBUTION, and the reason is a server-side
   * invariant rather than a formality. `EdgeService.grant()` checks the instance
   * id against a real `edge.participant.joined` event for THIS incident and
   * resolves the display name and kind from it — that is *"the server-side proof
   * that an AGENT, not the human whose session token it holds, is the one
   * acting"*. A daemon that skipped this and invented an id would be refused,
   * which is the correct refusal.
   *
   * The id is NOT durable across sessions: a re-join issues a new one. See
   * `SpoolPublisher`'s `agentInstanceId` option for why it is therefore read at
   * publish time rather than frozen into a spooled entry.
   */
  async joinAsEdgeAgent(
    slug: string,
    incidentId: string,
    edgeAgentLabel?: string,
  ): Promise<{ agentInstanceId: string; displayName: string; kind: string }> {
    return this.request<{ agentInstanceId: string; displayName: string; kind: string }>(
      `${this.incidentPath(slug, incidentId)}/edge/join`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(edgeAgentLabel ? { edgeAgentLabel } : {}),
        authenticated: true,
      },
    );
  }

  /**
   * Publish one spooled contribution (Landfall Edge T070; FR-008/FR-010/FR-012).
   *
   * ⚠️ THE SHIPPED ENDPOINT, UNCHANGED. `POST …/edge/contributions` is feature
   * 006's route and it already does everything this needs: it resolves the actor
   * server-side from the verified session (never from the body), it validates
   * the client-supplied `idempotencyKey` against the SAME `IdempotencyKeySchema`
   * the daemon builds it with, and it appends through
   * `PostgresContextDriver.attemptAppend` → `IncidentsService.appendEventInTx`.
   * There is deliberately no second write path — `EDGE_AGENT_INTEGRATION.md`
   * §6.2 forbids one, and a review note records that bypassing that wrapper once
   * silently dropped the realtime publish.
   *
   * The response carries the landed `seq`, which is what makes a replay
   * distinguishable from a fresh append at the client (T035's own reason for
   * returning it).
   */
  async contribute(
    slug: string,
    incidentId: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; type: string; seq: number }> {
    return this.request<{ ok: boolean; type: string; seq: number }>(
      `${this.incidentPath(slug, incidentId)}/edge/contributions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        authenticated: true,
      },
    );
  }

  // -------------------------------------------------------------------------
  // Decisions (Landfall Edge US4, T112; `contracts/control-plane.md` §6)
  // -------------------------------------------------------------------------
  //
  // ⚠️ FIVE NAMED METHODS RATHER THAN ONE `post(path, body)`, DELIBERATELY. A
  // generic poster would make the endpoint a runtime string assembled by the
  // caller — and the caller here is a spool draining entries written by a
  // previous process, possibly a previous VERSION of this app. A closed set of
  // methods means a queued entry can only ever have targeted a route this build
  // knows about, and an unrecognized kind is a loud failure rather than a
  // request to a path nobody meant.
  //
  // ⚠️ NONE OF THEM SENDS AN IDENTITY. `humanActorId` is the verified session
  // subject server-side; each body is exactly what the `.strict()`
  // `libs/contracts` schema accepts, so a field naming an actor would be a 400
  // rather than a quietly-ignored claim.

  /** `POST …/edge/proposals` — open a proposal. */
  async openProposal(
    slug: string,
    incidentId: string,
    body: Record<string, unknown>,
  ): Promise<{ proposalId: string; seq: number }> {
    return this.postJson(`${this.incidentPath(slug, incidentId)}/edge/proposals`, body);
  }

  /** `DELETE …/edge/proposals/:id` — withdraw. Authorized SERVER-side to the
   * proposal's author; the daemon neither asserts nor checks authorship. */
  async withdrawProposal(
    slug: string,
    incidentId: string,
    proposalId: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: true; state: string; seq: number }> {
    return this.request(
      `${this.incidentPath(slug, incidentId)}/edge/proposals/${encodeURIComponent(proposalId)}`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        authenticated: true,
      },
    );
  }

  /**
   * `POST …/edge/proposals/:id/vote` — cast a human vote.
   *
   * ⚠️ THE RESPONSE IS NOT THE VERDICT AND IS NOT TREATED AS ONE. It reports what
   * happened to THIS vote — including landing on an already-withdrawn proposal
   * (spec.md:224's race). The proposal's state becomes true locally through the
   * ordinary mirror update, so there is exactly one path by which state becomes
   * true (`contracts/panel-daemon-ipc.md`'s write-verb rule 3).
   */
  async voteOnProposal(
    slug: string,
    incidentId: string,
    proposalId: string,
    body: Record<string, unknown>,
  ): Promise<{ accepted: boolean; proposalState: string; seq: number }> {
    return this.postJson(
      `${this.incidentPath(slug, incidentId)}/edge/proposals/${encodeURIComponent(proposalId)}/vote`,
      body,
    );
  }

  /** `POST …/edge/lines` — claim a line. A LOSING outcome comes back as a normal
   * 201 body, never as an error (FR-029: both parties are informed). */
  async claimLine(
    slug: string,
    incidentId: string,
    body: Record<string, unknown>,
  ): Promise<{ outcome: 'claimed' | 'lost'; lineKey: string; seq: number }> {
    return this.postJson(`${this.incidentPath(slug, incidentId)}/edge/lines`, body);
  }

  /** `DELETE …/edge/lines/:claimId` — release a line. */
  async releaseLine(
    slug: string,
    incidentId: string,
    claimId: string,
    body: Record<string, unknown>,
  ): Promise<{ outcome: string; claimId: string; seq: number }> {
    return this.request(
      `${this.incidentPath(slug, incidentId)}/edge/lines/${encodeURIComponent(claimId)}`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        authenticated: true,
      },
    );
  }

  /**
   * `POST …/edge/action-decisions` — flush ONE already-taken guardrail
   * permission decision (Landfall Edge T160/T164, US6;
   * `contracts/control-plane.md` §7).
   *
   * ⚠️ THIS POSTS A RECORD, NOT A REQUEST FOR A DECISION. The PDP already
   * decided, locally, before the tool call was answered — Appendix A6, SC-008
   * and FR-013 each forbid a network round-trip on that path. So a failure here
   * costs a delayed audit entry (the spool retries under the same key), never a
   * hung tool call.
   *
   * ⚠️ AND THE BODY CARRIES NO COMMAND. `ActionDecisionSchema` is `.strict()`
   * with no field wide enough to hold one, and `guardrails/pdp.ts` never puts one
   * in — classification and rule id only (`data-model.md` §11).
   */
  async recordActionDecision(
    slug: string,
    incidentId: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: true; deduped: boolean }> {
    return this.postJson(`${this.incidentPath(slug, incidentId)}/edge/action-decisions`, body);
  }

  /**
   * `GET …/edge/guardrails` — the tenant's rule set, fetched at JOIN and
   * refreshed over the realtime channel, **never per tool call** (A6, SC-008,
   * FR-013).
   *
   * ⚠️ A 404 IS A NORMAL ANSWER AND MEANS "THIS ORGANIZATION HAS NO GUARDRAILS",
   * not an error. `Organization.guardrailConfig` is default-OFF, so most orgs
   * answer 404, and the route deliberately says 404 rather than 403 (a refusal
   * that says "not allowed" also says "this exists and your org could turn it
   * on"). The caller reports `inactive`; it must not report a failure.
   *
   * ⚠️ `agentInstanceId` IS THE SERVER-ISSUED ONE FROM `edge/join`, AND THE READ
   * IS REFUSED WITHOUT IT. An edge session is short-circuited past the org
   * membership check by `PoliciesGuard`, so the route verifies a live
   * `SignalsProxyGrant` for this exact instance instead — the same tuple, the
   * same check, and for the same reason as `plugins/:source/invoke`. A 403 here
   * is therefore "this session has no live grant" and is NOT swallowed into
   * `undefined` the way a 404 is: the cached rule set stays in force rather than
   * being cleared by an authorization answer.
   */
  async readGuardrailConfig(
    slug: string,
    incidentId: string,
    agentInstanceId?: string,
  ): Promise<unknown | undefined> {
    const query = agentInstanceId
      ? `?agentInstanceId=${encodeURIComponent(agentInstanceId)}`
      : '';
    try {
      return await this.getJson<unknown>(
        `${this.incidentPath(slug, incidentId)}/edge/guardrails${query}`,
      );
    } catch (error) {
      if (error instanceof ControlPlaneHttpError && error.status === 404) return undefined;
      throw error;
    }
  }

  /**
   * `GET …/edge/context/search?q=…` — real search hits over the room (feature
   * 116, FR-005), reused as-is for the Full tier's `search_context` tool
   * (feature 20260905-104436-buzz-acp-integration, T030).
   *
   * ⚠️ A NETWORK READ, AND SAID SO. Every other read the daemon serves comes
   * from the local mirror (Appendix A6); the mirror holds no search index, so
   * this one goes to the control plane and a partition surfaces as
   * `ControlPlaneUnreachableError` rather than as an empty result — the same
   * "a failed read is a named failure" rule this file's header states.
   */
  async search(
    slug: string,
    incidentId: string,
    query: string,
    agentInstanceId?: string,
  ): Promise<{ hits: unknown[] }> {
    const agent = agentInstanceId ? `&agentInstanceId=${encodeURIComponent(agentInstanceId)}` : '';
    const result = await this.getJson<{ hits?: unknown[] }>(
      `${this.incidentPath(slug, incidentId)}/edge/context/search?q=${encodeURIComponent(query)}${agent}`,
    );
    return { hits: Array.isArray(result?.hits) ? result.hits : [] };
  }

  /**
   * `GET …/incidents/:id/plugins?agentInstanceId=`: the incident-scoped source
   * catalog (20260906-204144-data-source-sdk, T022; research R4).
   *
   * Follows `readGuardrailConfig`: the route is grant-checked server-side for
   * an edge session, so the SERVER-ISSUED instance id from `edge/join` rides
   * along and a 403 ("no live grant") is surfaced as `ControlPlaneHttpError`,
   * never swallowed into an empty catalog. The daemon calls
   * `ensureAgentInstance()` before this; the caller here is the daemon's own
   * `signals.catalog` verb. A network read, and said so (`TOOL_VERBS`).
   *
   * The route answers the bare array; the sibling human route answers
   * `{ plugins }`, and a client that only ever accepted one shape would break on
   * the other, so both are accepted here.
   */
  async getSignalCatalog(
    slug: string,
    incidentId: string,
    agentInstanceId?: string,
  ): Promise<unknown[]> {
    const query = agentInstanceId
      ? `?agentInstanceId=${encodeURIComponent(agentInstanceId)}`
      : '';
    const result = await this.getJson<unknown[] | { plugins?: unknown[] }>(
      `${this.incidentPath(slug, incidentId)}/plugins${query}`,
    );
    if (Array.isArray(result)) return result;
    return Array.isArray(result?.plugins) ? result.plugins : [];
  }

  /**
   * `POST …/incidents/:id/plugins/:source/invoke`: one proxied read through the
   * shipped signals proxy (20260906-204144-data-source-sdk, T022). The body is
   * `SignalsController.invoke`'s own: `{ operation, params, connectionId?,
   * accountId?, agentInstanceId }`. The credential never comes near this
   * process; the control plane resolves the organization's connection and
   * audits the call under the instance id. A 403 (no live grant, resolved
   * incident) is a `ControlPlaneHttpError`; a provider-side failure is a 200
   * with `partial: true` and is returned as-is.
   */
  async querySignals(
    slug: string,
    incidentId: string,
    body: {
      source: string;
      operation: string;
      params?: Record<string, unknown>;
      connectionId?: string;
      accountId?: string;
      agentInstanceId?: string;
    },
  ): Promise<Record<string, unknown>> {
    const { source, ...rest } = body;
    return this.postJson<Record<string, unknown>>(
      `${this.incidentPath(slug, incidentId)}/plugins/${encodeURIComponent(source)}/invoke`,
      {
        operation: rest.operation,
        params: rest.params ?? {},
        ...(rest.connectionId ? { connectionId: rest.connectionId } : {}),
        ...(rest.accountId ? { accountId: rest.accountId } : {}),
        ...(rest.agentInstanceId ? { agentInstanceId: rest.agentInstanceId } : {}),
      },
    );
  }

  private postJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
    return this.request<T>(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      authenticated: true,
    });
  }

  /**
   * Redeem a `/j/<code>` short link for an edge session.
   *
   * UNAUTHENTICATED on purpose and by the shipped design: the single-use,
   * 15-minute, incident-bound ticket IS the credential
   * (`edge-shortlink.controller.ts`'s header). This is why no bearer header is
   * attached, and why a stale token cannot break a join.
   */
  async redeemShortLink(code: string, guestDisplayName?: string): Promise<EdgeSessionGrant> {
    return this.request<EdgeSessionGrant>(`/j/${encodeURIComponent(code)}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(guestDisplayName ? { guestDisplayName } : {}),
      authenticated: false,
    });
  }

  /**
   * Exchange the org session's refresh token for a fresh access token
   * (research.md R2). UNAUTHENTICATED on purpose, same reasoning as
   * `EdgeRefreshController`: this has to work precisely when the access
   * token has already expired — the refresh token itself is the credential.
   */
  async refreshOrgSession(refreshToken: string): Promise<OrgRefreshResult> {
    return this.request<OrgRefreshResult>('/auth/edge-refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      authenticated: false,
    });
  }

  /** Revoke the org session's refresh chain server-side (FR-007). Silent on
   * an unknown/already-revoked token, matching the endpoint's own RFC-7009
   * convention — never throws. */
  async logoutOrgSession(refreshToken: string): Promise<void> {
    await this.request<void>('/auth/edge-logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      authenticated: false,
    });
  }

  /** Every organization this user belongs to (research.md R6). */
  async listMyOrganizations(): Promise<MyOrganization[]> {
    return this.request<MyOrganization[]>('/me/organizations', {
      method: 'GET',
      authenticated: true,
    });
  }

  /**
   * Switch the currently active organization (FR-006a). See
   * `SwitchOrganizationResult`'s doc comment for the three outcomes this can
   * return — the caller (daemon `org.switch` handler) decides what to do
   * with each.
   */
  async switchOrganization(slug: string): Promise<SwitchOrganizationResult> {
    return this.request<SwitchOrganizationResult>('/auth/switch-organization', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug }),
      authenticated: true,
    });
  }

  /** Org-wide incidents (existing route, reused as-is — research.md R5). */
  async listOrgIncidents(slug: string): Promise<IncidentSummary[]> {
    const result = await this.getJson<{ items: RawIncidentRow[] } | RawIncidentRow[]>(
      `/o/${encodeURIComponent(slug)}/incidents`,
    );
    // The shipped route names the id `id` (`incidents.controller.ts`'s list
    // shape, verified live 2026-09-14 against api.landfalls.ai); this client
    // was written against `incidentId`, so every "Open" on the dashboard
    // sent an empty id and the daemon answered "an incident is required"
    // (specs/20260914-090029-edge-desktop-parity, T051). Both spellings are
    // accepted so a stub written the old way keeps working.
    const rows = Array.isArray(result) ? result : result.items;
    return rows.map((row) => ({
      incidentId: row.incidentId ?? row.id ?? '',
      number: row.number,
      title: row.title,
      status: row.status,
      severity: row.severity,
    }));
  }

  /** Org-wide postmortems list (research.md R5a — new endpoint, single
   * `"draft"` status). */
  async listOrgPostmortems(slug: string): Promise<PostmortemSummary[]> {
    const result = await this.getJson<{ items: PostmortemSummary[] }>(
      `/o/${encodeURIComponent(slug)}/postmortems`,
    );
    return result.items;
  }

  /** Org-wide active member directory (research.md R5b — name + role only,
   * never email). */
  async listOrgMembers(slug: string): Promise<MemberSummary[]> {
    const result = await this.getJson<{ items: MemberSummary[] }>(
      `/o/${encodeURIComponent(slug)}/members`,
    );
    return result.items;
  }

  private incidentPath(slug: string, incidentId: string): string {
    return `/o/${encodeURIComponent(slug)}/incidents/${encodeURIComponent(incidentId)}`;
  }

  private getJson<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'GET', authenticated: true });
  }

  private async request<T>(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: string; authenticated: boolean },
  ): Promise<T> {
    const url = `${this.apiBase}${path}`;
    // `x-landfall-client: edge-companion` on EVERY request: the companion and
    // the CLI redeem to byte-identical sessions, so this header is the only way
    // the control plane can label a pull's channel (FR-014). Advisory, labeling
    // only — it grants nothing and feeds no guard (contracts/governance-view.md).
    const headers: Record<string, string> = {
      Accept: 'application/json',
      [LANDFALL_CLIENT_HEADER]: EDGE_COMPANION_CLIENT,
      ...(init.headers ?? {}),
    };
    if (init.authenticated) {
      const token = this.options.getAccessToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }

    // `AbortSignal.timeout` rather than a hand-rolled timer: it cancels the
    // underlying request instead of merely abandoning the promise, which is the
    // difference between a bounded clock and a leaked socket on a laptop that
    // changes networks all day.
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: init.method,
        headers,
        ...(init.body ? { body: init.body } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new ControlPlaneUnreachableError(url, error);
    }

    if (!response.ok) {
      // The body is read for the message and NOT for control flow: a server
      // error message is untrusted text from a network peer, so it is carried
      // for a human to read and never parsed into a decision.
      const body = await response.text().catch(() => '');
      throw new ControlPlaneHttpError(response.status, url, body.slice(0, 500));
    }

    return (await response.json()) as T;
  }
}
