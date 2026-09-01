// us2-sc002-coverage.spec.ts — SC-002, measured rather than asserted by
// assumption (Landfall Edge T063).
//
// *"90% of an investigator's substantive investigation activity reaches the
// shared timeline without any deliberate reporting action."*
//
// ⚠️ A NUMBER THAT CANNOT BE PRODUCED IS A CRITERION THAT CANNOT BE MET. So this
// file computes the ratio from a scripted investigation with a KNOWN
// GROUND-TRUTH action set and reports it, rather than checking that "capture
// works" and calling the criterion satisfied. The ground truth is written first,
// in the shape a real Default-tier session produces, and includes the things a
// coverage number is easy to inflate by ignoring: failed commands, parallel tool
// blocks, and events from all three hook hosts.
//
// ⚠️ MEASURED AGAINST THE TIER T003 ACTUALLY VERIFIED. T003 read the shipped
// binaries and found a post-execution event carrying the tool RESULT on all
// three hook hosts (Claude Code `PostToolUse`, Codex `PostToolUse`, Cursor
// `postToolUse`/`afterShellExecution`), which is why FR-008's Default-tier claim
// was NOT narrowed and SC-002's 90% stands as written. This measures the same
// tier: raw host payloads in, spooled entries out, through the real adapters and
// the real pipeline.
//
// ⚠️ WHAT IT DOES NOT CLAIM. It measures the mechanism's coverage of the events
// a harness emits, not a human's judgment of what was "substantive" — that half
// of SC-002 needs a real investigation and real investigators, and plan.md's
// Principle-VII row already flags the survey criteria as having no baseline
// today. Recorded here so the number is read for what it is.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { CapturePipeline } from '../src/daemon/capture/pipeline';
import { hostsWithAdapters, normalizeHookEvent } from '../src/daemon/capture/hooks';
import { CAPTURE_HOSTS } from '../src/daemon/capture/classify';
import { MirrorStore } from '../src/daemon/mirror/store';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { Spool } from '../src/daemon/spool/spool';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';

/** One scripted investigation step and the raw payload the host emits for it.
 * `substantive` marks the ground-truth set SC-002 is measured over. */
interface ScriptedStep {
  what: string;
  host: string;
  event: string;
  payload: unknown;
  substantive: boolean;
}

/**
 * A scripted five-minute investigation of the canonical CloudFront 5xx scenario,
 * in raw host-payload form. Deliberately mixed across all three hook hosts: an
 * investigator uses one, but the coverage claim is per-tier, and a number
 * measured only against the host whose adapter was written first is a number
 * about that adapter.
 */
const SCRIPT: ScriptedStep[] = [
  {
    what: 'check the 5xx rate',
    host: 'claude-code',
    event: 'PostToolUse',
    payload: {
      tool_name: 'Bash',
      tool_input: { command: 'aws cloudwatch get-metric-statistics --metric-name 5xxErrorRate' },
      tool_response: '{"Datapoints":[{"Average":31.4}]}',
    },
    substantive: true,
  },
  {
    what: 'read the distribution config',
    host: 'claude-code',
    event: 'PostToolUse',
    payload: {
      tool_name: 'Read',
      tool_input: { file_path: 'infra/cloudfront/distribution.tf' },
      tool_response: 'resource "aws_cloudfront_distribution" "web" { ... }',
    },
    substantive: true,
  },
  {
    what: 'a PARALLEL tool block — two calls resolved together',
    host: 'claude-code',
    event: 'PostToolBatch',
    payload: {
      tool_calls: [
        {
          tool_name: 'Grep',
          tool_input: { pattern: 'origin_request_policy' },
          tool_response: '3 matches',
        },
        {
          tool_name: 'Bash',
          tool_input: { command: 'git log --oneline -20 infra/cloudfront' },
          tool_response: 'a1b2c3d rollback origin config',
        },
      ],
    },
    substantive: true,
  },
  {
    what: 'a command that FAILED — usually the informative one',
    host: 'claude-code',
    event: 'PostToolUse',
    payload: {
      tool_name: 'Bash',
      tool_input: { command: 'curl -sS https://origin.internal/healthz' },
      tool_response: { isError: true, output: 'curl: (28) Operation timed out' },
    },
    substantive: true,
  },
  {
    what: 'query the origin logs from Codex',
    host: 'codex',
    event: 'PostToolUse',
    payload: {
      hook_specific_output: {
        tool_name: 'shell',
        tool_input: { command: 'aws logs filter-log-events --log-group-name /origin/access' },
        tool_output: '412 events',
      },
    },
    substantive: true,
  },
  {
    what: 'run the regression suite from Cursor',
    host: 'cursor',
    event: 'afterShellExecution',
    payload: {
      command: 'pnpm nx run api:test',
      output: 'Tests: 118 passed',
      duration: 41_000,
      sandbox: 'workspace',
    },
    substantive: true,
  },
  {
    what: 'edit the rolled-back config from Cursor',
    host: 'cursor',
    event: 'afterFileEdit',
    payload: { file_path: 'infra/cloudfront/origin.tf', tool_name: 'edit_file' },
    substantive: true,
  },
  {
    what: 'a failed tool call, signalled by Cursor as its own event name',
    host: 'cursor',
    event: 'postToolUseFailure',
    payload: { tool_name: 'read_file', file_path: 'infra/missing.tf' },
    substantive: true,
  },
  // ⚠️ NOT substantive, and deliberately in the script. A coverage number that
  // never sees a non-post-execution event has not been tested against the case
  // where the adapter over-captures — which inflates the ratio while putting
  // noise on a shared timeline.
  {
    what: 'a PRE-execution event (must NOT be captured)',
    host: 'claude-code',
    event: 'PreToolUse',
    payload: { tool_name: 'Bash', tool_input: { command: 'rm -rf /tmp/x' } },
    substantive: false,
  },
  {
    what: "an event from a host with no adapter (must NOT be captured)",
    host: 'some-future-harness',
    event: 'PostToolUse',
    payload: { tool_name: 'Bash', tool_input: { command: 'echo hi' } },
    substantive: false,
  },
];

describe('US2: SC-002 coverage, measured against a scripted investigation', () => {
  let dir: string;
  let store: MirrorStore;
  let spool: Spool;
  let pipeline: CapturePipeline;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-us2-sc002-');
    store = new MirrorStore({
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
    spool = new Spool({ dir: join(dir, 'spool') });
    pipeline = new CapturePipeline({ store, spool, incidentId: () => INCIDENT });
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('reaches the timeline for at least 90% of substantive activity, with no deliberate reporting action', async () => {
    // ⚠️ NOTHING IN THIS LOOP IS A REPORTING ACTION. No `share_with_room`, no
    // finding, no panel interaction — raw host payloads in, exactly as a hook
    // delivers them. That is the "without any deliberate reporting action" half
    // of SC-002, and it is a property of this loop rather than an assertion.
    for (const step of SCRIPT) {
      for (const normalized of normalizeHookEvent(step.host, step.event, step.payload)) {
        pipeline.offer(normalized);
      }
    }
    await pipeline.drain();

    const groundTruth = SCRIPT.filter((s) => s.substantive);
    // The parallel block is ONE scripted step and TWO investigation actions, so
    // the denominator counts actions rather than payloads.
    const expectedActions = groundTruth.length + 1;
    const captured = spool.pending(INCIDENT).length;
    const coverage = captured / expectedActions;

    // Reported, not merely asserted: SC-002's number has to be producible.
    console.log(
      `SC-002 coverage: ${captured}/${expectedActions} substantive actions reached the outbound timeline (${(
        coverage * 100
      ).toFixed(1)}%)`,
    );

    expect(coverage).toBeGreaterThanOrEqual(0.9);
  });

  it('captures NOTHING for the non-substantive steps — over-capture inflates the ratio and adds noise', async () => {
    for (const step of SCRIPT.filter((s) => !s.substantive)) {
      const normalized = normalizeHookEvent(step.host, step.event, step.payload);
      expect(normalized).toHaveLength(0);
    }
    await pipeline.drain();
    expect(spool.pending(INCIDENT)).toHaveLength(0);
  });

  it('captures a FAILED step as readily as a successful one', async () => {
    const failing = SCRIPT.find((s) => s.what.includes('FAILED'))!;
    for (const normalized of normalizeHookEvent(failing.host, failing.event, failing.payload)) {
      pipeline.offer(normalized);
    }
    await pipeline.drain();

    const entries = spool.pending(INCIDENT);
    expect(entries).toHaveLength(1);
    // A failed step is usually what "we ruled that out" is made of, so it has to
    // reach the timeline AND be legible as a failure.
    expect(String(entries[0]!.body.summary)).toContain('(failed)');
  });

  it('has an adapter for every host in the Default tier, so no host captures zero by omission', () => {
    // T003's verified set is exactly claude-code, codex and cursor — the three
    // hook hosts `internal/hooks/hosts/hosts.go` enumerates. A host in
    // `CAPTURE_HOSTS` with no adapter would silently capture nothing.
    expect([...hostsWithAdapters()].sort()).toEqual([...CAPTURE_HOSTS].sort());
  });
});
