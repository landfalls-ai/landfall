// guardrail-fetch-attribution.spec.ts — the daemon's half of the guardrail
// read's authorization.
//
// `GET …/edge/guardrails` is now grant-checked server-side for an edge session:
// `PoliciesGuard` short-circuits an edge session past the OpenFGA membership
// check, so the route verifies a live `SignalsProxyGrant` for a named
// `agentInstanceId` instead — the same tuple, the same check, and for the same
// reason as `plugins/:source/invoke`
// (`apps/core-api/test/integration/edge-session-privilege.integration-spec.ts`
// is the server-side battery). A daemon that asks WITHOUT naming its instance is
// refused, so the fetch has to register first.
//
// Two properties, and the second is the one that is easy to get wrong:
//
//   1. the guardrail read carries the SERVER-ISSUED instance id;
//   2. attaching a room still performs exactly ONE `edge/join`. `attachRoom`
//      fires `drainSpool()` and `refreshGuardrails()` without awaiting either,
//      and both now need an instance id — so without a shared in-flight latch
//      both see an empty id, both register, and one daemon joins the room TWICE:
//      two `edge.participant.joined` events, two minted grants, and the first
//      instance left live until the incident resolves.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { fakeSocketFactory } from './support/fake-socket';
import {
  STUB_AGENT_INSTANCE_ID,
  STUB_JOIN_CODE,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

describe('the daemon names its agent instance when reading the rule set', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;

  beforeEach(async () => {
    dir = mkdtempSync('/tmp/edge-guardrail-fetch-');
    stub = await startStubControlPlane();
    stub.append({ type: 'incident.opened', payload: { title: 'CloudFront 5xx' } });

    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 't.sock'),
      lockPath: join(dir, 'run', 't.pid'),
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fakeSocketFactory().factory,
    });
    await daemon.start();
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async <T>(verb: string, params: Record<string, unknown> = {}): Promise<T> => {
    const handlers = (
      daemon as unknown as { verbs(): Record<string, (p: Record<string, unknown>) => unknown> }
    ).verbs();
    return (await handlers[verb]!(params)) as T;
  };

  /** `attachRoom` fires both background tasks without awaiting them, so the
   * assertions below have to wait for the request rather than assume it has
   * already been made. */
  const waitForRequest = async (match: string): Promise<void> => {
    for (let i = 0; i < 100; i++) {
      if (stub.requests.some((r) => r.includes(match))) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`no request matching "${match}" — saw ${JSON.stringify(stub.requests)}`);
  };

  it('sends the server-issued agentInstanceId on the guardrail read', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    await waitForRequest('/edge/guardrails');

    const reads = stub.requests.filter((r) => r.includes('/edge/guardrails'));
    expect(reads).toHaveLength(1);
    expect(reads[0]).toContain(`agentInstanceId=${STUB_AGENT_INSTANCE_ID}`);
  });

  it('registers ONCE even though the drain and the guardrail refresh both need an instance', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    await waitForRequest('/edge/guardrails');
    // Give any second, racing registration time to land before counting.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(stub.requests.filter((r) => r.includes('/edge/join'))).toHaveLength(1);
  });

  it('a refresh after registration reuses the instance rather than re-joining', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    await waitForRequest('/edge/guardrails');

    await daemon.refreshGuardrails();

    const reads = stub.requests.filter((r) => r.includes('/edge/guardrails'));
    expect(reads).toHaveLength(2);
    expect(reads[1]).toContain(`agentInstanceId=${STUB_AGENT_INSTANCE_ID}`);
    expect(stub.requests.filter((r) => r.includes('/edge/join'))).toHaveLength(1);
  });
});
