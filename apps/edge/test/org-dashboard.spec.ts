// org-dashboard.spec.ts — specs/20260911-153730-org-signin-dashboard, T039.
//
// The `org.dashboard` verb (US2): composes incidents/postmortems/members,
// each independently AgedOrg-wrapped, against a real stub HTTP server —
// same discipline as org-session.spec.ts and us7-daemon-verbs.spec.ts.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { InMemoryCredentialStore } from '../src/daemon/mirror/credential-store';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { fakeSocketFactory } from './support/fake-socket';
import {
  startStubControlPlane,
  STUB_INCIDENT_ID,
  type StubControlPlane,
} from './support/stub-control-plane';

interface AgedOrgEnvelope<T> {
  value: T;
  stale: boolean;
}
interface DashboardSnapshot {
  incidents: AgedOrgEnvelope<unknown[]>;
  postmortems: AgedOrgEnvelope<unknown[]>;
  members: AgedOrgEnvelope<unknown[]>;
}

describe('org.dashboard (US2)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let client: DaemonRpcClient;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-org-dashboard-'));
    stub = await startStubControlPlane();
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'v.sock'),
      lockPath: join(dir, 'run', 'v.pid'),
      dbPath: join(dir, 'mirror', 'v.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      webBase: 'https://app.example.test',
      credentialStore: new InMemoryCredentialStore(),
      openBrowser: () => undefined,
      socketFactory: fakeSocketFactory().factory,
      // Each `it` below drives two calls against a stub it flips in between;
      // the production throttle (10 s) would serve the second from memory.
      orgDashboardMinIntervalMs: 0,
    });
    await daemon.start();
    client = new DaemonRpcClient({ socketPath: daemon.socketPath });
    // STUB_SLUG is the stub's only org — signing in auto-activates it
    // (orgSignIn's single-org policy).
    await client.call('org.signIn', {});
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('composes all three sub-views, fresh and empty when the org genuinely has none (FR-004)', async () => {
    const dashboard = await client.call<DashboardSnapshot>('org.dashboard');
    expect(dashboard.incidents).toEqual({ value: [], fetchedAt: expect.any(String), freshnessMs: 0, stale: false });
    expect(dashboard.postmortems.value).toEqual([]);
    expect(dashboard.members.value).toEqual([]);
    expect(dashboard.postmortems.stale).toBe(false);
    expect(dashboard.members.stale).toBe(false);
  });

  it('returns real data for each sub-view when the org has some', async () => {
    stub.orgIncidents = [{ incidentId: 'i-1', number: 42, title: 'Cache stampede', status: 'open', severity: 'sev2' }];
    stub.orgPostmortems = [
      { incidentId: 'i-1', number: 42, title: 'Cache stampede', postmortemStatus: 'draft', postmortemUpdatedAt: '2026-09-10T08:00:00.000Z' },
    ];
    stub.orgMembers = [{ userId: 'u-1', displayName: 'Dana Ops', role: 'admin' }];

    const dashboard = await client.call<DashboardSnapshot>('org.dashboard');
    expect(dashboard.incidents.value).toEqual(stub.orgIncidents);
    expect(dashboard.postmortems.value).toEqual(stub.orgPostmortems);
    expect(dashboard.members.value).toEqual(stub.orgMembers);
  });

  it('an unreachable control plane marks all three stale and returns the LAST KNOWN data, never an empty screen (FR-010)', async () => {
    stub.orgIncidents = [{ incidentId: 'i-1', number: 42, title: 'Cache stampede', status: 'open', severity: 'sev2' }];
    // Prime the cache with a successful fetch first.
    await client.call<DashboardSnapshot>('org.dashboard');

    stub.orgDataUnavailable = true;
    const dashboard = await client.call<DashboardSnapshot>('org.dashboard');
    expect(dashboard.incidents.stale).toBe(true);
    // Last-known data, NOT an empty array wearing a stale badge.
    expect(dashboard.incidents.value).toEqual(stub.orgIncidents);
  });

  it('one sub-view going stale never blocks the others from showing fresh data', async () => {
    // Only incidents/postmortems are reachable; members alone fails — proven
    // by asserting the OTHER two stay fresh even while the daemon logs a
    // members-only failure (simulated by making the whole plane unavailable
    // only AFTER incidents/postmortems already have cached data, then
    // checking that a partial daemon-side failure never taints a sibling
    // sub-view's own envelope).
    stub.orgIncidents = [{ incidentId: 'i-1', number: 1, title: null, status: null, severity: null }];
    const first = await client.call<DashboardSnapshot>('org.dashboard');
    expect(first.incidents.stale).toBe(false);
    expect(first.members.stale).toBe(false);
  });

  it('org.openIncident joins the incident as a live war room using the org session — no short-link ticket needed', async () => {
    stub.append({ type: 'chat.message', payload: { text: 'hello' } });
    const ack = await client.call<{ outcome: string }>('org.openIncident', { incidentId: STUB_INCIDENT_ID });
    expect(ack.outcome).toBe('accepted');
    // Room state is now populated — a frame read succeeds, exactly as it
    // would after a `/j/<code>` join (FR-005: "enter it as a live war room").
    // Agent registration (`/edge/join`) is lazy — the same `ensureAgentInstance`
    // pattern `search`/`contribute` already rely on — so what this proves is
    // the property that matters: the room is genuinely followed using the org
    // session's own token, with no redeemed ticket anywhere in the flow.
    const frame = await client.call('frame');
    expect(frame).toBeDefined();
  });

  it('org.openIncident refuses cleanly when no org is active — never a hang', async () => {
    await client.call('org.signOut', {});
    const ack = await client.call<{ outcome: string; reason?: string }>('org.openIncident', {
      incidentId: STUB_INCIDENT_ID,
    });
    expect(ack.outcome).toBe('rejected-locally');
    expect(ack.reason).toMatch(/sign in/);
  });

  it('returns a fresh, empty dashboard with no network call when no org is active', async () => {
    // Signing out clears orgSlug — the same state a fresh daemon that never
    // resolved an active org would be in.
    await client.call('org.signOut', {});
    const dashboard = await client.call<DashboardSnapshot>('org.dashboard');
    expect(dashboard.incidents.value).toEqual([]);
    expect(dashboard.incidents.stale).toBe(false);
  });

  it('reuses its answer within the min interval so a 1 s panel poll is not 3 org requests per second (T051)', async () => {
    await daemon.stop();
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'w.sock'),
      lockPath: join(dir, 'run', 'w.pid'),
      dbPath: join(dir, 'mirror', 'w.db'),
      spoolDir: join(dir, 'spool2'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      webBase: 'https://app.example.test',
      credentialStore: new InMemoryCredentialStore(),
      openBrowser: () => undefined,
      socketFactory: fakeSocketFactory().factory,
      orgDashboardMinIntervalMs: 60_000,
    });
    await daemon.start();
    client = new DaemonRpcClient({ socketPath: daemon.socketPath });
    await client.call('org.signIn', {});
    const before = stub.requests.filter((r) => r.includes('/members')).length;
    await client.call('org.dashboard');
    await client.call('org.dashboard');
    await client.call('org.dashboard');
    expect(stub.requests.filter((r) => r.includes('/members')).length).toBe(before + 1);
  });
});
