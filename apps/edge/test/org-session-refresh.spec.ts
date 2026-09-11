// org-session-refresh.spec.ts — specs/20260911-153730-org-signin-dashboard, T016.
//
// The background refresh timer (research.md R2/R8, FR-011): quiet rotation
// on success, a distinguishable (not silently-stale, not a crash) state on
// failure. `orgRefreshIntervalMs` lets this run in milliseconds instead of
// the real 45-minute cadence.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { InMemoryCredentialStore } from '../src/daemon/mirror/credential-store';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { fakeSocketFactory } from './support/fake-socket';
import { startStubControlPlane, type StubControlPlane } from './support/stub-control-plane';

interface OrgSessionSummary {
  signedIn: boolean;
  expiresSoon?: boolean;
}
interface AgedOrgEnvelope<T> {
  value: T;
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  what: string,
  timeoutMs = 8_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('org session — background refresh (US1, FR-011)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let client: DaemonRpcClient;
  let credentialStore: InMemoryCredentialStore;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-org-refresh-'));
    stub = await startStubControlPlane();
    credentialStore = new InMemoryCredentialStore();
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'v.sock'),
      lockPath: join(dir, 'run', 'v.pid'),
      dbPath: join(dir, 'mirror', 'v.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      webBase: 'https://app.example.test',
      credentialStore,
      openBrowser: () => undefined,
      orgRefreshIntervalMs: 30, // real cadence is 45 minutes
      orgRefreshRetryIntervalMs: 30, // real retry cadence is 2 minutes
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

  it('quietly rotates the access and refresh tokens on schedule, with no ambient error', async () => {
    await client.call('org.signIn', {});
    // Waits on the daemon's OWN post-refresh write, not merely the stub
    // having received the call — under load, the daemon may not have
    // finished processing the response the instant the stub recorded the
    // request, and asserting against `edgeRefreshCalls.length` alone is a
    // real race window this closes.
    await waitFor(
      () => (credentialStore.read() ?? '').startsWith('lf_refresh_stub-rotated-'),
      'the daemon to persist the rotated refresh token',
    );
    // The rotated token, not the original — proof the daemon adopted the
    // NEW refresh token rather than reusing the one it started with.
    expect(credentialStore.read()).not.toBe(stub.orgHandoffRefreshToken);

    const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(session.value.signedIn).toBe(true);
    expect(session.value.expiresSoon).toBeUndefined();
  });

  it('keeps rotating across multiple cycles — proves rescheduling, not a one-shot timer', async () => {
    await client.call('org.signIn', {});
    await waitFor(() => stub.edgeRefreshCalls.length >= 3, 'three background refreshes');
  });

  it('on a failed refresh, marks the session expiresSoon rather than silently continuing or signing out', async () => {
    await client.call('org.signIn', {});
    await waitFor(() => stub.edgeRefreshCalls.length >= 1, 'the first background refresh');
    stub.edgeRefreshFails = true;

    await waitFor(async () => {
      const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
      return session.value.expiresSoon === true;
    }, 'the session to report expiresSoon after a failed refresh');

    // Still signed in — a transient failure must not sign the user out
    // (FR-011: distinguishable, not destructive).
    const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
    expect(session.value.signedIn).toBe(true);
  });

  it('recovers: a subsequent successful refresh clears expiresSoon', async () => {
    await client.call('org.signIn', {});
    await waitFor(() => stub.edgeRefreshCalls.length >= 1, 'the first background refresh');
    stub.edgeRefreshFails = true;
    await waitFor(async () => {
      const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
      return session.value.expiresSoon === true;
    }, 'expiresSoon to be set');

    stub.edgeRefreshFails = false;
    await waitFor(async () => {
      const session = await client.call<AgedOrgEnvelope<OrgSessionSummary>>('org.session');
      return session.value.expiresSoon === undefined;
    }, 'expiresSoon to clear after recovery');
  });
});
