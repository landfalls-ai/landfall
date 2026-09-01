// mirror-reconcile.spec.ts — Landfall Edge T048, T056, T057.
//
// Three properties, and the second and third are the ones with a specific
// failure behind them:
//
//   1. RECONCILIATION READS RAW, NOT THE DELTA (T048). `mirror.go` records that
//      a delta-based mirror drops the viewer's OWN events — exactly what crash
//      reconciliation exists to find — and "would pass every test that does not
//      kill the process at the wrong moment, and then republish duplicates in
//      production." Asserted against the RECORDED REQUESTS, because the
//      consequence only appears under a crash.
//   2. A STALE CURSOR MUST LOSE TO A FRESH FRAME (T056, spec.md:217 — "an
//      investigator joins with a stale local mirror after being offline for a
//      full incident cycle"). Both shapes of stale are covered: a cursor AHEAD
//      of the server's head, and a cursor the server can no longer replay from.
//      The second is the dangerous one, because everything downstream still
//      works — monotonic seqs, a rendering panel, and an entire stretch of the
//      investigation missing with nothing marking the gap.
//   3. `seq` IS THE SOLE ORDERING AUTHORITY; TIMESTAMPS ARE ADVISORY (T057,
//      Appendix A7). Two contradicting updates in the same second resolve by
//      `seq`, never by wall clock — and an event whose `occurredAt` PRECEDES one
//      already mirrored must still land after it, because six laptops and a
//      control plane do not agree on the time.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { ControlPlaneClient } from '../src/daemon/control-plane/client';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { MirrorReconciler } from '../src/daemon/mirror/reconcile';
import { MirrorStore } from '../src/daemon/mirror/store';
import {
  STUB_INCIDENT_ID,
  STUB_SLUG,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

describe('mirror reconciliation', () => {
  let dir: string;
  let stub: StubControlPlane;
  let store: MirrorStore;
  let reconciler: MirrorReconciler;

  beforeEach(async () => {
    dir = mkdtempSync('/tmp/edge-reconcile-');
    stub = await startStubControlPlane();
    store = new MirrorStore({
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
    reconciler = new MirrorReconciler({
      store,
      client: new ControlPlaneClient({ apiBase: stub.url, getAccessToken: () => 'token' }),
      slug: STUB_SLUG,
      incidentId: STUB_INCIDENT_ID,
    });
  });

  afterEach(async () => {
    store.close();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('fills the mirror from the RAW timeline, never from the delta (T048)', async () => {
    stub.append({ type: 'incident.opened', payload: {} });
    stub.append({ type: 'edge.finding', payload: { summary: 'a' } });

    await reconciler.hydrate();

    expect(stub.requests.some((r) => r.includes('/incidents/') && r.includes('/events'))).toBe(true);
    // ⚠️ The delta is a per-viewer, classified, routine-COLLAPSED projection. It
    // is the right read for "what changed that I should look at" and the wrong
    // one for "what is on the timeline", and a mirror fed from it is missing the
    // viewer's own events with no symptom until a crash.
    expect(stub.requests.some((r) => r.includes('/edge/context/delta'))).toBe(false);
    expect(reconciler.entriesSince(-1).map((e) => e.seq)).toEqual([0, 1]);
  });

  it('resumes from the durable cursor on an ordinary rejoin', async () => {
    stub.append({ type: 'incident.opened', payload: {} });
    const first = await reconciler.hydrate();
    expect(first.mode).toBe('first-join');

    stub.append({ type: 'edge.finding', payload: { summary: 'later' } });
    const second = await reconciler.hydrate();
    expect(second.mode).toBe('resumed');
    expect(second.applied).toBe(1);
    expect(reconciler.head()).toBe(1);
  });

  it('re-hydrates when the local cursor is AHEAD of the server (T056)', async () => {
    stub.append({ type: 'incident.opened', payload: {} });
    stub.append({ type: 'edge.finding', payload: { summary: 'a' } });
    await reconciler.hydrate();

    // A mirror from a previous cycle of this incident id, a restored laptop
    // backup, or a control plane rebuilt from a snapshot: the cursor points past
    // a seq the server has never issued. Resuming would ask for events after it
    // and quietly get nothing, leaving stale state looking current forever.
    store.setCursor({
      incidentId: STUB_INCIDENT_ID,
      asOfSeq: 9_999,
      fetchedAt: new Date().toISOString(),
    });

    const result = await reconciler.hydrate();
    expect(result.mode).toBe('cursor-ahead-of-server');
    expect(reconciler.entriesSince(-1).map((e) => e.seq)).toEqual([0, 1]);
    expect(store.getCursor(STUB_INCIDENT_ID)!.asOfSeq).toBe(1);
  });

  it('re-hydrates when the server can no longer replay from the cursor (T056)', async () => {
    stub.append({ type: 'incident.opened', payload: {} });
    await reconciler.hydrate();
    expect(reconciler.head()).toBe(0);

    // Forty minutes of incident happen while this laptop is closed, and the
    // server's replay window has moved past the cursor.
    for (let i = 0; i < 5; i++) stub.append({ type: 'edge.finding', payload: { summary: `f${i}` } });
    stub.replayFloor = 4;

    const result = await reconciler.hydrate();

    // ⚠️ THE FAILURE THIS PREVENTS IS A MIRROR MISSING ITS MIDDLE, with nothing
    // marking the gap: seqs still monotonic, the panel still renders, and events
    // 1-3 simply do not exist for this investigator.
    expect(result.mode).toBe('cursor-behind-replay-window');
    expect(result.discardedHeadSeq).toBe(0);
    expect(reconciler.entriesSince(-1).map((e) => e.seq)).toEqual([4, 5]);
    // What it CAN serve, it serves contiguously — no phantom seq 0 sitting
    // alone at the bottom of a timeline that starts at 4.
    const seqs = reconciler.entriesSince(-1).map((e) => e.seq);
    expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => seqs[0]! + i));
  });

  it('treats an EMPTY replay as "already current", not as a gap', async () => {
    stub.append({ type: 'incident.opened', payload: {} });
    await reconciler.hydrate();
    // Nothing new. A gap check that fired on an empty result would throw away a
    // perfectly good mirror on every quiet rejoin.
    const result = await reconciler.hydrate();
    expect(result.mode).toBe('resumed');
    expect(result.applied).toBe(0);
  });

  it('orders by seq even when the wall clock disagrees (T057, spec.md:225)', async () => {
    const base = Date.parse('2026-08-31T14:02:00.000Z');
    // Seq 0 is stamped LATER than seq 1 — a slow publisher, or a laptop whose
    // clock is minutes ahead. Both are ordinary; neither may reorder a settled
    // timeline underneath a reader.
    stub.append({ type: 'a', occurredAt: new Date(base + 5_000).toISOString(), payload: {} });
    stub.append({ type: 'b', occurredAt: new Date(base).toISOString(), payload: {} });

    await reconciler.hydrate();
    const entries = reconciler.entriesSince(-1);
    expect(entries.map((e) => e.seq)).toEqual([0, 1]);
    expect(entries.map((e) => e.type)).toEqual(['a', 'b']);
    // Sorting by the advisory timestamp would have produced the opposite order,
    // which is what makes this assertion worth having rather than tautological.
    const byClock = [...entries].sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt));
    expect(byClock.map((e) => e.type)).toEqual(['b', 'a']);
  });

  it('resolves two contradicting updates in the same second by seq (spec.md:218)', async () => {
    const sameSecond = '2026-08-31T14:02:00.000Z';
    stub.append({ type: 'line.claimed', occurredAt: sameSecond, payload: { by: 'Rae' } });
    stub.append({ type: 'line.claimed', occurredAt: sameSecond, payload: { by: 'Sam' } });

    await reconciler.hydrate();
    const entries = reconciler.entriesSince(-1);
    // Identical timestamps, so a wall-clock tiebreak has NOTHING to break the
    // tie with. `seq` always does.
    expect(entries.map((e) => (e.payload as { by: string }).by)).toEqual(['Rae', 'Sam']);
    expect(entries[entries.length - 1]!.payload).toEqual({ by: 'Sam' });
  });

  it('applies a pushed event once and reports the duplicate as not-applied', async () => {
    await reconciler.hydrate();
    const event = { seq: 0, type: 'edge.finding', payload: { summary: 'once' } };
    expect(reconciler.applyEvent(event)).toBe(true);
    expect(reconciler.applyEvent(event)).toBe(false);
    expect(reconciler.entriesSince(-1)).toHaveLength(1);
  });

  it('refuses an event belonging to another incident', () => {
    // An edge-scoped socket is hard-pinned to one incident server-side, so this
    // is a bug rather than an attack — and it is the kind found months later by
    // somebody reading a war room that is not theirs.
    expect(
      reconciler.applyEvent({
        seq: 0,
        incidentId: '0199a0f0-0000-7000-8000-00000000ffff',
        type: 'edge.finding',
        payload: {},
      }),
    ).toBe(false);
    expect(reconciler.entriesSince(-1)).toHaveLength(0);
  });

  it('drops an event with no seq rather than inventing a position for it', () => {
    // `TimelineEventSchema` makes `seq` optional because it is optional on the
    // way IN. An event with no sequence has no position on the authoritative
    // timeline, and assigning one here would fabricate ordering rather than
    // preserve it.
    expect(reconciler.applyEvent({ type: 'edge.finding', payload: {} })).toBe(false);
    expect(reconciler.entriesSince(-1)).toHaveLength(0);
  });
});
