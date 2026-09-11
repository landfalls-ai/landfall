// org-session.spec.ts — specs/20260911-153730-org-signin-dashboard, T015.
//
// User Story 1: sign in, stay signed in, sign out. Against a REAL stub HTTP
// server (`stub-control-plane.ts`), same testing discipline as
// `us7-daemon-verbs.spec.ts` — a mocked `fetch` would prove the daemon
// handles a resolved promise, not a real round trip over a real socket.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { InMemoryCredentialStore } from '../src/daemon/mirror/credential-store';
import { ORG_VERBS, IPC_VERBS, READ_VERBS, WRITE_VERBS, FORBIDDEN_VERBS } from '../src/daemon/ipc/protocol';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { fakeSocketFactory } from './support/fake-socket';
import { startStubControlPlane, type StubControlPlane } from './support/stub-control-plane';

interface OrgSessionSummary {
  signedIn: boolean;
  email?: string;
  orgName?: string;
  orgSlug?: string;
  expiresSoon?: boolean;
}
interface AgedOrgEnvelope<T> {
  value: T;
  fetchedAt: string;
  freshnessMs: number;
  stale: boolean;
}
interface WriteAck {
  outcome: 'accepted' | 'rejected-locally';
  reason?: string;
}

describe('org session — sign in, session persistence, sign out (US1)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let client: DaemonRpcClient;
  let credentialStore: InMemoryCredentialStore;
  let openedUrls: string[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-org-session-'));
    stub = await startStubControlPlane();
    credentialStore = new InMemoryCredentialStore();
    openedUrls = [];
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'v.sock'),
      lockPath: join(dir, 'run', 'v.pid'),
      dbPath: join(dir, 'mirror', 'v.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      webBase: 'https://app.example.test',
      credentialStore,
      openBrowser: (url) => {
        openedUrls.push(url);
      },
      socketFactory: fakeSocketFactory().factory,
    });
    await daemon.start();
    client = new DaemonRpcClient({ socketPath: daemon.socketPath });
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('declares ORG_VERBS, panel-callable and forbids the same names as every other category', () => {
    expect([...ORG_VERBS]).toEqual([
      'org.session',
      'org.dashboard',
      'org.list',
      'org.signIn',
      'org.switch',
      'org.signOut',
      'org.openIncident',
    ]);
    for (const verb of ORG_VERBS) {
      expect(IPC_VERBS as readonly string[]).toContain(verb);
      expect(READ_VERBS as readonly string[]).not.toContain(verb);
      expect(WRITE_VERBS as readonly string[]).not.toContain(verb);
    }
    for (const forbidden of FORBIDDEN_VERBS) expect(IPC_VERBS as readonly string[]).not.toContain(forbidden);
  });

  it('reports signed-out before any sign-in, with no room required', async () => {
    const result = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(result.value).toEqual({ signedIn: false });
    expect(result.stale).toBe(false);
  });

  it('signs in via the browser handoff, opens the /cli-auth URL, and never returns a token to the panel', async () => {
    const ack = await client.call<WriteAck>('org.signIn', { idempotencyKey: 'k1' });
    expect(ack.outcome).toBe('accepted');
    expect(openedUrls).toHaveLength(1);
    expect(openedUrls[0]).toMatch(/^https:\/\/app\.example\.test\/cli-auth\?nonce=/);

    const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(session.value.signedIn).toBe(true);
    // Single-org auto-resolution (orgSignIn's documented policy): the stub's
    // one organization is activated automatically.
    expect(session.value.orgSlug).toBe('stub-org');
    expect(session.value.orgName).toBe('Stub Org');
    // Never a token anywhere in the response — the hard invariant.
    expect(JSON.stringify(session)).not.toContain(stub.orgHandoffAccessToken);
    expect(JSON.stringify(session)).not.toContain(stub.orgHandoffRefreshToken);
  });

  it('persists the refresh token via the injected credential store, never the raw access token', async () => {
    await client.call('org.signIn', {});
    expect(credentialStore.read()).toBe(stub.orgHandoffRefreshToken);
  });

  it('survives a daemon restart: a stored refresh token silently re-derives the session (FR-003)', async () => {
    await client.call('org.signIn', {});
    await daemon.stop();

    // Reassign the outer `daemon`/`client` so `afterEach` closes THIS
    // instance exactly once, rather than double-closing the first (already
    // stopped) one.
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'v2.sock'),
      lockPath: join(dir, 'run', 'v2.pid'),
      dbPath: join(dir, 'mirror', 'v2.db'),
      spoolDir: join(dir, 'spool2'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      webBase: 'https://app.example.test',
      credentialStore, // the SAME store — simulating the real Keychain surviving a restart
      openBrowser: (url) => {
        openedUrls.push(url);
      },
      socketFactory: fakeSocketFactory().factory,
    });
    await daemon.start();
    client = new DaemonRpcClient({ socketPath: daemon.socketPath });

    // Startup recovery is fire-and-forget — poll briefly for it to land.
    let session: AgedOrgEnvelope<OrgSessionSummary> | undefined;
    for (let i = 0; i < 50; i += 1) {
      session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
      if (session.value.signedIn) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(session?.value.signedIn).toBe(true);
    // No SECOND browser handoff was needed — this is what "remember across
    // restarts" (FR-003) actually means.
    expect(openedUrls).toHaveLength(1);
  });

  it('signs out: revokes server-side, clears the Keychain entry, returns to signed-out', async () => {
    await client.call('org.signIn', {});
    expect(credentialStore.read()).toBeDefined();

    const ack = await client.call<WriteAck>('org.signOut', { idempotencyKey: 'k2' });
    expect(ack.outcome).toBe('accepted');
    expect(stub.edgeLogoutCalls).toEqual([stub.orgHandoffRefreshToken]);
    expect(credentialStore.read()).toBeUndefined();

    const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(session.value).toEqual({ signedIn: false });
  });

  it('lists organizations via org.list, proxying GET /me/organizations as-is', async () => {
    stub.myOrganizations = [
      { slug: 'acme', name: 'Acme', role: 'admin' },
      { slug: 'globex', name: 'Globex', role: 'member' },
    ];
    const result = await client.call<AgedOrgEnvelope<Array<{ slug: string; name: string; role: string }>>>(
      'org.list',
    );
    expect(result.value).toEqual([
      { slug: 'acme', name: 'Acme', role: 'admin' },
      { slug: 'globex', name: 'Globex', role: 'member' },
    ]);
  });

  it('does not auto-activate an org when the user belongs to more than one (FR-006a)', async () => {
    stub.myOrganizations = [
      { slug: 'acme', name: 'Acme', role: 'admin' },
      { slug: 'globex', name: 'Globex', role: 'member' },
    ];
    await client.call('org.signIn', {});
    const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(session.value.signedIn).toBe(true);
    expect(session.value.orgSlug).toBeUndefined();
    expect(session.value.orgName).toBeUndefined();
  });

  it('org.switch: in-place re-mint activates the new org and rotates the Keychain token', async () => {
    await client.call('org.signIn', {});
    const firstToken = credentialStore.read();

    stub.nextSwitchResult = {
      accessToken: 'stub-org-access-token-switched',
      refreshToken: 'lf_refresh_switched',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    };
    stub.myOrganizations = [{ slug: 'acme', name: 'Acme', role: 'admin' }];

    const ack = await client.call<WriteAck>('org.switch', { slug: 'acme' });
    expect(ack.outcome).toBe('accepted');
    expect(credentialStore.read()).toBe('lf_refresh_switched');
    expect(credentialStore.read()).not.toBe(firstToken);

    const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(session.value.orgSlug).toBe('acme');
    expect(session.value.orgName).toBe('Acme');
  });

  it('org.switch: "no sign-in path available" is a clear, terminal rejection — never a hang', async () => {
    await client.call('org.signIn', {});
    stub.nextSwitchResult = {}; // neither accessToken nor startUrl
    const ack = await client.call<WriteAck>('org.switch', { slug: 'acme' });
    expect(ack.outcome).toBe('rejected-locally');
    expect(ack.reason).toMatch(/not available/);
  });

  it('every ORG_VERBS handler works with NO room joined (research.md R4 — the opposite of TOOL_VERBS)', async () => {
    // Mirrors us7-daemon-verbs.spec.ts:91's TOOL_VERBS room-gate assertion,
    // in the opposite direction: none of these should throw or reject for
    // "join a war room first" the way search/contribute/signals.* do.
    const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(session.value).toEqual({ signedIn: false });

    const list = await client.call<AgedOrgEnvelope<unknown>>('org.list');
    expect(list.stale).toBe(false);

    const signInAck = await client.call<WriteAck>('org.signIn', {});
    expect(signInAck.outcome).toBe('accepted');

    const switchAck = await client.call<WriteAck>('org.switch', { slug: 'stub-org' });
    expect(['accepted', 'rejected-locally']).toContain(switchAck.outcome);

    const signOutAck = await client.call<WriteAck>('org.signOut', {});
    expect(signOutAck.outcome).toBe('accepted');
  });

  it('never touches the incident session: signing in while mid-incident via a link leaves both working (FR-008)', async () => {
    stub.append({ type: 'chat.message', payload: { text: 'hello' } });
    await client.call('join', { code: 'join-code-abc123' });
    await client.call('org.signIn', {});

    // The incident session is still intact — a frame read still works.
    const frame = await client.call('frame');
    expect(frame).toBeDefined();

    const orgSession = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(orgSession.value.signedIn).toBe(true);

    await client.call('org.signOut', {});
    // Signing out of the org must not disturb the still-joined incident.
    const frameAfter = await client.call('frame');
    expect(frameAfter).toBeDefined();
  });
});
