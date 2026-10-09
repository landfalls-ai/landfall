// us2-capture-never-blocks.spec.ts — FR-013 / SC-008 (Landfall Edge T059).
//
// *"Capture MUST NOT delay or block the investigator's interaction with their
// agent; if capture cannot keep up, capture is dropped, not the investigator's
// work."*
//
// ⚠️ TWO SEPARATE CLAIMS, AND ONLY ONE OF THEM IS THE INTERESTING ONE.
// "Capture is dropped" is easy to build and easy to test. "Never the
// investigator's turn" is the one that fails in production, and it fails in
// three ways an obvious test would miss: the tap could BLOCK (await the work),
// it could THROW (a hook adapter fed malformed JSON takes down the harness's
// hook, which is Landfall breaking the tool somebody is using to fix an
// outage), or it could be UNBOUNDED (no drop at all — memory grows until the
// daemon dies, which is a slower version of the same failure). All three are
// asserted here.
//
// ⚠️ AND THE DROP IS COUNTED. A capture pipeline dropping everything and a
// capture pipeline that was never attached look identical from the panel unless
// someone counts.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { CAPTURE_CHANNEL_DEPTH, CapturePipeline } from '../src/daemon/capture/pipeline';
import type { HarnessEvent } from '../src/daemon/capture/classify';
import { MirrorStore } from '../src/daemon/mirror/store';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { Spool } from '../src/daemon/spool/spool';
import { EdgeDaemon } from '../src/daemon/main';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';

function toolEvent(n: number): HarnessEvent {
  return {
    host: 'claude-code',
    event: 'PostToolUse',
    toolName: 'Bash',
    command: `kubectl get pods -n prod-${n}`,
    output: 'NAME READY STATUS',
  };
}

describe('US2: capture is dropped, never the investigator turn (FR-013, SC-008)', () => {
  let dir: string;
  let store: MirrorStore;
  let spool: Spool;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-us2-block-');
    store = new MirrorStore({
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
    spool = new Spool({ dir: join(dir, 'spool') });
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const pipelineWith = (channelDepth?: number): CapturePipeline =>
    new CapturePipeline({
      store,
      spool,
      incidentId: () => INCIDENT,
      ...(channelDepth !== undefined ? { channelDepth } : {}),
    });

  it('saturates the channel and drops capture rather than accepting unboundedly', async () => {
    const pipeline = pipelineWith(8);

    // Offer far more than the channel can hold, WITHOUT draining — this is the
    // shape of a burst inside one agent turn arriving faster than the pipeline
    // processes it.
    const accepted: boolean[] = [];
    for (let i = 0; i < 200; i += 1) accepted.push(pipeline.offer(toolEvent(i)));

    const refused = accepted.filter((ok) => !ok).length;
    expect(refused).toBeGreaterThan(0);
    // Bounded, not merely "some were refused": the channel held its depth and
    // no more, which is what stops memory growth from becoming the outage.
    expect(accepted.filter((ok) => ok)).toHaveLength(8);
    expect(pipeline.stats.droppedForBackpressure).toBe(refused);
    expect(pipeline.stats.offered).toBe(200);
  });

  it('returns from the tap synchronously — the tap never awaits the work', () => {
    const pipeline = pipelineWith();

    // ⚠️ THE ASSERTION IS ON `offer()`'S RETURN TYPE, NOT ON A TIMER. A timing
    // assertion ("it took under 5ms") passes on a fast machine for an
    // implementation that is genuinely blocking, and fails on a loaded CI runner
    // for one that is not. `offer` returning a plain boolean rather than a
    // promise is the structural version of the same claim: there is nothing for
    // the caller to await, so it CANNOT wait for capture.
    const returned = pipeline.offer(toolEvent(1));
    expect(typeof returned).toBe('boolean');
    expect(returned).toBe(true);
    // Nothing has been processed yet — the work is genuinely deferred.
    expect(pipeline.stats.spooled).toBe(0);
    expect(spool.pending(INCIDENT)).toHaveLength(0);
  });

  it('never throws at the tap, even fed a payload shape no harness would send', () => {
    const daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'd.sock'),
      lockPath: join(dir, 'run', 'd.pid'),
      dbPath: join(dir, 'mirror', 'd.db'),
      spoolDir: join(dir, 'spool-d'),
      keyStore: new InMemoryMirrorKeyStore(),
    });

    // A hook adapter is fed untrusted JSON from another program's stdin. Every
    // one of these is something a harness could plausibly emit after a version
    // bump, and none of them may take down the investigator's hook.
    for (const payload of [null, undefined, 42, 'a string', [], { tool_calls: 'not an array' }]) {
      expect(() => daemon.onHookEvent('claude-code', 'PostToolUse', payload)).not.toThrow();
    }
    expect(() => daemon.onHookEvent('unknown-host', 'PostToolUse', {})).not.toThrow();
    expect(() => daemon.onHookEvent('claude-code', 'PreToolUse', {})).not.toThrow();
  });

  it('keeps processing after one bad entry rather than abandoning the drain', async () => {
    const pipeline = pipelineWith();

    // A poisoned first entry (the store throws on it) followed by good ones. An
    // implementation that let the exception escape the loop would lose every
    // entry behind the bad one — the failure mode that turns one malformed tool
    // response into a silent capture outage for the rest of the incident.
    let calls = 0;
    const original = store.putCapture.bind(store);
    jest.spyOn(store, 'putCapture').mockImplementation((row) => {
      calls += 1;
      if (calls === 1) throw new Error('simulated store failure');
      original(row);
    });

    for (let i = 0; i < 4; i += 1) pipeline.offer(toolEvent(i));
    await pipeline.drain();

    expect(pipeline.stats.errors).toBe(1);
    expect(pipeline.stats.spooled).toBe(3);
  });

  it('holds the channel bound at its shipped default, not merely at a test value', () => {
    // The default matters: it is what actually runs on a responder's laptop.
    // Small on purpose — durability lives in the spool one step later, so a deep
    // channel is only a larger window in which a crash loses work.
    expect(CAPTURE_CHANNEL_DEPTH).toBe(256);
  });
});
