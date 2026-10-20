// mcp-connector.integration-spec.ts — the hosted manager connector against the
// REAL stack (feature 042; T018–T021, T030b, T043, T051, T070).
//
// ⚠️ THE POINT OF THIS FILE ⚠️
//
// Feature 030 shipped a remote MCP gateway that had never completed a handshake
// with any client, anywhere. It was merged, it typechecked, its unit tests
// passed, and its `isAllowedRedirectUri` refused `http://127.0.0.1` — the only
// address a desktop client or the MCP Inspector can receive an authorization
// response on. Nothing in its test suite would have noticed, because nothing in
// its test suite was a client.
//
// So this spec drives the **real `@modelcontextprotocol/sdk` client** — the same
// library Claude and the Inspector are built on — through the entire flow
// against a real listening server: discovery → dynamic client registration →
// authorize → sign in with email and password → consent → PKCE token exchange →
// `initialize` → `tools/list` → `tools/call`. If the connector cannot do that,
// this fails, and that is the single most valuable signal available without a
// phone in hand.
//
// The only thing standing in for a human is `redirectToAuthorization`, which
// does what a browser would: follow the 302 into the web app, prove a session,
// and post the consent decision.
process.env.MCP_GATEWAY_ENABLED = 'true';
process.env.MCP_TOKEN_SECRET = 'integration-test-MCP-secret-distinct-from-session';
// Story #205 / spec 071 (epic #187): the product-level admission-gate kill
// switch, on for the whole file. Safe for every pre-existing test here — an
// org with no `admissionPolicy` row still resolves to gate mode 'off'
// (`resolveGateMode`), so `effectiveGate()` returns byte-identically to
// today regardless of this flag, until this file's own new describe block
// (below) sets an org's PER-TENANT mode explicitly. Must be set here, before
// `startStack()` (further down) boots the one Nest app this whole file
// shares — `AppConfigModule` snapshots the environment at import time, so
// setting it inside a later `beforeAll` would be too late (same reasoning
// as `PUBLIC_BASE_URL` below).
process.env.ADMISSION_GATE_ENABLED = 'true';
// Point the first-run demo sandbox at a dead address (feature 081). The demo
// seed is best-effort at org creation: in CI it aborts (no LocalStack) and on
// a dev machine running `pnpm dev:up` it SUCCEEDS against the local LocalStack
// on :4566 — silently prepending a demo incident to every organization and
// shifting every `{Org} N` display id this suite asserts. Same suite, two
// outcomes, decided by what happens to be listening on a port. Pin it dead so
// both environments run the seed-aborts branch this suite was written against.
process.env.DEMO_AWS_ENDPOINT_URL = 'http://127.0.0.1:1';

import request from 'supertest';
import { createServer, type Server } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { INestApplication } from '@nestjs/common';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { OrgMemoryRepository } from '../../src/org-memory/org-memory.repository';
import { RedisThrottlerStorage } from '../../src/rate-limit/redis-throttler-storage';

/**
 * Same medicine as issue #1162's opsgenie fix: the global 300/min throttle is
 * keyed on the SOCKET address, so every request in this file shares one bucket
 * and feature 081's additions pushed the file's total over the budget — the
 * blocks that happen to run LAST started drawing 429s for reasons of file
 * order, not behavior. Drained between blocks; production throttle untouched.
 *
 * Hardening pass (issue #170): the throttler storage is now Redis-backed
 * (`RedisThrottlerStorage`), which has no `.storage` Map to `.clear()` — each
 * booted app instance already gets its own random namespace under
 * `NODE_ENV=test` (see `RedisThrottlerStorage`'s constructor), so draining is
 * now "delete every key under THIS instance's own namespace", not "clear a
 * shared in-memory Map".
 */
async function drainThrottle(app: INestApplication): Promise<void> {
  const storage = app.get<RedisThrottlerStorage>(ThrottlerStorage as never, { strict: false });
  await storage.clearNamespace();
}

import { appRoleClient, assertDefaultDeny, provisionRlsAndAppRole } from './rls-role';
import { findGrantOfUser, listLiveGrantsOfUser } from '../../src/mcp-gateway/assistant-grants';

jest.setTimeout(240_000);

// ---------------------------------------------------------------------------
// A client-side OAuth provider that behaves like a real assistant application.
// ---------------------------------------------------------------------------

interface ClientInfo {
  client_id: string;
  redirect_uris: string[];
  [k: string]: unknown;
}

class TestOAuthProvider {
  tokensValue: { access_token: string; refresh_token?: string; [k: string]: unknown } | undefined;
  clientInfo: ClientInfo | undefined;
  verifier = '';
  /** The authorization code a "browser" brought back. */
  code: string | undefined;
  /** Set when the consent step could not complete, so the test can say why. */
  failure: string | undefined;

  constructor(
    /** Signs the consent decision — stands in for the manager's browser session. */
    private readonly sessionToken: string,
    private readonly baseUrl: string,
    /** `http://127.0.0.1` — the loopback redirect feature 030 refused. */
    readonly redirectUrl: string = 'http://127.0.0.1:8765/oauth/callback',
    private readonly grantAck = false,
    /**
     * Feature 086: stands in for the consent screen's org picker — the org a
     * "browser" would have picked/auto-selected before posting the decision.
     * Sent in the POST body; the SERVER decides whether to look at it at all
     * (ignored outright whenever the envelope already names one — FR-008).
     */
    private readonly pickSlug?: string,
    /** Feature 086: post the decision with `approve: false` instead. */
    private readonly decline = false,
    /**
     * Feature 086: a client ALREADY REGISTERED via DCR. The SDK skips a fresh
     * `POST /mcp/register` call when `clientInformation()` returns non-empty
     * — this is what keeps a block of many `connectClient()` calls under the
     * SDK's own strict client-registration rate limit (20/hour, IP-keyed,
     * `register.js`), which a `drainThrottle()` on OUR throttler cannot touch.
     */
    presetClientInfo?: ClientInfo,
  ) {
    this.clientInfo = presetClientInfo;
  }

  get clientMetadata() {
    return {
      client_name: 'Landfall integration client',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'mcp:read mcp:ack',
    };
  }

  clientInformation() {
    return this.clientInfo;
  }
  saveClientInformation(info: ClientInfo) {
    this.clientInfo = info;
  }
  tokens() {
    return this.tokensValue;
  }
  saveTokens(t: { access_token: string; refresh_token?: string }) {
    this.tokensValue = t;
  }
  saveCodeVerifier(v: string) {
    this.verifier = v;
  }
  codeVerifier() {
    return this.verifier;
  }

  /**
   * What a browser does. Follow the 302 into the web app, read the signed
   * envelope out of the query string, and post the consent decision with a
   * Landfall session — exactly the two hops a manager makes by hand.
   */
  async redirectToAuthorization(url: URL): Promise<void> {
    const res = await fetch(url.href, { redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status !== 302 || !location) {
      this.failure = `authorize did not redirect: ${res.status} ${await res.text()}`;
      return;
    }
    const consent = new URL(location);
    const req = consent.searchParams.get('req');
    if (!req) {
      this.failure = `consent redirect carried no envelope: ${location}`;
      return;
    }

    const decision = await fetch(`${this.baseUrl}/mcp/authorize/decision`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.sessionToken}`,
      },
      body: JSON.stringify({
        req,
        approve: !this.decline,
        scopes: this.grantAck ? ['mcp:read', 'mcp:ack'] : ['mcp:read'],
        ...(this.pickSlug ? { slug: this.pickSlug } : {}),
      }),
    });
    if (this.decline) {
      // A decline never yields a code; the SDK client throws on the missing
      // `code` query param, which is the intended outcome — nothing more for
      // this stand-in browser to do.
      return;
    }
    if (!decision.ok) {
      this.failure = `consent decision failed: ${decision.status} ${await decision.text()}`;
      return;
    }
    const { redirectTo } = (await decision.json()) as { redirectTo: string };
    this.code = new URL(redirectTo).searchParams.get('code') ?? undefined;
    if (!this.code) this.failure = `no code in ${redirectTo}`;
  }
}

/**
 * Every client this spec opens, so teardown can close them.
 *
 * A Streamable-HTTP client holds a keep-alive connection; left open, Node's
 * `server.close()` waits for it forever and the whole suite hangs in `afterAll`
 * with every assertion already green — a failure mode that looks exactly like a
 * broken test.
 */
const openClients: Client[] = [];

/** Run the whole client handshake and return a connected MCP client.
 * `slug: undefined` (feature 086) drives the GLOBAL address instead. */
async function connectClient(
  baseUrl: string,
  slug: string | undefined,
  sessionToken: string,
  opts: {
    incidentNumber?: number;
    grantAck?: boolean;
    redirectUrl?: string;
    /** Feature 086: the org picker's choice, for the global address. */
    pickSlug?: string;
    /** Feature 086: skip a fresh DCR call — see `TestOAuthProvider`'s own doc. */
    reuseClient?: ClientInfo;
  } = {},
): Promise<{ client: Client; provider: TestOAuthProvider }> {
  const resource =
    slug === undefined
      ? `${baseUrl}/mcp`
      : opts.incidentNumber === undefined
        ? `${baseUrl}/o/${slug}/mcp`
        : `${baseUrl}/o/${slug}/i/${opts.incidentNumber}/mcp`;

  const provider = new TestOAuthProvider(
    sessionToken,
    baseUrl,
    opts.redirectUrl ?? 'http://127.0.0.1:8765/oauth/callback',
    opts.grantAck ?? false,
    opts.pickSlug,
    false,
    opts.reuseClient,
  );

  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    authProvider: provider as never,
  });
  const client = new Client({ name: 'landfall-integration', version: '1.0.0' });

  // First connect triggers discovery → DCR → authorize, and throws
  // UnauthorizedError once the "browser" has the code.
  try {
    await client.connect(transport);
    openClients.push(client);
    return { client, provider };
  } catch (err) {
    if (provider.failure) throw new Error(provider.failure);
    if (!provider.code) throw err;
  }

  // The PKCE token exchange, then reconnect with the credential.
  await transport.finishAuth(provider.code);
  const authed = new StreamableHTTPClientTransport(new URL(resource), {
    authProvider: provider as never,
  });
  const connected = new Client({ name: 'landfall-integration', version: '1.0.0' });
  await connected.connect(authed);
  openClients.push(connected);
  return { client: connected, provider };
}

/**
 * Feature 086: register ONE DCR client, to be reused across many `authorize()`
 * calls. The SDK's own registration handler carries a STRICT, IP-keyed rate
 * limit (20/hour — `register.js`, not something `drainThrottle()` can touch),
 * so a test file that registers a fresh client per call exhausts it fast.
 */
async function registerTestClient(
  baseUrl: string,
  redirectUrl = 'http://127.0.0.1:8765/oauth/callback',
): Promise<ClientInfo> {
  const reg = await fetch(`${baseUrl}/mcp/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Landfall integration client (direct)',
      redirect_uris: [redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'mcp:read mcp:ack',
    }),
  });
  if (!reg.ok) throw new Error(`DCR failed: ${reg.status} ${await reg.text()}`);
  return (await reg.json()) as ClientInfo;
}

/**
 * Feature 086: mint a signed consent envelope DIRECTLY — `authorize()` only,
 * against an ALREADY-REGISTERED client (see {@link registerTestClient}), no
 * SDK client, no token exchange. For the org-resolution battery, which
 * asserts on the raw `POST /mcp/authorize/decision` response and needs no
 * completed connection at all; mirrors this file's own "refusal battery"
 * style of driving routes with plain `fetch`/`supertest`.
 */
async function mintEnvelope(
  baseUrl: string,
  resource: string,
  clientId: string,
  redirectUrl = 'http://127.0.0.1:8765/oauth/callback',
): Promise<string> {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  const authorizeUrl = new URL(`${baseUrl}/mcp/authorize`);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUrl);
  authorizeUrl.searchParams.set('code_challenge', challenge);
  authorizeUrl.searchParams.set('code_challenge_method', 'S256');
  authorizeUrl.searchParams.set('resource', resource);
  authorizeUrl.searchParams.set('scope', 'mcp:read mcp:ack');

  const res = await fetch(authorizeUrl.href, { redirect: 'manual' });
  const location = res.headers.get('location');
  if (res.status !== 302 || !location) {
    throw new Error(`authorize did not redirect: ${res.status} ${await res.text()}`);
  }
  const consent = new URL(location);
  const req = consent.searchParams.get('req');
  if (!req) throw new Error(`consent redirect carried no envelope: ${location}`);
  return req;
}

/** Take a free ephemeral port and release it, so the app can bind it. */
async function reservePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** Read the JSON a tool result carries. */
function toolBody(result: unknown): Record<string, unknown> {
  const content = (result as { content: Array<{ text: string }> }).content;
  return JSON.parse(content[0].text) as Record<string, unknown>;
}

/**
 * The SDK client's two prompt calls. The repo's ambient typing of the client
 * (`libs/signals/src/plugins/mcp/mcp-sdk.d.ts`) describes only what the
 * signals plugin uses, so the two methods this suite needs are named here.
 */
function promptsOf(client: Client): {
  listPrompts(): Promise<{ prompts: Array<{ name: string; description?: string }> }>;
  getPrompt(args: { name: string }): Promise<{ messages: Array<{ role: string; content: { type: string; text?: string } }> }>;
} {
  return client as unknown as ReturnType<typeof promptsOf>;
}

describe('hosted manager connector (feature 042) — end to end', () => {
  let stack: IntegrationStack;
  let server: Server;
  let baseUrl: string;

  const slugA = 'connector-acme';
  const slugB = 'connector-globex';
  let sessionA = '';
  let sessionB = '';
  const authA = { Authorization: '' };
  const authB = { Authorization: '' };
  // Story #212/#213 (epic #193 P0-3): the raw id of the 'Acme 1' incident,
  // needed to seed an `oncall.schedule.resolved` event directly through the
  // generic events endpoint (the MCP surface only ever exposes the display id).
  let acmeIncidentId = '';

  /** Append at the current timeline head, retrying the optimistic-concurrency
   * 409 (the helper the governance specs carry). Feature 20260904-095747
   * (FR-021): `POST /o/:slug/incidents` declares the incident itself with an
   * `incident.opened` at seq 0, so nothing here may assume seq 0 is free; the
   * title-setting `incident.opened` each seed appends is the web's second
   * declaration and lands at the head. */
  const postEvent = async (
    slug: string,
    auth: { Authorization: string },
    incidentId: string,
    type: string,
    payload: unknown,
  ): Promise<number> => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth).expect(200))
        .body as Array<{ seq?: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/events`)
        .set(auth)
        .send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) -> ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  };

  beforeAll(async () => {
    process.env.MCP_GATEWAY_ENABLED = 'true';
    process.env.MCP_TOKEN_SECRET = 'integration-test-MCP-secret-distinct-from-session';

    // Reserve a port BEFORE the app boots: every metadata document and every
    // credential's `resource` claim is built from PUBLIC_BASE_URL, and
    // AppConfigModule snapshots the environment at import time. Setting it after
    // `listen()` would leave the server advertising one origin while the client
    // asked for another, and the resource-binding check would (correctly) refuse
    // every request.
    const port = await reservePort();
    baseUrl = `http://127.0.0.1:${port}`;
    process.env.PUBLIC_BASE_URL = baseUrl;

    stack = await startStack();

    // A REAL listening socket: the SDK client speaks HTTP, not supertest.
    await stack.app.listen(port, '127.0.0.1');
    server = stack.app.getHttpServer();

    sessionA = await onboardUser(stack.app, 'manager-a@example.com');
    authA.Authorization = `Bearer ${sessionA}`;
    await request(server)
      .post('/onboarding/organizations')
      .set(authA)
      .send({ name: 'Acme', slug: slugA })
      .expect(201);

    sessionB = await onboardUser(stack.app, 'manager-b@example.com');
    authB.Authorization = `Bearer ${sessionB}`;
    await request(server)
      .post('/onboarding/organizations')
      .set(authB)
      .send({ name: 'Globex', slug: slugB })
      .expect(201);

    // One ongoing incident in Acme, with a hypothesis, a quarantined claim and
    // a proposal awaiting approval.
    const inc = (await request(server).post(`/o/${slugA}/incidents`).set(authA).expect(201))
      .body as { id: string };
    acmeIncidentId = inc.id;
    const ev = (type: string, payload: unknown) => postEvent(slugA, authA, inc.id, type, payload);
    await ev('incident.opened', {
      title: 'Checkout errors for EU customers',
      status: 'open',
      severity: 'sev-1',
    });
    await ev('agent.finding', {
      text: '5xx rate rose from 0.2% to 14% at 14:02',
      displayName: 'Diagnosis Agent',
      kind: 'agent',
    });
    await ev('agent.hypothesis.raised', {
      statement: 'A CDN origin configuration change at 13:58 is causing the 5xx errors.',
      displayName: 'Diagnosis Agent',
      kind: 'agent',
    });
    await ev('agent.remediation.proposed', {
      description: 'Roll the CDN origin back to the previous configuration',
      dryRunPreview: 'EU edge traffic; no data change',
      displayName: 'Diagnosis Agent',
      kind: 'agent',
    });

    // A second ongoing incident in Globex, so cross-tenant checks are real.
    const incB = (await request(server).post(`/o/${slugB}/incidents`).set(authB).expect(201))
      .body as { id: string };
    await postEvent(slugB, authB, incB.id, 'incident.opened', {
      title: 'Globex billing outage',
      status: 'open',
      severity: 'sev-2',
    });
  });

  afterAll(async () => {
    await Promise.allSettled(openClients.map((c) => c.close()));
    // Drop any lingering keep-alive sockets before Nest closes the server, or
    // `app.close()` waits on them until the hook times out.
    (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
    await stack?.stop();
  });

  // -------------------------------------------------------------------------
  // US1 — the handshake feature 030 never performed
  // -------------------------------------------------------------------------

  describe('discovery', () => {
    it('names LANDFALL as the authorization server, not any external IdP', async () => {
      const res = await request(server).get('/.well-known/oauth-authorization-server').expect(200);
      const md = res.body as Record<string, string>;
      expect(md.issuer).not.toMatch(/keycloak|realms/i);
      expect(md.authorization_endpoint).toContain('/mcp/authorize');
      expect(md.token_endpoint).toContain('/mcp/token');
      expect(md.registration_endpoint).toContain('/mcp/register');
      expect(md.code_challenge_methods_supported).toEqual(['S256']);
      expect(md.token_endpoint_auth_methods_supported).toEqual(['none']);
      expect(md.scopes_supported).toEqual(['mcp:read', 'mcp:ack']);
    });

    it('serves protected-resource metadata for the org-wide and incident-scoped resources', async () => {
      const org = await request(server)
        .get(`/.well-known/oauth-protected-resource/o/${slugA}/mcp`)
        .expect(200);
      expect((org.body as { resource: string }).resource).toContain(`/o/${slugA}/mcp`);
      const inc = await request(server)
        .get(`/.well-known/oauth-protected-resource/o/${slugA}/i/1/mcp`)
        .expect(200);
      expect((inc.body as { resource: string }).resource).toContain(`/o/${slugA}/i/1/mcp`);
    });
  });

  describe('registration policy over the wire (FR-006)', () => {
    it('ACCEPTS a loopback redirect — Claude desktop and the MCP Inspector', async () => {
      const res = await request(server)
        .post('/mcp/register')
        .send({
          client_name: 'MCP Inspector',
          redirect_uris: ['http://127.0.0.1:6274/oauth/callback'],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        });
      expect(res.status).toBe(201);
      expect((res.body as { client_id: string }).client_id).toBeTruthy();
    });

    it.each([
      ['a javascript: redirect', { redirect_uris: ['javascript:fetch("https://evil.example")'] }],
      ['a non-loopback http redirect', { redirect_uris: ['http://evil.example/cb'] }],
      ['a confidential client', {
        redirect_uris: ['https://ok.example/cb'],
        token_endpoint_auth_method: 'client_secret_basic',
      }],
      ['an implicit grant', {
        redirect_uris: ['https://ok.example/cb'],
        grant_types: ['implicit'],
      }],
    ])('REFUSES %s', async (_label, body) => {
      const res = await request(server).post('/mcp/register').send(body);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });
  });

  describe('⚠️ the full handshake, driven by the real MCP SDK client', () => {
    let client: Client;

    it('completes discovery → DCR → authorize → consent → PKCE token exchange → initialize', async () => {
      const connected = await connectClient(baseUrl, slugA, sessionA);
      client = connected.client;
      expect(connected.provider.tokensValue?.access_token).toBeTruthy();
      // The credential is the CONNECTOR family, not a session.
      expect(connected.provider.tokensValue?.access_token).not.toBe(sessionA);
    });

    it('advertises exactly the seventeen reads (054 added get_org_history; 081 adds closed history + the two memory reads; 20260906-204144-data-source-sdk adds the two signal tools; 20261002-second-brain-vault adds the four incident memory reads), and NO capability that changes state (SC-007)', async () => {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(17);
      expect(tools.map((t) => t.name).sort()).toEqual(
        [
          'brain_index', // 20261002-second-brain-vault: organization-wide grants only
          'brain_read', // 20261002-second-brain-vault: organization-wide grants only
          'brain_recent_changes', // 20261002-second-brain-vault: organization-wide grants only
          'brain_search', // 20261002-second-brain-vault: organization-wide grants only
          'describe_widget_types', // 20260904-130050: the static widget catalog
          'get_incident_status',
          'get_investigation_summary',
          'get_manager_brief',
          'get_org_history',
          'get_org_memory_summary',
          'get_signal_catalog', // 20260906-204144-data-source-sdk: incident-scoped sessions only
          'list_closed_incidents',
          'list_incidents',
          'list_open_decisions',
          'query_org_memory',
          'query_signals', // 20260906-204144-data-source-sdk: incident-scoped sessions only
          'read_shared_context',
        ].sort(),
      );
      expect(tools.map((t) => t.name)).not.toContain('acknowledge_incident');
    });

    it('every advertised tool carries MCP annotations — title + readOnlyHint (Connectors Directory submission requirement)', async () => {
      const { tools } = await client.listTools();
      for (const tool of tools) {
        const annotations = tool.annotations as { title?: string; readOnlyHint?: boolean } | undefined;
        expect(annotations?.title).toBeTruthy();
        expect(annotations?.readOnlyHint).toBe(true);
      }
    });

    it('lists the ongoing incident by its human-readable id and no raw id (SC-013)', async () => {
      const result = await client.callTool({ name: 'list_incidents', arguments: {} });
      const body = toolBody(result);
      const incidents = body.incidents as Array<{ incident: string; title: string }>;
      expect(incidents).toHaveLength(1);
      expect(incidents[0].incident).toBe('Acme 1');
      expect(JSON.stringify(body)).not.toMatch(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
      );
    });

    it('returns a manager brief answering all seven manager questions (SC-003)', async () => {
      const result = await client.callTool({
        name: 'get_manager_brief',
        arguments: { incident: 'Acme 1' },
      });
      const brief = toolBody(result);
      expect(brief.incident).toMatchObject({ displayId: 'Acme 1' });
      expect(brief.severity).toMatchObject({ value: 'sev-1', confidence: 'established' });
      expect(brief.lifecycle).toMatchObject({ value: 'ongoing' });
      expect(brief).toHaveProperty('elapsed');
      expect(brief).toHaveProperty('containment');
      expect(brief).toHaveProperty('ownership');
      expect(brief).toHaveProperty('pendingDecisions');
      expect(brief).toHaveProperty('unknowns');
      expect(brief).toHaveProperty('stakeholderUpdate');
      expect(brief.presentationRules).toBeTruthy();
      // Feature 054 (FR-010): no org memory exists for this incident yet, so the
      // brief is byte-identical to before this feature — no `orgHistory` key at all.
      expect(brief).not.toHaveProperty('orgHistory');
      // Story #212/#213 (epic #193 P0-3, FR-010): no PagerDuty schedule data
      // exists for this org (no integration configured) — same byte-identical
      // guarantee, no `onCallSchedule` key at all.
      expect(brief).not.toHaveProperty('onCallSchedule');
    });

    it('story #212/#213 (epic #193 P0-3, FR-009): once a schedule resolution is recorded, the brief exposes it as a recorded fact', async () => {
      // Seeded directly through the generic events endpoint — the same
      // "mocked PagerDuty read" pattern `oncall-acknowledgement.integration-spec.ts`
      // uses for `oncall.resolved`; a fold reads the same way regardless of how
      // the event landed (event-sourcing).
      const tl = (await request(server).get(`/o/${slugA}/incidents/${acmeIncidentId}/events`).set(authA).expect(200)).body as Array<{ seq?: number }>;
      const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      await request(server)
        .post(`/o/${slugA}/incidents/${acmeIncidentId}/events`)
        .set(authA)
        .send({
          type: 'oncall.schedule.resolved',
          expectedSeq: seq,
          payload: {
            lookupSeq: seq,
            outcome: 'resolved',
            scheduleRef: 'SCHED1',
            current: {
              responders: [{ responderId: 'r1', displayName: 'Dana Ops', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} }],
              startsAt: new Date().toISOString(),
              endsAt: new Date(Date.now() + 6 * 60 * 60_000).toISOString(),
            },
            next: null,
            query: 'q',
            at: new Date().toISOString(),
          },
        })
        .expect(201);

      const result = await client.callTool({ name: 'get_manager_brief', arguments: { incident: 'Acme 1' } });
      const brief = toolBody(result);
      expect(brief).toHaveProperty('onCallSchedule');
      const onCallSchedule = brief.onCallSchedule as { confidence?: string; value?: { current?: Array<{ displayName?: string }> } };
      expect(onCallSchedule.confidence).toBe('established');
      expect(onCallSchedule.value?.current?.[0]?.displayName).toBe('Dana Ops');
    });

    it('feature 054: get_org_history returns nothing on record, never an error, for a fresh incident (FR-008 posture applied to this surface)', async () => {
      const result = await client.callTool({ name: 'get_org_history', arguments: { incident: 'Acme 1' } });
      expect((result as { isError?: boolean }).isError).not.toBe(true);
      const body = toolBody(result);
      expect(body.entries).toEqual([]);
    });

    it('is byte-identical across repeated calls modulo the clock (SC-006)', async () => {
      const one = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: 'Acme 1' } }),
      );
      const two = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: 'Acme 1' } }),
      );
      // `elapsed` and `lastUpdated` advance with wall-clock time; everything the
      // brief ASSERTS must not.
      const stable = (b: Record<string, unknown>) => {
        const { elapsed: _e, ...rest } = b;
        return JSON.stringify(rest);
      };
      expect(stable(one)).toBe(stable(two));
    });

    it('with the corroboration gate ON (the shipped default since PR #2156), says so and still admits nothing unvetted', async () => {
      const brief = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: 'Acme 1' } }),
      );
      expect(JSON.stringify(brief)).not.toContain('admitted-claim');
      expect(String(brief.confidenceNote)).toContain('has corroboration enabled');
      expect(brief.impact).toEqual({ unknown: true });
    });

    it('with the corroboration gate switched OFF by the admin, asserts nothing on corroboration grounds (SC-005)', async () => {
      // The gate has been enforcing by default for every organization since
      // migration 0053; an admin turns it off under Settings → Governance.
      await request(server).patch(`/o/${slugA}/admission-policy`).set(authA).send({ mode: 'off' }).expect(200);
      try {
        const brief = toolBody(
          await client.callTool({ name: 'get_manager_brief', arguments: { incident: 'Acme 1' } }),
        );
        expect(JSON.stringify(brief)).not.toContain('admitted-claim');
        expect(String(brief.confidenceNote)).toContain('has not enabled corroboration');
        expect(brief.impact).toEqual({ unknown: true });
      } finally {
        await request(server).patch(`/o/${slugA}/admission-policy`).set(authA).send({ mode: 'on' }).expect(200);
      }
    });

    it('refuses a capability outside the catalog before touching any reader (SC-007)', async () => {
      for (const name of ['post_finding', 'propose_action', 'approve', 'acknowledge_incident']) {
        const result = await client.callTool({
          name,
          arguments: { incident: 'Acme 1' },
        });
        expect((result as { isError?: boolean }).isError).toBe(true);
      }
    });

    it('returns a disambiguation list rather than guessing (SC-018)', async () => {
      const result = await client.callTool({
        name: 'get_manager_brief',
        arguments: { incident: 'a reference that matches nothing at all' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
      expect(toolBody(result).error).toBe('incident not found');
    });
  });

  // -------------------------------------------------------------------------
  // The refusal battery (SC-016), against the running endpoint
  // -------------------------------------------------------------------------

  describe('the refusal battery', () => {
    it('1. no credential → 401 + WWW-Authenticate, no data', async () => {
      const res = await request(server).post(`/o/${slugA}/mcp`).send({}).expect(401);
      expect(res.headers['www-authenticate']).toContain('resource_metadata');
      expect(res.body).toEqual({ error: 'unauthorized' });
    });

    it('2. a garbage credential → the same 401', async () => {
      const res = await request(server)
        .post(`/o/${slugA}/mcp`)
        .set('Authorization', 'Bearer not.a.token')
        .send({})
        .expect(401);
      expect(res.body).toEqual({ error: 'unauthorized' });
    });

    it('4. ⚠️ a LANDFALL SESSION TOKEN presented to the connector → 401 (SC-010)', async () => {
      const res = await request(server)
        .post(`/o/${slugA}/mcp`)
        .set('Authorization', `Bearer ${sessionA}`)
        .send({})
        .expect(401);
      expect(res.body).toEqual({ error: 'unauthorized' });
    });

    it('3. a connector credential for org A used at org B → 401, byte-identical to an unknown org (SC-009/SC-011)', async () => {
      const { provider } = await connectClient(baseUrl, slugA, sessionA);
      const token = provider.tokensValue!.access_token;

      const atB = await request(server)
        .post(`/o/${slugB}/mcp`)
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(401);
      const atUnknown = await request(server)
        .post('/o/no-such-organization-at-all/mcp')
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(401);

      // BYTE-IDENTICAL: the endpoint must not be an organization-enumeration
      // oracle. A different body would tell an attacker which orgs exist.
      expect(JSON.stringify(atB.body)).toBe(JSON.stringify(atUnknown.body));
      expect(atB.body).toEqual({ error: 'unauthorized' });
    });

    it('⚠️ a CONNECTOR credential presented to an ordinary API route → refused (SC-010)', async () => {
      const { provider } = await connectClient(baseUrl, slugA, sessionA);
      const token = provider.tokensValue!.access_token;
      // The connector credential must buy nothing anywhere else in the platform.
      await request(server)
        .get(`/o/${slugA}/incidents`)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      await request(server).get('/me').set('Authorization', `Bearer ${token}`).expect(401);
    });
  });

  // -------------------------------------------------------------------------
  // Revocation, incident scoping, and statelessness
  // -------------------------------------------------------------------------

  describe('revocation (SC-012)', () => {
    it('stops the connection working on its very next request', async () => {
      const { provider } = await connectClient(baseUrl, slugA, sessionA);
      const token = provider.tokensValue!.access_token;

      // It works…
      await request(server)
        .post(`/o/${slugA}/mcp`)
        .set('Authorization', `Bearer ${token}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
        .expect(200);

      const listed = await request(server).get('/me/assistants').set(authA).expect(200);
      const assistants = (listed.body as { assistants: Array<{ id: string }> }).assistants;
      expect(assistants.length).toBeGreaterThan(0);
      await request(server).delete(`/me/assistants/${assistants[0].id}`).set(authA).expect(200);

      // …and immediately does not. Not in five minutes — on the next request.
      await request(server)
        .post(`/o/${slugA}/mcp`)
        .set('Authorization', `Bearer ${token}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
        .expect(401);
    });

    // ⚠️ THE TEST ABOVE PASSES ON A DATABASE WHERE THE ROUTE DOES NOT WORK.
    // This suite reads as a superuser, which row level security does not bind.
    // Production reads as `landfall_app`, and `mcp_grants` is FORCE ROW LEVEL
    // SECURITY: the list route's bare read matched zero rows there, so a
    // connected assistant could be neither seen nor revoked from Landfall
    // (found on 2026-10-02 by connecting a real client to production and then
    // looking for it). This case reads through the same functions the route
    // uses, on a `landfall_app` connection with the committed policies applied.
    it('lists and finds a grant on a connection that row level security binds', async () => {
      await connectClient(baseUrl, slugA, sessionA);
      const sub = (jwt: string): string => (JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;
      const userA = sub(sessionA);
      const userB = sub(sessionB);

      await provisionRlsAndAppRole(stack.prisma, ['mcp_grants', 'incidents']);
      const appRole = appRoleClient(process.env.DATABASE_URL as string);
      try {
        await assertDefaultDeny(appRole);
        // The read the route used to make: nothing, and no error either.
        expect(await appRole.mcpGrant.findMany({ where: { userId: userA, revokedAt: null } })).toHaveLength(0);

        const listed = await listLiveGrantsOfUser(appRole, userA);
        expect(listed.length).toBeGreaterThan(0);
        expect(listed.every((g) => g.organizationName === 'Acme')).toBe(true);
        expect(listed[0].clientName).toBe('Landfall integration client');

        const found = await findGrantOfUser(appRole, userA, listed[0].id);
        expect(found).toEqual({ id: listed[0].id, tenantId: listed[0].tenantId, clientId: listed[0].clientId });

        // A grant id is not authorization: another person can neither list nor find it.
        expect(await findGrantOfUser(appRole, userB, listed[0].id)).toBeNull();
        expect((await listLiveGrantsOfUser(appRole, userB)).map((g) => g.id)).not.toContain(listed[0].id);
        expect(await findGrantOfUser(appRole, userA, 'not-a-grant-id')).toBeNull();
      } finally {
        await appRole.$disconnect();
      }
    });
  });

  describe('an incident-scoped connection (FR-033)', () => {
    it('reads its own incident and is refused for every other', async () => {
      // A second incident in Acme, so "another incident in the same org" exists.
      const other = (await request(server).post(`/o/${slugA}/incidents`).set(authA).expect(201))
        .body as { id: string };
      await postEvent(slugA, authA, other.id, 'incident.opened', {
        title: 'A different Acme incident',
        status: 'open',
        severity: 'sev-3',
      });

      const { client } = await connectClient(baseUrl, slugA, sessionA, { incidentNumber: 1 });

      const mine = await client.callTool({
        name: 'get_incident_status',
        arguments: { incident: 'Acme 1' },
      });
      expect((mine as { isError?: boolean }).isError).toBeUndefined();

      const theirs = await client.callTool({
        name: 'get_incident_status',
        arguments: { incident: 'A different Acme incident' },
      });
      expect((theirs as { isError?: boolean }).isError).toBe(true);
      expect(toolBody(theirs).error).toBe('incident not found');
    });
  });

  describe('the one write (US6)', () => {
    it('is advertised and works when the manager granted mcp:ack, and is recorded in the war room', async () => {
      const { client } = await connectClient(baseUrl, slugA, sessionA, { grantAck: true });

      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain('acknowledge_incident');
      const ack = tools.find((t) => t.name === 'acknowledge_incident');
      const ackAnnotations = ack?.annotations as
        | { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean }
        | undefined;
      // THE ONE non-read-only capability, and it is explicitly non-destructive
      // (Connectors Directory submission requirement: title + the applicable
      // readOnlyHint OR destructiveHint on every tool).
      expect(ackAnnotations?.title).toBeTruthy();
      expect(ackAnnotations?.readOnlyHint).toBe(false);
      expect(ackAnnotations?.destructiveHint).toBe(false);

      const before = (
        await request(server).get(`/o/${slugA}/incidents`).set(authA).expect(200)
      ).body as { items: Array<{ number: number; severity: string | null; status: string | null }> };
      const beforeOne = before.items.find((i) => i.number === 1)!;

      const result = await client.callTool({
        name: 'acknowledge_incident',
        arguments: { incident: 'Acme 1', note: 'Seen — keeping leadership posted.' },
      });
      expect((result as { isError?: boolean }).isError).toBeUndefined();
      expect(toolBody(result).acknowledged).toBe(true);

      // FR-037: severity, lifecycle and every other piece of state UNCHANGED.
      const after = (
        await request(server).get(`/o/${slugA}/incidents`).set(authA).expect(200)
      ).body as { items: Array<{ number: number; severity: string | null; status: string | null }> };
      const afterOne = after.items.find((i) => i.number === 1)!;
      expect(afterOne.severity).toBe(beforeOne.severity);
      expect(afterOne.status).toBe(beforeOne.status);
    });

    it('is NEITHER advertised NOR dispatchable without the scope (SC-008)', async () => {
      const { client } = await connectClient(baseUrl, slugA, sessionA, { grantAck: false });
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).not.toContain('acknowledge_incident');
      const result = await client.callTool({
        name: 'acknowledge_incident',
        arguments: { incident: 'Acme 1' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Feature 081 — closed-investigation history + org-wide memory
  // -------------------------------------------------------------------------

  describe('feature 081 — a manager reads the past', () => {
    const slugC = 'connector-initech';
    let sessionC = '';
    const authC = { Authorization: '' };
    let tenantC = '';
    let paymentsIncidentId = '';
    let client: Client;

    beforeAll(async () => {
      await drainThrottle(stack.app);
      sessionC = await onboardUser(stack.app, 'manager-c@example.com');
      authC.Authorization = `Bearer ${sessionC}`;
      await request(server)
        .post('/onboarding/organizations')
        .set(authC)
        .send({ name: 'Initech', slug: slugC })
        .expect(201);
      tenantC = (await stack.prisma.organization.findUnique({ where: { slug: slugC } }))!.id;

      const open = async (title: string): Promise<string> => {
        const inc = (await request(server).post(`/o/${slugC}/incidents`).set(authC).expect(201))
          .body as { id: string };
        await postEvent(slugC, authC, inc.id, 'incident.opened', { title, status: 'open', severity: 'sev-2' });
        return inc.id;
      };
      const close = async (id: string, status: string, reason: string): Promise<void> => {
        await postEvent(slugC, authC, id, 'status.changed', { status, reason });
      };

      // Initech 1 — feature 036's demo shape: auto-archived, synthetic.
      const demo = await open('Guided demo incident');
      await close(demo, 'archived', 'completed');
      // Initech 2 — a humanly-closed incident.
      const cdn = await open('January CDN outage');
      await close(cdn, 'closed', 'CDN configuration reverted');
      // Initech 3 — resolved; the source of the payments memory entry.
      paymentsIncidentId = await open('Payments latency spike');
      await close(paymentsIncidentId, 'resolved', 'Database failover completed');
      // Initech 4 — the one genuinely ongoing incident.
      await open('Ongoing checkout errors');

      // Org memory (054), seeded through the repository's own write path so the
      // projection and event log stay consistent: one established, one
      // unconfirmed, one downgraded (which must never surface here).
      const repo = stack.app.get(OrgMemoryRepository);
      const write = (over: Partial<Parameters<OrgMemoryRepository['applyWrite']>[1] & { kind: 'create' }>) =>
        repo.applyWrite(
          tenantC,
          {
            kind: 'create',
            subjectType: 'service',
            subjectKey: 'payments-api',
            tags: ['payments', 'api'],
            title: 'payments-api database failovers',
            summary: 'Two incidents traced to slow database failover on payments-api.',
            confidence: 'established',
            sourceIncidentId: paymentsIncidentId,
            sourceClaimRef: { incidentId: paymentsIncidentId, seq: 1 },
            ...over,
          } as never,
          'system',
        );
      await write({});
      await write({
        subjectType: 'vendor',
        subjectKey: 'cdn-vendor',
        tags: ['cdn', 'vendor'],
        title: 'CDN vendor config drift',
        summary: 'Config drift at the CDN vendor may correlate with January errors.',
        confidence: 'unconfirmed',
      });
      await write({
        subjectKey: 'legacy-queue',
        tags: ['payments', 'queue'],
        title: 'legacy queue backlog',
        summary: 'A since-disproven theory about the legacy queue.',
      });
      const legacy = (await repo.listAll(tenantC)).find((e) => e.subjectKey === 'legacy-queue')!;
      await repo.downgrade(tenantC, legacy.id);

      client = (await connectClient(baseUrl, slugC, sessionC)).client;
    });

    it('SC-003: the archived demo incident is NOT presented as ongoing (the defect fixed)', async () => {
      const body = toolBody(await client.callTool({ name: 'list_incidents', arguments: {} }));
      const incidents = body.incidents as Array<{ incident: string }>;
      expect(incidents.map((i) => i.incident)).toEqual(['Initech 4']);
    });

    it('lists exactly the closed/resolved incidents, newest close first, display ids only (SC-002)', async () => {
      const body = toolBody(await client.callTool({ name: 'list_closed_incidents', arguments: {} }));
      const incidents = body.incidents as Array<Record<string, unknown>>;
      expect(incidents.map((i) => [i.incident, i.lifecycle])).toEqual([
        ['Initech 3', 'resolved'],
        ['Initech 2', 'closed'],
      ]);
      expect(incidents[0].closureNote).toBe('Database failover completed');
      expect(incidents[0].closedAt).toBeTruthy();
      expect(incidents[0].duration).toBeTruthy();
      expect(JSON.stringify(body)).not.toMatch(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
      );
    });

    it('applies an explicit close-time window and echoes it', async () => {
      const body = toolBody(
        await client.callTool({
          name: 'list_closed_incidents',
          arguments: { from: '2000-01-01T00:00:00Z', to: '2000-01-02T00:00:00Z' },
        }),
      );
      expect(body.incidents).toEqual([]);
      expect(body.note).toBe('No closed incidents in this window.');
    });

    it('includes the archived demo only on request, labeled archived (FR-004)', async () => {
      const body = toolBody(
        await client.callTool({ name: 'list_closed_incidents', arguments: { includeArchived: true } }),
      );
      const incidents = body.incidents as Array<Record<string, unknown>>;
      expect(incidents.find((i) => i.incident === 'Initech 1')?.lifecycle).toBe('archived');
    });

    it('the closed incident brief leads with the outcome (FR-006); an ongoing brief has no outcome', async () => {
      const closed = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: 'Initech 2' } }),
      );
      expect(Object.keys(closed)[0]).toBe('outcome');
      expect(closed.outcome).toMatchObject({ lifecycle: 'closed', how: 'CDN configuration reverted' });
      const ongoing = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: 'Initech 4' } }),
      );
      expect(ongoing).not.toHaveProperty('outcome');
    });

    it('query_org_memory answers a topic with admitted entries, mapped confidence and display-id sources (SC-004/SC-005/SC-006)', async () => {
      const body = toolBody(
        await client.callTool({ name: 'query_org_memory', arguments: { topic: 'payments api problems' } }),
      );
      const entries = body.entries as Array<Record<string, unknown>>;
      expect(entries.map((e) => e.subjectKey)).toEqual(['payments-api']);
      expect(entries[0].confidence).toBe('established');
      expect(entries[0].sourceIncidents).toEqual(['Initech 3']);
      // The downgraded entry shares the 'payments' tag and must NOT appear.
      expect(entries.map((e) => e.subjectKey)).not.toContain('legacy-queue');
      expect(JSON.stringify(body)).not.toMatch(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
      );
    });

    it('maps an unconfirmed entry to working-theory, never established', async () => {
      const body = toolBody(
        await client.callTool({ name: 'query_org_memory', arguments: { topic: 'cdn vendor' } }),
      );
      const entries = body.entries as Array<Record<string, unknown>>;
      expect(entries.map((e) => e.subjectKey)).toEqual(['cdn-vendor']);
      expect(entries[0].confidence).toBe('working-theory');
    });

    it('answers an unknown topic with the fixed nothing-on-record note, never an error (FR-010)', async () => {
      const result = await client.callTool({
        name: 'query_org_memory',
        arguments: { topic: 'kubernetes ingress' },
      });
      expect((result as { isError?: boolean }).isError).not.toBe(true);
      const body = toolBody(result);
      expect(body.entries).toEqual([]);
      expect(body.note).toBe('Nothing on record for this topic.');
    });

    it('get_org_memory_summary returns counts only — no entry content, no identifiers', async () => {
      const body = toolBody(await client.callTool({ name: 'get_org_memory_summary', arguments: {} }));
      expect(body.totalEntries).toBe(2);
      expect(body.bySubjectType).toMatchObject({ service: 1, vendor: 1 });
      const text = JSON.stringify(body);
      expect(text).not.toContain('failover');
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    });

    // specs/20261002-second-brain-vault (contracts/vault.md section 4). The
    // same reads are covered in-process, with a 500 lesson brain for the size
    // limits, by `src/mcp-gateway/incident-reader.brain.spec.ts`.
    it('reads incident memory by page path: index, search, read and recent changes, with no raw id (SC-003, SC-004)', async () => {
      const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
      // The overview: the top-level pages, and each folder with its count and
      // its first pages. One representation, bounded however large incident memory.
      const index = toolBody(await client.callTool({ name: 'brain_index', arguments: {} }));
      const top = index.top as Array<{ path: string; kind: string }>;
      expect(top.map((p) => p.path)).toEqual(expect.arrayContaining(['Start here.md', 'AGENTS.md', 'index.md']));
      const folders = index.folders as Array<{ folder: string; count: number; more: number; pages: Array<{ path: string }> }>;
      expect(folders.map((f) => f.folder)).toEqual(['lessons', 'resources', 'incidents', 'improvements', 'notes', 'views', 'maps', 'skills']);
      const lessonFolder = folders.find((f) => f.folder === 'lessons')!;
      expect(lessonFolder.count).toBeGreaterThanOrEqual(3);
      expect(index).not.toHaveProperty('index');
      expect(index).not.toHaveProperty('pages');
      expect(JSON.stringify(index)).not.toMatch(uuid);

      // One folder, a part at a time.
      const listed = toolBody(await client.callTool({ name: 'brain_index', arguments: { folder: 'lessons' } }));
      expect(listed.count).toBe(lessonFolder.count);
      expect((listed.pages as Array<{ path: string }>).map((p) => p.path)).toEqual(
        expect.arrayContaining([
          'lessons/payments-api database failovers.md',
          'lessons/CDN vendor config drift.md',
          // A retired belief stays in incident memory, marked.
          'lessons/legacy queue backlog.md',
        ]),
      );
      expect(listed.nextOffset).toBeNull();
      const firstOnly = toolBody(await client.callTool({ name: 'brain_index', arguments: { folder: 'lessons', limit: 1 } }));
      expect(firstOnly.pages as unknown[]).toHaveLength(1);
      expect(firstOnly.nextOffset).toBe(1);
      expect(JSON.stringify(listed)).not.toMatch(uuid);
      const badFolder = await client.callTool({ name: 'brain_index', arguments: { folder: 'secrets' } });
      expect((badFolder as { isError?: boolean }).isError).toBe(true);

      const search = toolBody(await client.callTool({ name: 'brain_search', arguments: { query: 'failovers' } }));
      const results = search.results as Array<{ path: string; snippet: string }>;
      expect(results[0].path).toBe('lessons/payments-api database failovers.md');

      const page = toolBody(
        await client.callTool({ name: 'brain_read', arguments: { path: 'lessons/payments-api database failovers.md' } }),
      );
      expect(String(page.markdown)).toContain('type: lesson');
      expect(String(page.markdown)).toContain('Two incidents traced to slow database failover on payments-api.');
      expect(page).toMatchObject({ offset: 0, truncated: false, nextOffset: null, totalChars: String(page.markdown).length });
      expect(JSON.stringify(page)).not.toMatch(uuid);

      // A page read in parts: the part ends at a line end and names where the next one starts.
      const part = toolBody(await client.callTool({ name: 'brain_read', arguments: { path: 'AGENTS.md', maxChars: 1000 } }));
      expect(String(part.markdown).length).toBeLessThanOrEqual(1000);
      expect(part.truncated).toBe(true);
      expect(part.nextOffset).toBe(String(part.markdown).length);
      const following = toolBody(await client.callTool({ name: 'brain_read', arguments: { path: 'AGENTS.md', maxChars: 1000, offset: part.nextOffset } }));
      expect(following.offset).toBe(part.nextOffset);
      expect(String(following.markdown).length).toBeGreaterThan(0);

      const retired = toolBody(
        await client.callTool({ name: 'brain_read', arguments: { path: 'lessons/legacy queue backlog.md' } }),
      );
      expect(String(retired.markdown)).toContain('maturity: retired');

      const missing = await client.callTool({ name: 'brain_read', arguments: { path: 'lessons/No such page.md' } });
      expect((missing as { isError?: boolean }).isError).not.toBe(true);
      expect(toolBody(missing).found).toBe(false);
      expect(Array.isArray(toolBody(missing).nearest)).toBe(true);

      const changes = toolBody(await client.callTool({ name: 'brain_recent_changes', arguments: { limit: 5 } }));
      expect((changes.changes as unknown[]).length).toBeGreaterThan(0);
      expect((changes.changes as unknown[]).length).toBeLessThanOrEqual(5);
    });

    it("offers incident memory's skills as prompts to a client that supports prompts (FR-014)", async () => {
      const { prompts } = await promptsOf(client).listPrompts();
      expect(prompts.map((p) => p.name)).toEqual(['brain-query', 'brain-health', 'brain-review']);
      const prompt = await promptsOf(client).getPrompt({ name: 'brain-query' });
      const first = prompt.messages[0].content;
      expect(first.type).toBe('text');
      expect(first.text).toContain('brain_index');
    });

    it('an incident-scoped grant is refused both memory reads and sees at most its incident in the closed list (FR-014)', async () => {
      const pinned = (await connectClient(baseUrl, slugC, sessionC, { incidentNumber: 2 })).client;
      // specs/20261002-second-brain-vault: incident memory spans every incident of the
      // organization, so the four brain reads are refused the same way, and
      // none of incident memory's prompts is offered.
      for (const [name, args] of [
        ['brain_index', {}],
        ['brain_search', { query: 'payments' }],
        ['brain_read', { path: 'index.md' }],
        ['brain_recent_changes', {}],
      ] as const) {
        const result = await pinned.callTool({ name, arguments: args });
        expect((result as { isError?: boolean }).isError).toBe(true);
        expect(toolBody(result).error).toBe('not permitted: this connection is scoped to one incident');
      }
      expect((await promptsOf(pinned).listPrompts()).prompts).toEqual([]);
      for (const name of ['query_org_memory', 'get_org_memory_summary'] as const) {
        const result = await pinned.callTool({
          name,
          arguments: name === 'query_org_memory' ? { topic: 'payments api' } : {},
        });
        expect((result as { isError?: boolean }).isError).toBe(true);
        expect(toolBody(result).error).toBe('not permitted: this connection is scoped to one incident');
      }
      const closed = toolBody(await pinned.callTool({ name: 'list_closed_incidents', arguments: {} }));
      expect((closed.incidents as Array<{ incident: string }>).map((i) => i.incident)).toEqual([
        'Initech 2',
      ]);
    });

    it('D4 regression: an exact number resolves an incident outside the 25 most recent', async () => {
      // 30 more ongoing incidents push Initech 2 far beyond the 25-row browse
      // window. Seeded DIRECTLY via Prisma (numbers allocated the same
      // increment-then-use way IncidentsService does it) rather than 60 REST
      // calls — the suite shares one IP with the global 300/min throttler, and
      // exhausting it here would 429 every later test in the file.
      const bumped = await stack.prisma.organization.update({
        where: { id: tenantC },
        data: { incidentCounter: { increment: 30 } },
        select: { incidentCounter: true },
      });
      await stack.prisma.incident.createMany({
        data: Array.from({ length: 30 }, (_, k) => ({
          tenantId: tenantC,
          number: bumped.incidentCounter - 29 + k,
          title: `Filler incident ${k}`,
          status: 'open',
        })),
      });
      const body = toolBody(
        await client.callTool({ name: 'get_incident_status', arguments: { incident: 'Initech 2' } }),
      );
      expect(body.incident).toBe('Initech 2');
      expect(body.lifecycle).toBe('closed');
    });
  });

  // -------------------------------------------------------------------------
  // Feature 086 — the global, organization-agnostic connector address
  // -------------------------------------------------------------------------

  describe('feature 086 — the global address resolves an organization after sign-in', () => {
    // ONE registered DCR client for the whole block (see registerTestClient's
    // own doc) — the SDK's registration handler carries its own strict,
    // IP-keyed 20/hour limit that `drainThrottle()` cannot touch.
    let sharedClient: ClientInfo;

    beforeAll(async () => {
      await drainThrottle(stack.app);
      sharedClient = await registerTestClient(baseUrl);
    });

    it('discovery: the global resource metadata document exists (contracts/connector-addresses.md)', async () => {
      const res = await request(server)
        .get('/.well-known/oauth-protected-resource/mcp')
        .expect(200);
      expect(res.body.resource).toBe(`${baseUrl}/mcp`);
    });

    it('a native session resolves to the org it picks, re-verified as an active member (SC-001, User Story 1 Acceptance 1 at the API layer — auto-select itself is UI logic, unit-tested in connect-assistant-resolution.test.ts)', async () => {
      const { client } = await connectClient(baseUrl, undefined, sessionA, {
        pickSlug: slugA,
        reuseClient: sharedClient,
      });
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(0);
      const body = toolBody(await client.callTool({ name: 'list_incidents', arguments: {} }));
      // 'Acme 1', seeded in this file's own top-level beforeAll, is always
      // present in org A regardless of what other blocks have since added —
      // proves the resolved org is really org A, not a guess.
      expect((body.incidents as Array<{ incident: string }>).map((i) => i.incident)).toContain('Acme 1');
    });

    it('several organizations: the picked one is honored, re-verified server-side (User Story 1 Acceptance 2)', async () => {
      const sessionD = await onboardUser(stack.app, 'manager-d-multi@example.com');
      const authD = { Authorization: `Bearer ${sessionD}` };
      const slugD1 = 'connector-multi-one';
      const slugD2 = 'connector-multi-two';
      await request(server)
        .post('/onboarding/organizations')
        .set(authD)
        .send({ name: 'Multi One', slug: slugD1 })
        .expect(201);
      await request(server)
        .post('/onboarding/organizations')
        .set(authD)
        .send({ name: 'Multi Two', slug: slugD2 })
        .expect(201);

      // Picking the SECOND organization must connect to the second, not the
      // first — proves the pick is actually honored, not merely accepted.
      const { client } = await connectClient(baseUrl, undefined, sessionD, {
        pickSlug: slugD2,
        reuseClient: sharedClient,
      });
      const org = await stack.prisma.organization.findUnique({ where: { slug: slugD2 } });
      const user = await stack.prisma.user.findFirst({ where: { email: 'manager-d-multi@example.com' } });
      const grant = await stack.prisma.mcpGrant.findFirst({
        where: { userId: user!.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(grant?.tenantId).toBe(org!.id);
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(0);
    });

    it('picking an organization the account is NOT an active member of is refused, byte-identical to any other auth failure', async () => {
      const req = await mintEnvelope(baseUrl, `${baseUrl}/mcp`, sharedClient.client_id);
      const res = await request(server)
        .post('/mcp/authorize/decision')
        .set('Authorization', `Bearer ${sessionA}`)
        .send({ req, approve: true, scopes: ['mcp:read'], slug: slugB })
        .expect(401);
      expect(res.body).toEqual({ error: 'authentication_failed' });
    });

    it('zero organizations: no code is ever mintable (Acceptance 3)', async () => {
      const sessionZero = await onboardUser(stack.app, 'manager-zero-orgs@example.com');
      const req = await mintEnvelope(baseUrl, `${baseUrl}/mcp`, sharedClient.client_id);
      const res = await request(server)
        .post('/mcp/authorize/decision')
        .set('Authorization', `Bearer ${sessionZero}`)
        .send({ req, approve: true, scopes: ['mcp:read'] })
        .expect(401);
      expect(res.body).toEqual({ error: 'authentication_failed' });
    });

    it('decline needs no organization resolved at all — never blocked by org selection', async () => {
      const sessionZero = await onboardUser(stack.app, 'manager-decline-no-org@example.com');
      const req = await mintEnvelope(baseUrl, `${baseUrl}/mcp`, sharedClient.client_id);
      const res = await request(server)
        .post('/mcp/authorize/decision')
        .set('Authorization', `Bearer ${sessionZero}`)
        .send({ req, approve: false, scopes: ['mcp:read'] })
        .expect(201);
      expect(new URL(res.body.redirectTo).searchParams.get('error')).toBe('access_denied');
    });

    it("a tenant-OIDC pinned session resolves to ITS OWN organization directly, ignoring a differing body.slug entirely (Edge Case)", async () => {
      const { SignJWT } = await import('jose');
      const secret = new TextEncoder().encode('integration-test-session-secret');
      const userA = await stack.prisma.user.findFirst({ where: { email: 'manager-a@example.com' } });
      const orgAId = (await stack.prisma.organization.findUnique({ where: { slug: slugA } }))!.id;
      const pinnedToken = await new SignJWT({ email: 'manager-a@example.com', amr: 'tenant_oidc', tid: orgAId, sgen: 0 })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(userA!.id)
        .setIssuer('landfall-core')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(secret);

      const req = await mintEnvelope(baseUrl, `${baseUrl}/mcp`, sharedClient.client_id);
      const res = await request(server)
        .post('/mcp/authorize/decision')
        .set('Authorization', `Bearer ${pinnedToken}`)
        // A DIFFERENT org's slug in the body — must be ignored outright.
        .send({ req, approve: true, scopes: ['mcp:read'], slug: slugB })
        .expect(201);
      const code = new URL(res.body.redirectTo).searchParams.get('code');
      expect(code).toBeTruthy();
      // Exchange is out of scope here (no PKCE verifier available for a
      // hand-rolled envelope in this case) — the code's mere existence plus
      // the audit trail is enough to prove which org it targeted.
      const codeRow = await stack.prisma.mcpAuthorizationCode.findFirst({ orderBy: { createdAt: 'desc' } });
      expect(codeRow?.tenantId).toBe(orgAId);
    });

    it('FR-008: a client-supplied slug is IGNORED outright when the envelope already names one (per-org resource, substitution attempt)', async () => {
      const req = await mintEnvelope(baseUrl, `${baseUrl}/o/${slugA}/mcp`, sharedClient.client_id);
      const res = await request(server)
        .post('/mcp/authorize/decision')
        .set('Authorization', `Bearer ${sessionA}`)
        // Trying to redirect this Org-A-pinned envelope to Org B via the body.
        .send({ req, approve: true, scopes: ['mcp:read'], slug: slugB })
        .expect(201);
      const codeRow = await stack.prisma.mcpAuthorizationCode.findFirst({ orderBy: { createdAt: 'desc' } });
      const orgA = await stack.prisma.organization.findUnique({ where: { slug: slugA } });
      expect(codeRow?.tenantId).toBe(orgA!.id);
    });

    it('SC-003: the full cross-resource refusal matrix — only the matching pair is allowed', async () => {
      const { provider: globalProvider } = await connectClient(baseUrl, undefined, sessionA, {
        pickSlug: slugA,
        reuseClient: sharedClient,
      });
      const globalToken = globalProvider.tokensValue!.access_token;
      const { provider: orgAProvider } = await connectClient(baseUrl, slugA, sessionA, {
        reuseClient: sharedClient,
      });
      const orgAToken = orgAProvider.tokensValue!.access_token;
      const { provider: orgBProvider } = await connectClient(baseUrl, slugB, sessionB, {
        reuseClient: sharedClient,
      });
      const orgBToken = orgBProvider.tokensValue!.access_token;

      const cases: Array<[string, string, string]> = [
        ['global token at global', globalToken, '/mcp'],
        ['orgA token at orgA', orgAToken, `/o/${slugA}/mcp`],
        ['orgB token at orgB', orgBToken, `/o/${slugB}/mcp`],
      ];
      for (const [label, token, path] of cases) {
        const res = await request(server).post(path).set('Authorization', `Bearer ${token}`).send({});
        // Auth SUCCEEDED for the matching pair — whatever the transport makes
        // of an empty JSON-RPC body is not this test's concern; 401 is.
        if (res.status === 401) throw new Error(`expected non-401 for ${label}, got 401`);
      }

      const refusals: Array<[string, string, string]> = [
        ['global token at orgA', globalToken, `/o/${slugA}/mcp`],
        ['global token at orgB', globalToken, `/o/${slugB}/mcp`],
        ['orgA token at global', orgAToken, '/mcp'],
        ['orgA token at orgB', orgAToken, `/o/${slugB}/mcp`],
        ['orgB token at global', orgBToken, '/mcp'],
        ['orgB token at orgA', orgBToken, `/o/${slugA}/mcp`],
      ];
      for (const [label, token, path] of refusals) {
        const res = await request(server)
          .post(path)
          .set('Authorization', `Bearer ${token}`)
          .send({})
          .expect(401);
        expect(res.body).toEqual({ error: 'unauthorized' });
        void label;
      }
    });
  });

  // ---------------------------------------------------------------------
  // Story #205 / spec 071 (epic #187) — the manager brief across all three
  // admission-gate states (T003-T007; `specs/071-admission-gate-rollout/`).
  // Everything here uses its OWN fresh incidents, never 'Acme 1' — this
  // block runs last in file-declaration order (Jest executes describe/it in
  // source order) and resets slugA's gate mode back to 'off' in its own
  // afterAll, so nothing here can perturb any assertion elsewhere in this
  // file regardless of where a future edit inserts a new describe block.
  // ---------------------------------------------------------------------
  describe('admission gate — the brief across all three gate states (story #205 / spec 071)', () => {
    let client: Client;

    /**
     * T002: set slugA's admission-gate mode directly via the SAME
     * `withTenant` Prisma-update `AdmissionPolicyController.patch()` itself
     * performs (`admission-policy.controller.ts`) — not driven through that
     * HTTP endpoint, which has its own dedicated coverage in
     * `admission.integration-spec.ts` and is out of this spec's scope
     * (FR-008): these tests are about `get_manager_brief`'s READ behavior.
     *
     * Deviation from research.md Decision 2, recorded per T001's own
     * instruction to verify the assumption before relying on it: research.md
     * pointed at `admission.integration-spec.ts` as prior art for this exact
     * "direct `withTenant` update" pattern. Reading that file found it
     * actually drives gate state through the HTTP endpoint end to end
     * (`request(server).patch('/o/:slug/admission-policy')...`), not a
     * direct Prisma update — so the real precedent this helper follows is
     * `AdmissionPolicyController.patch()`'s own implementation, plus
     * `diagnosis-queue-mode.integration-spec.ts`'s identical test-side
     * `withTenant`/`resolveTenantIdBySlug` pattern for a different table.
     */
    async function setGateMode(mode: 'off' | 'shadow' | 'on'): Promise<void> {
      const { PrismaService, withTenant, resolveTenantIdBySlug } = await import('@landfall/persistence');
      const prisma = stack.app.get(PrismaService);
      const tenantId = (await resolveTenantIdBySlug(prisma, slugA))!;
      await withTenant(prisma, tenantId, (tx) =>
        tx.organization.update({
          where: { id: tenantId },
          data: { admissionPolicy: { mode, enabled: mode === 'on', enabledAt: new Date().toISOString() } as never },
        }),
      );
    }

    async function openIncident(title: string): Promise<{ id: string; displayId: string }> {
      const inc = (await request(server).post(`/o/${slugA}/incidents`).set(authA).expect(201)).body as {
        id: string;
        displayId: string;
      };
      // Feature 20260904-095747 (D7): the create already declared this incident
      // at seq 0, so the title-setting declaration lands at the head.
      const head = (
        await request(server).get(`/o/${slugA}/incidents/${inc.id}/events`).set(authA).expect(200)
      ).body as Array<{ seq: number }>;
      await request(server)
        .post(`/o/${slugA}/incidents/${inc.id}/events`)
        .set(authA)
        .send({
          type: 'incident.opened',
          expectedSeq: head.length ? Math.max(...head.map((e) => e.seq)) + 1 : 0,
          payload: { title, status: 'open', severity: 'sev-2' },
        })
        .expect(201);
      return inc;
    }

    /** An agent-authored, staged claim — never corroborated by this call alone.
     * Returns the seq it landed on: since feature 20260904-095747 (D7) the
     * incident is declared at seq 0 by its own create, so the claim's seq is
     * read from the head rather than counted from the title event. */
    async function stageAgentClaim(id: string, claimClass: string, statement: string): Promise<number> {
      const head = (
        await request(server).get(`/o/${slugA}/incidents/${id}/events`).set(authA).expect(200)
      ).body as Array<{ seq: number }>;
      const seq = head.length ? Math.max(...head.map((e) => e.seq)) + 1 : 0;
      await request(server)
        .post(`/o/${slugA}/incidents/${id}/events`)
        .set(authA)
        .send({
          type: 'claim.staged',
          expectedSeq: seq,
          payload: {
            claimClass,
            statement,
            provenance: [],
            contradicts: [],
            humanActorId: '',
            agentInstanceId: 'diagnosis-agent',
            displayName: 'Diagnosis Agent',
            kind: 'agent',
            at: new Date().toISOString(),
          },
        })
        .expect(201);
      return seq;
    }

    beforeAll(async () => {
      await drainThrottle(stack.app);
      client = (await connectClient(baseUrl, slugA, sessionA)).client;
    });

    afterAll(async () => {
      // Leave slugA exactly as every other describe block in this file found
      // it — the shipped default — regardless of where Jest happens to run
      // this block relative to the others.
      await setGateMode('off');
    });

    it('T003 — FR-001: shadow does not change the brief at all vs. off, for the same unadmitted claim', async () => {
      const inc = await openIncident('Shadow-mode parity check');
      // `correlation` on the `incident` kind (kinds.ts) needs one corroborator
      // plus a human in the chain — staged and left uncorroborated here, so
      // it can never cross regardless of gate mode.
      await stageAgentClaim(inc.id, 'correlation', 'the 5xx spike tracks the origin rollback');

      await setGateMode('off');
      const offBrief = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: inc.displayId } }),
      );

      await setGateMode('shadow');
      const shadowBrief = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: inc.displayId } }),
      );

      // `elapsed` advances with wall-clock time; everything the brief
      // ASSERTS must not — the same `stable()` normalization this file's own
      // SC-006 ('byte-identical across repeated calls') test already uses.
      const stable = (b: Record<string, unknown>) => {
        const { elapsed: _e, ...rest } = b;
        return JSON.stringify(rest);
      };
      expect(stable(shadowBrief)).toBe(stable(offBrief));
      expect(String(shadowBrief.confidenceNote)).toContain('has not enabled corroboration');
      expect(shadowBrief.impact).toEqual({ unknown: true });
    });

    it('T004 — FR-002: gate on reflects a claim that has crossed its admission bar', async () => {
      const inc = await openIncident('Admitted-claim brief check');
      // The gate must already be 'on' BEFORE the claim is staged: FR-038's
      // grandfathering auto-admits anything that PREDATES the moment a gate
      // was switched on for this tenant (`admission-gate.service.ts`), which
      // would otherwise admit this claim for free and prove nothing about
      // real corroboration-based admission.
      await setGateMode('on');
      const seq = await stageAgentClaim(inc.id, 'correlation', 'the 5xx spike tracks the origin rollback');

      // The owner corroborates through the real HTTP surface — the same
      // admission path `admission.integration-spec.ts`'s US1 test uses.
      await request(server)
        .post(`/o/${slugA}/incidents/${inc.id}/claims/${seq}/position`)
        .set(authA)
        .send({ position: 'corroborate', reason: 'matches the deploy log' })
        .expect(202);

      const brief = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: inc.displayId } }),
      );
      expect(brief.impact).toMatchObject({ confidence: 'established', basis: 'admitted-claim' });
      expect(String((brief.impact as { value?: string }).value)).toContain('5xx spike tracks the origin rollback');
      expect(JSON.stringify(brief.workingTheories)).not.toContain('5xx spike tracks the origin rollback');
    });

    it('T005 — FR-002: gate on treats a staged, not-yet-admitted claim exactly like the off state (never partial, never guessed)', async () => {
      const inc = await openIncident('Not-yet-admitted brief check');
      // Same ordering note as T004: the gate must be 'on' before staging, or
      // FR-038 grandfathering auto-admits the claim regardless of corroboration
      // and this test would prove nothing (caught live: an earlier version of
      // this test staged first and got `trigger: 'grandfathered'`, not the
      // real not-yet-admitted outcome this scenario is meant to exercise).
      await setGateMode('on');
      // `causal` on the `incident` kind needs TWO corroborators plus both a
      // human and a member in the chain (kinds.ts) — left at zero, it can
      // never cross.
      await stageAgentClaim(inc.id, 'causal', 'the CDN origin rollback caused the 5xx spike');

      const brief = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: inc.displayId } }),
      );

      // Treated exactly as a never-staged assertion (spec.md US1 scenario
      // 3): absent from impact, absent from established anything, present
      // only as a working theory — never a partial or guessed value.
      expect(brief.impact).toEqual({ unknown: true });
      expect(JSON.stringify(brief)).not.toContain('"basis":"admitted-claim"');
      const theories = brief.workingTheories as Array<{ statement: string; basis: string }>;
      expect(
        theories.some((t) => t.statement.includes('CDN origin rollback') && t.basis === 'agent-hypothesis'),
      ).toBe(true);
    });
  });

  describe('statelessness (FR-044)', () => {
    beforeAll(() => drainThrottle(stack.app));

    it('serves a credential minted by one request path from a fresh transport with no shared memory', async () => {
      const { provider } = await connectClient(baseUrl, slugA, sessionA);
      const token = provider.tokensValue!.access_token;
      // A brand-new transport, no client state carried over: the credential is
      // self-contained and the scope is re-derived from the database, so any
      // replica sharing the database serves it.
      for (const attempt of [1, 2]) {
        await request(server)
          .post(`/o/${slugA}/mcp`)
          .set('Authorization', `Bearer ${token}`)
          .set('Accept', 'application/json, text/event-stream')
          .send({ jsonrpc: '2.0', id: attempt, method: 'tools/list', params: {} })
          .expect(200);
      }
    });
  });
});
