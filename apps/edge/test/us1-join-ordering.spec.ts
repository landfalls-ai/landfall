// us1-join-ordering.spec.ts — US1 AS5 / FR-007 (Landfall Edge T045).
//
// *"Given an investigator joins an incident that has been running for 40
// minutes, when the view loads, then ruled-out lines and existing ownership
// claims are presented before any unconfirmed hypotheses."*
//
// ⚠️ THE ORDER IS THE REQUIREMENT, NOT A LAYOUT PREFERENCE, and the cost of
// getting it wrong is concrete: an investigator who reads a working theory
// before they read what has been ruled out spends the next twenty minutes
// re-deriving somebody else's dead end, during an outage.
//
// ⚠️ AND THIS IS AN ASSERTION ABOUT THE MIRROR ROUND TRIP, NOT ABOUT
// `assembleFrame`. The ordering itself is SHIPPED SERVER-SIDE — `assembleFrame`
// already puts established facts ahead of working theories, and that is
// core-api's policy output, not something the daemon re-derives (`store.ts`'s
// `FrameSnapshotRow`: "the daemon does not interpret core-api's policy output").
// What can break here is the round trip: an encrypt/decrypt cycle that reorders
// object keys, a projection that re-sorts, a cache that stores the brief's
// sections as a flattened list. So the test hydrates from a server whose frame
// carries all four sections and asserts the ORDER SURVIVES to the panel's read.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { projectLineClaims } from '@landfall/edge-consolidation';

import { EdgeDaemon } from '../src/daemon/main';
import { BRIEF_SECTION_ORDER } from '../src/panel/ui/brief-order';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import type { Aged } from '../src/daemon/ipc/protocol';
import type { TimelineRow } from '../src/daemon/ipc/read-verbs';
import { fakeSocketFactory } from './support/fake-socket';
import {
  STUB_JOIN_CODE,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

const HOLDER = '0199a0f0-0000-7000-8000-0000000000cc';

describe('US1: what a late joiner sees first (FR-007, AS5)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;

  beforeEach(async () => {
    dir = mkdtempSync('/tmp/edge-us1-order-');
    stub = await startStubControlPlane();

    // An incident that has been running for forty minutes: some things settled,
    // some ruled out, one line owned, and a guess nobody has confirmed.
    stub.append({ type: 'incident.opened', payload: { title: 'CloudFront 5xx' } });
    stub.append({
      type: 'line.claimed',
      payload: {
        claimId: '0199a0f0-0000-7000-8000-0000000000dd',
        lineKey: 'cloudfront.origin-rollback',
        label: 'Origin rollback at 14:02',
        humanActorId: HOLDER,
        displayName: 'Rae',
        kind: 'member',
      },
    });
    stub.append({ type: 'edge.hypothesis', payload: { summary: 'maybe a WAF rule' } });

    stub.brief.established.push({
      seq: 0,
      statement: 'Error rate rose at 14:02 UTC',
      by: 'Beacon',
      basis: 'recorded',
    });
    stub.brief.disproved.push({
      seq: 2,
      statement: 'It is not a WAF rule change',
      by: 'Rae',
      basis: 'disproved',
    });
    stub.brief.workingTheory.push({
      seq: 3,
      statement: 'Possibly a cache-key change',
      by: 'Sam',
      basis: 'unverified',
    });
    stub.brief.open.push({
      seq: 4,
      statement: 'Roll forward or roll back?',
      by: 'Rae',
      basis: 'open',
    });

    const fake = fakeSocketFactory();
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 't.sock'),
      lockPath: join(dir, 'run', 't.pid'),
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fake.factory,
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

  it('preserves the brief’s established/disproved sections through the mirror round trip', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const frame = await call<Aged<Record<string, unknown> | null>>('frame');
    const brief = (frame.value as { brief: Record<string, Array<{ statement: string }>> }).brief;

    // The four sections arrive intact and separable. A cache that flattened
    // them into one list would lose the ONLY thing that carries the ordering,
    // and would still return the right number of items.
    expect(brief.established.map((i) => i.statement)).toEqual(['Error rate rose at 14:02 UTC']);
    expect(brief.disproved.map((i) => i.statement)).toEqual(['It is not a WAF rule change']);
    expect(brief.workingTheory.map((i) => i.statement)).toEqual(['Possibly a cache-key change']);
    expect(brief.open.map((i) => i.statement)).toEqual(['Roll forward or roll back?']);
  });

  it('presents established and ruled-out BEFORE any unconfirmed hypothesis', () => {
    // The requirement, asserted against the constant the panel renders from.
    const order = BRIEF_SECTION_ORDER as readonly string[];
    expect(order.indexOf('established')).toBeLessThan(order.indexOf('workingTheory'));
    expect(order.indexOf('disproved')).toBeLessThan(order.indexOf('workingTheory'));
    expect(order.indexOf('open')).toBeLessThan(order.indexOf('workingTheory'));
  });

  it('does NOT take its order from the frame’s own field order, which is wrong for FR-007', async () => {
    // ⚠️ THE NEAR-MISS THIS GUARDS. `ContextFrame` declares its brief as
    // `established, workingTheory, disproved, open` — a shape convenience, not a
    // presentation decision — so a renderer that iterated `Object.keys(brief)`
    // would put an unconfirmed working theory ahead of a ruled-out line and
    // satisfy no requirement at all. The two orders are asserted to DIFFER, so
    // anyone who "simplifies" the panel into iterating the object fails here
    // rather than shipping a war room that misleads a late joiner.
    await call('join', { code: STUB_JOIN_CODE });
    const frame = await call<Aged<Record<string, unknown> | null>>('frame');
    const wireOrder = Object.keys((frame.value as { brief: Record<string, unknown> }).brief);
    expect(wireOrder.indexOf('disproved')).toBeGreaterThan(wireOrder.indexOf('workingTheory'));
    expect(wireOrder).not.toEqual([...BRIEF_SECTION_ORDER]);
  });

  it('shows the existing ownership claim, so the joiner does not duplicate that line', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const timeline = await call<Aged<TimelineRow[]>>('timeline', { sinceSeq: -1 });

    // The panel projects claims from the mirrored `line.*` events with the SAME
    // fold core-api arbitrates with (`@landfall/edge-consolidation`), which is
    // why an offline panel and the server can never disagree about who holds
    // what.
    const claims = projectLineClaims(
      timeline.value.map((r) => ({
        seq: r.seq,
        type: r.type,
        occurredAt: r.createdAt,
        payload: r.payload,
      })),
    );
    expect(claims).toHaveLength(1);
    expect(claims[0]!.state).toBe('held');
    expect(claims[0]!.lineKey).toBe('cloudfront.origin-rollback');
    // A display NAME, never the raw actor id — stamped at write time so no
    // reader has to look one up, and so no reader can accidentally render one.
    expect(claims[0]!.holder.displayName).toBe('Rae');
    expect(JSON.stringify(claims[0]!.holder.displayName)).not.toContain(HOLDER);
  });
});
