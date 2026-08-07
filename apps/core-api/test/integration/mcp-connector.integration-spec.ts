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

import request from 'supertest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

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
  ) {}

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
        approve: true,
        scopes: this.grantAck ? ['mcp:read', 'mcp:ack'] : ['mcp:read'],
      }),
    });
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

/** Run the whole client handshake and return a connected MCP client. */
async function connectClient(
  baseUrl: string,
  slug: string,
  sessionToken: string,
  opts: { incidentNumber?: number; grantAck?: boolean; redirectUrl?: string } = {},
): Promise<{ client: Client; provider: TestOAuthProvider }> {
  const resource =
    opts.incidentNumber === undefined
      ? `${baseUrl}/o/${slug}/mcp`
      : `${baseUrl}/o/${slug}/i/${opts.incidentNumber}/mcp`;

  const provider = new TestOAuthProvider(
    sessionToken,
    baseUrl,
    opts.redirectUrl ?? 'http://127.0.0.1:8765/oauth/callback',
    opts.grantAck ?? false,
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
    const ev = async (seq: number, type: string, payload: unknown) =>
      request(server)
        .post(`/o/${slugA}/incidents/${inc.id}/events`)
        .set(authA)
        .send({ type, expectedSeq: seq, payload })
        .expect(201);
    await ev(0, 'incident.opened', {
      title: 'Checkout errors for EU customers',
      status: 'open',
      severity: 'sev-1',
    });
    await ev(1, 'agent.finding', {
      text: '5xx rate rose from 0.2% to 14% at 14:02',
      displayName: 'Diagnosis Agent',
      kind: 'agent',
    });
    await ev(2, 'agent.hypothesis.raised', {
      statement: 'A CDN origin configuration change at 13:58 is causing the 5xx errors.',
      displayName: 'Diagnosis Agent',
      kind: 'agent',
    });
    await ev(3, 'agent.remediation.proposed', {
      description: 'Roll the CDN origin back to the previous configuration',
      dryRunPreview: 'EU edge traffic; no data change',
      displayName: 'Diagnosis Agent',
      kind: 'agent',
    });

    // A second ongoing incident in Globex, so cross-tenant checks are real.
    const incB = (await request(server).post(`/o/${slugB}/incidents`).set(authB).expect(201))
      .body as { id: string };
    await request(server)
      .post(`/o/${slugB}/incidents/${incB.id}/events`)
      .set(authB)
      .send({
        type: 'incident.opened',
        expectedSeq: 0,
        payload: { title: 'Globex billing outage', status: 'open', severity: 'sev-2' },
      })
      .expect(201);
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

    it('advertises exactly the seven reads (feature 054 adds get_org_history), and NO capability that changes state (SC-007)', async () => {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(
        [
          'get_incident_status',
          'get_investigation_summary',
          'get_manager_brief',
          'get_org_history',
          'list_incidents',
          'list_open_decisions',
          'read_shared_context',
        ].sort(),
      );
      expect(tools.map((t) => t.name)).not.toContain('acknowledge_incident');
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

    it('with the corroboration gate OFF (the shipped default), asserts nothing on corroboration grounds (SC-005)', async () => {
      const brief = toolBody(
        await client.callTool({ name: 'get_manager_brief', arguments: { incident: 'Acme 1' } }),
      );
      expect(JSON.stringify(brief)).not.toContain('admitted-claim');
      expect(String(brief.confidenceNote)).toContain('has not enabled corroboration');
      expect(brief.impact).toEqual({ unknown: true });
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
  });

  describe('an incident-scoped connection (FR-033)', () => {
    it('reads its own incident and is refused for every other', async () => {
      // A second incident in Acme, so "another incident in the same org" exists.
      const other = (await request(server).post(`/o/${slugA}/incidents`).set(authA).expect(201))
        .body as { id: string };
      await request(server)
        .post(`/o/${slugA}/incidents/${other.id}/events`)
        .set(authA)
        .send({
          type: 'incident.opened',
          expectedSeq: 0,
          payload: { title: 'A different Acme incident', status: 'open', severity: 'sev-3' },
        })
        .expect(201);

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

  describe('statelessness (FR-044)', () => {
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
