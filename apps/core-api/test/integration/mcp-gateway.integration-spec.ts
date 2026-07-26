// mcp-gateway.integration-spec.ts — feature 030 security + read gates over the
// REAL stack (Testcontainers Postgres + RLS + the booted NestJS app). Proves:
//   • auth default-deny (SC-005): a transport call with no bearer → 401 +
//     WWW-Authenticate, 0 incident data;
//   • tenant-scoping (SC-004): a session in tenant A cannot resolve into tenant
//     B and cannot read a tenant-B incident id (crafted) → denied, 0 leakage;
//   • read-only (SC-003): no write/state-change tool is reachable — dispatchTool
//     rejects every write tool name without touching the reader;
//   • the four read projections return the authoritative, tenant-scoped,
//     ongoing-filtered state (US2/US3);
//   • OAuth discovery metadata is served (US1/US4).
//
// Auth uses the platform's native session token (the same verifyLandfallToken
// the gateway calls); the Keycloak RS256 branch is the production mobile path
// and is unit-covered in libs/auth. NO REAL NETWORK: Keycloak points at a closed
// port in the harness, so the DCR forward (unit-tested with a mock) is not
// exercised here.
process.env.MCP_GATEWAY_ENABLED = 'true';

import request from 'supertest';
import type { Server } from 'node:http';
import { dispatchTool, type MobileSessionScope } from '@landfall/mcp-gateway';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { McpGatewayService } from '../../src/mcp-gateway/mcp-gateway.service';
import { McpIncidentReader } from '../../src/mcp-gateway/incident-reader';

describe('remote MCP gateway (feature 030) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let gateway: McpGatewayService;
  let reader: McpIncidentReader;

  const slugA = 'mcp-tenant-a';
  const slugB = 'mcp-tenant-b';
  let tokenA: string;
  let tokenB: string;
  let incAopen: string;
  let incAclosed: string;
  let incBopen: string;

  const authA = { Authorization: '' };

  beforeAll(async () => {
    process.env.MCP_GATEWAY_ENABLED = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();
    gateway = stack.app.get(McpGatewayService);
    reader = stack.app.get(McpIncidentReader);

    // --- tenant A ---
    tokenA = await onboardUser(stack.app, stack.mailhogApiUrl, 'a-owner@example.com');
    authA.Authorization = `Bearer ${tokenA}`;
    await request(server).post('/onboarding/organizations').set(authA).send({ name: 'Tenant A', slug: slugA }).expect(201);
    const a1 = (await request(server).post(`/o/${slugA}/incidents`).set(authA).expect(201)).body as { id: string };
    incAopen = a1.id;
    await request(server).post(`/o/${slugA}/incidents/${incAopen}/events`).set(authA)
      .send({ type: 'incident.opened', expectedSeq: 0, payload: { title: 'Checkout 5xx', status: 'open', severity: 'sev1' } }).expect(201);
    await request(server).post(`/o/${slugA}/incidents/${incAopen}/events`).set(authA)
      .send({ type: 'agent.finding', expectedSeq: 1, payload: { text: 'ALB 5xx spiking', resource: 'alb', displayName: 'Ada', kind: 'member' } }).expect(201);
    await request(server).post(`/o/${slugA}/incidents/${incAopen}/events`).set(authA)
      .send({ type: 'agent.hypothesis.raised', expectedSeq: 2, payload: { statement: 'bad deploy', confidence: 0.7, displayName: 'Diagnosis Agent', kind: 'agent' } }).expect(201);
    await request(server).post(`/o/${slugA}/incidents/${incAopen}/events`).set(authA)
      .send({ type: 'agent.remediation.proposed', expectedSeq: 3, payload: { description: 'rollback deploy', dryRunPreview: 'kubectl rollout undo', displayName: 'Diagnosis Agent', kind: 'agent' } }).expect(201);

    const a2 = (await request(server).post(`/o/${slugA}/incidents`).set(authA).expect(201)).body as { id: string };
    incAclosed = a2.id;
    await request(server).post(`/o/${slugA}/incidents/${incAclosed}/events`).set(authA)
      .send({ type: 'incident.opened', expectedSeq: 0, payload: { title: 'Old latency blip', status: 'open', severity: 'sev3' } }).expect(201);
    await request(server).post(`/o/${slugA}/incidents/${incAclosed}/events`).set(authA)
      .send({ type: 'status.changed', expectedSeq: 1, payload: { status: 'resolved' } }).expect(201);

    // --- tenant B (a different owner, a secret incident A must never see) ---
    tokenB = await onboardUser(stack.app, stack.mailhogApiUrl, 'b-owner@example.com');
    const authB = { Authorization: `Bearer ${tokenB}` };
    await request(server).post('/onboarding/organizations').set(authB).send({ name: 'Tenant B', slug: slugB }).expect(201);
    const b1 = (await request(server).post(`/o/${slugB}/incidents`).set(authB).expect(201)).body as { id: string };
    incBopen = b1.id;
    await request(server).post(`/o/${slugB}/incidents/${incBopen}/events`).set(authB)
      .send({ type: 'incident.opened', expectedSeq: 0, payload: { title: 'TENANT-B-SECRET', status: 'open', severity: 'sev1' } }).expect(201);
  }, 300_000);

  afterAll(async () => { await stack?.stop(); });

  async function scopeA(): Promise<MobileSessionScope> {
    return gateway.resolveScope(tokenA, slugA);
  }

  // --- SC-005 auth default-deny ---
  it('rejects an unauthenticated transport call with 401 + WWW-Authenticate and no data', async () => {
    const res = await request(server).post(`/o/${slugA}/mcp`).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain('resource_metadata=');
    expect(JSON.stringify(res.body)).not.toContain('Checkout 5xx');
  });

  it('rejects an invalid/garbage bearer token with 401', async () => {
    const res = await request(server).post(`/o/${slugA}/mcp`).set({ Authorization: 'Bearer not-a-real-token' })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(401);
  });

  // --- SC-004 tenant-scoping at the SESSION level ---
  it('a valid member resolves a scope limited to their own tenant incidents', async () => {
    const scope = await scopeA();
    expect(scope.tenantId).toBeDefined();
    expect(scope.authorizedIncidentIds.sort()).toEqual([incAopen, incAclosed].sort());
    expect(scope.authorizedIncidentIds).not.toContain(incBopen);
  });

  it('a tenant-A member cannot establish a session in tenant B (cross-tenant, default-deny)', async () => {
    await expect(gateway.resolveScope(tokenA, slugB)).rejects.toBeTruthy();
  });

  // --- SC-004 tenant-scoping at the TOOL level (zero leakage) ---
  it('denies a crafted cross-tenant incidentId with 0 leakage of tenant B content', async () => {
    const scope = await scopeA();
    for (const tool of ['get_incident_status', 'get_investigation_summary', 'read_shared_context']) {
      const res = await dispatchTool(tool, { incidentId: incBopen }, scope, reader);
      expect(res.isError).toBe(true);
      expect(res.content[0].text).not.toContain('TENANT-B-SECRET');
    }
  });

  // --- SC-003 no write/state-change tool reachable ---
  it('no write/state-change tool is reachable over the gateway (0 state change)', async () => {
    const scope = await scopeA();
    const before = (await request(server).get(`/o/${slugA}/incidents/${incAopen}/events`).set(authA)).body;
    for (const tool of ['post_finding', 'note', 'post_widget', 'upload_artifact', 'propose_action', 'record_activity', 'join_war_room']) {
      const res = await dispatchTool(tool, { incidentId: incAopen, text: 'x', description: 'x' }, scope, reader);
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain('unknown tool');
    }
    const after = (await request(server).get(`/o/${slugA}/incidents/${incAopen}/events`).set(authA)).body;
    expect(after).toEqual(before); // timeline unchanged — nothing was written
  });

  // --- US2: ongoing list + status + summary ---
  it('list_incidents returns only ongoing (open) tenant-A incidents (closed excluded, B excluded)', async () => {
    const scope = await scopeA();
    const res = await dispatchTool('list_incidents', {}, scope, reader);
    const view = JSON.parse(res.content[0].text) as { incidents: Array<{ incidentId: string; title: string; lifecycle: string }> };
    const ids = view.incidents.map((i) => i.incidentId);
    expect(ids).toContain(incAopen);
    expect(ids).not.toContain(incAclosed); // resolved → excluded from ongoing
    expect(ids).not.toContain(incBopen); // cross-tenant → never listed
    expect(view.incidents.every((i) => i.lifecycle === 'open')).toBe(true);
    expect(JSON.stringify(view)).not.toContain('TENANT-B-SECRET');
  });

  it('get_incident_status reports an honest closed lifecycle for a resolved incident (FR-008)', async () => {
    const scope = await scopeA();
    const res = await dispatchTool('get_incident_status', { incidentId: incAclosed }, scope, reader);
    const view = JSON.parse(res.content[0].text) as { lifecycle: string; title: string };
    expect(view.lifecycle).toBe('resolved');
    expect(view.title).toBe('Old latency blip');
  });

  it('get_incident_status + summary reflect the live investigation (findings/hypothesis/pending approval)', async () => {
    const scope = await scopeA();
    const status = JSON.parse((await dispatchTool('get_incident_status', { incidentId: incAopen }, scope, reader)).content[0].text) as {
      phase: string; pendingApproval: boolean; leadingHypothesis?: string;
    };
    expect(status.phase).toBe('awaiting approval');
    expect(status.pendingApproval).toBe(true);
    expect(status.leadingHypothesis).toBe('bad deploy');

    const summary = JSON.parse((await dispatchTool('get_investigation_summary', { incidentId: incAopen }, scope, reader)).content[0].text) as {
      findingsCount: number; summary: string;
    };
    expect(summary.findingsCount).toBeGreaterThanOrEqual(1);
    expect(summary.summary).toContain('finding');
  });

  // --- US3: shared context (attributed, propose-only, injection-safe) ---
  it('read_shared_context surfaces attributed events + a propose-only fix (never approvable)', async () => {
    const scope = await scopeA();
    const res = await dispatchTool('read_shared_context', { incidentId: incAopen }, scope, reader);
    const view = JSON.parse(res.content[0].text) as {
      events: Array<{ who: string; kind: string; text: string }>;
      currentHypothesis?: string;
      proposedFixes: Array<{ status: string; proposedBy: string; description: string }>;
    };
    expect(view.currentHypothesis).toBe('bad deploy');
    expect(view.proposedFixes[0].status).toBe('awaiting-approval');
    expect(view.proposedFixes[0].proposedBy).toBe('Diagnosis Agent');
    // attribution is by display name/kind, never a raw id
    expect(view.events.some((e) => e.who === 'Ada' && e.kind === 'member')).toBe(true);
    const flat = JSON.stringify(view);
    expect(flat).not.toContain('a-owner@example.com');
  });

  // --- US1/US4 discovery metadata ---
  it('serves protected-resource metadata pointing at the Keycloak realm', async () => {
    const res = await request(server).get(`/.well-known/oauth-protected-resource/o/${slugA}/mcp`).expect(200);
    const md = res.body as { resource: string; authorization_servers: string[] };
    expect(md.resource).toContain(`/o/${slugA}/mcp`);
    expect(md.authorization_servers[0]).toContain('/realms/landfall');
  });

  it('serves authorization-server metadata advertising PKCE-S256 + a DCR registration_endpoint', async () => {
    const res = await request(server).get('/.well-known/oauth-authorization-server').expect(200);
    const md = res.body as { registration_endpoint: string; code_challenge_methods_supported: string[] };
    expect(md.registration_endpoint).toContain('/mcp/register');
    expect(md.code_challenge_methods_supported).toEqual(['S256']);
  });

  it('rejects an unsafe DCR request with 400 (safe policy, no unrestricted client creation)', async () => {
    const res = await request(server).post('/mcp/register').send({ redirect_uris: ['http://evil/cb'], token_endpoint_auth_method: 'client_secret_basic' });
    expect(res.status).toBe(400);
  });
});
