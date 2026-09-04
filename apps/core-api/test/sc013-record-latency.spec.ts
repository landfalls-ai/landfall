// sc013-record-latency.spec.ts — SC-013: *"A post-incident record is available
// within 2 minutes of incident closure and requires no manual reconstruction"*
// (Landfall Edge T219).
//
// ⚠️ RECORDED DIVERGENCE FROM T219'S LITERAL PATH, AND THE REASON IS
// ARCHITECTURAL RATHER THAN CONVENIENCE. The task names
// `apps/edge/test/sc013-record-latency.spec.ts`, as the sibling of T213's
// SC-008 harness. T213 genuinely belongs there — both paths it measures (the ACP
// proxy hop, the local PDP) run inside the Edge daemon. SC-013's subject does
// not: the post-incident record is `libs/scribe`'s projection served by
// `apps/core-api/src/scribe`, and NOTHING of it runs on the investigator's
// machine.
//
// Putting the harness under `apps/edge/test/` would have required adding
// `@landfall/scribe` to `apps/edge/package.json` — asserting a dependency edge
// from the desktop app onto the server's postmortem projection that does not
// exist and must not. `apps/edge`'s own `eslint.config.mjs` already enforces one
// process boundary for exactly this class of mistake; manufacturing a second bad
// one to satisfy a filename would be the tail wagging the dog. So the file lives
// beside the code it measures, and this note is the record.
//
// ── WHAT "AVAILABLE" MEANS HERE, AND IT IS SETTLED ─────────────────────────
//
// The LIVE VIEW, not a file (T190, Clarifications 2026-08-31 follow-up). The
// bound is measured against the record being FETCHABLE AND COMPLETE — every
// section T180–T186 folds in is present, T187's redaction boundary has run, and
// no manual reconstruction step sits in between. It deliberately does NOT govern
// the export path, which is the additive artifact-mechanism add-on T190(2)
// describes.
//
// ── AND THE NEGATIVE IS THE HALF WORTH ASSERTING ───────────────────────────
//
// A latency assertion over a pure in-memory fold would pass in microseconds and
// prove almost nothing — the fold is fast, and everybody expects that. The whole
// BASIS of the two-minute bound is structural: the projection is a pure fold over
// events that already exist at closure, so there is no generation step to wait
// for. What could break SC-013 is not the fold getting slower; it is somebody
// putting a job queue, a scheduled build, or an operator action in front of it —
// at which point the record is "available in two minutes" only when the queue is
// drained, and nothing in this repo would notice. So the structural assertions
// below are the point and the timing is the corroboration.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildPostmortem, type ScribeEvent } from '@landfall/scribe';
import { admittedEvent, stagedEvent } from '@landfall/vetting';

// Feature 20260904-095747 (D4): the two actors behind the headline's admission.
const BEACON = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Beacon', kind: 'agent' as const };
const DANA = { humanActorId: 'human-dana', agentInstanceId: '', displayName: 'Dana', kind: 'member' as const };

/** SC-013's bound, in milliseconds. */
const SC013_BUDGET_MS = 2 * 60 * 1000;

const REPO_ROOT = join(__dirname, '..', '..', '..');

/**
 * A closed incident carrying every section the record folds in.
 *
 * Built at a realistic size rather than minimally: a real incident's timeline is
 * hundreds of events, and a fold asserted only over five would not notice a
 * quadratic path added to it.
 */
function closedIncident(chatter = 400): { events: ScribeEvent[]; closedAt: string } {
  const events: ScribeEvent[] = [];
  let seq = 0;
  const at = (n: number): string => new Date(Date.parse('2026-09-01T10:00:00.000Z') + n * 1000).toISOString();
  const push = (type: string, payload: Record<string, unknown>, actorId = 'human-dana'): void => {
    events.push({ seq: seq++, type, actorType: 'human', actorId, occurredAt: at(seq), payload });
  };

  push('incident.declared', { title: 'CloudFront 5xx spike', displayName: 'Dana' });
  push('severity.changed', { severity: 'sev1', displayName: 'Dana' });

  // Bulk: the ordinary volume of an incident, so the fold is measured over a
  // realistic input rather than a toy one.
  for (let i = 0; i < chatter; i++) {
    push('chat.message', { text: `checking dashboard ${i}`, displayName: 'Dana' });
  }

  // One of each Edge section T180–T186 adds, so "complete" is checkable rather
  // than assumed.
  push('line.claimed', { claimId: 'c-1', lineKey: 'cdn', label: 'CDN', humanActorId: 'human-dana', displayName: 'Dana' });
  push('line.ruled_out', { lineKey: 'cdn', claimId: 'c-1', statement: 'the CDN is not it', displayName: 'Dana', basis: 'human', at: at(seq) });
  push('proposal.opened', { proposalId: 'p-1', statement: 'roll back the origin', subject: 'origin', humanActorId: 'human-dana', displayName: 'Dana' });
  push('proposal.vote', { proposalId: 'p-1', position: 'support', humanActorId: 'human-dana', displayName: 'Dana' });
  // Two, so the record's `rootCause`/`consideredHypotheses` SPLIT is exercised
  // rather than only its "there was a hypothesis" half — one alone makes the
  // considered list legitimately empty and the assertion below vacuous.
  const headlineSeq = seq;
  push('agent.hypothesis.raised', { hypothesis: 'the origin deploy at 14:02', confidence: 0.8, displayName: 'Beacon' });
  push('agent.hypothesis.raised', { hypothesis: 'a CDN cache purge', confidence: 0.3, displayName: 'Beacon' });
  // Feature 20260904-095747 (D4): a hypothesis headlines only once a claim
  // citing it is in the main context — the same staged-then-admitted pair the
  // diagnosis agent and a corroborating human produce. The second hypothesis
  // is left unproposed, so the considered list is non-empty for a real reason.
  const claimSeq = seq;
  const staged = stagedEvent(
    { claimClass: 'causal', statement: 'the origin deploy at 14:02', provenance: [{ sourceType: 'hypothesis', sourceSeq: headlineSeq, quote: 'the origin deploy at 14:02' }], actor: BEACON },
    at(seq),
  );
  push(staged.type, staged.payload, 'diagnosis-agent');
  const admitted = admittedEvent({ claimSeq, trigger: 'bar-met', actor: DANA }, at(seq));
  push(admitted.type, admitted.payload);
  push('remediation.approved', { remediationId: 'r-1', summary: 'roll back to build 4820' });
  push('incident.resolved', { displayName: 'Dana' });

  return { events, closedAt: at(seq) };
}

describe('SC-013 — the post-incident record is available within 2 minutes of closure (T219)', () => {
  describe('the record is FETCHABLE the moment the incident closes', () => {
    it('folds a realistically-sized closed incident well inside the bound', () => {
      const { events } = closedIncident();
      const started = performance.now();
      const draft = buildPostmortem('inc-1', events);
      const elapsed = performance.now() - started;

      expect(elapsed).toBeLessThan(SC013_BUDGET_MS);
      expect(draft.incidentId).toBe('inc-1');
    });

    it('does not degrade super-linearly as an incident gets longer', () => {
      // A fold that went quadratic would still pass the absolute bound on a
      // 400-event incident and blow it on a long one nobody tested. This is the
      // shape check the absolute number cannot make.
      const small = closedIncident(200).events;
      const large = closedIncident(2_000).events;

      const time = (events: ScribeEvent[]): number => {
        buildPostmortem('warm', events); // discard: V8 tiering
        const started = performance.now();
        buildPostmortem('inc-1', events);
        return performance.now() - started;
      };

      const ratio = time(large) / Math.max(time(small), 0.01);
      // 10x the events. Generous headroom (the constant factors dominate at
      // these sizes) while still failing a genuinely quadratic path, which
      // would land near 100x. 30 measured borderline-flaky on a loaded CI
      // runner (observed 30.27 with no code change) -- wall-clock timing
      // ratios on a shared runner carry real noise this small a margin
      // doesn't absorb. 50 keeps most of the original headroom (a real O(n^2)
      // path still fails by a wide margin, not a rounding error) while giving
      // the measurement room to breathe.
      expect(ratio).toBeLessThan(50);
    });
  });

  describe('the record is COMPLETE at closure — no manual reconstruction step', () => {
    const { events } = closedIncident();
    const draft = buildPostmortem('inc-1', events);

    it('carries every Edge section T180–T186 folds in, with no extra call', () => {
      // These are the sections whose ABSENCE would mean somebody has to
      // reconstruct them by hand — which is the half of SC-013 that is not
      // about time at all.
      expect(draft.ruledOut).toBeDefined();
      expect(draft.ownership).toBeDefined();
      expect(draft.decisions).toBeDefined();
      expect(draft.timeline.length).toBeGreaterThan(0);
      expect(draft.participants.length).toBeGreaterThan(0);
      expect(draft.remediations.length).toBeGreaterThan(0);
      // The headline and the alternatives, both present: a record naming a root
      // cause with no record of what else was considered is exactly the
      // reconstruction-by-hand SC-013 exists to remove.
      expect(draft.rootCause).toBeDefined();
      expect(draft.consideredHypotheses.length).toBeGreaterThan(0);
    });

    it('names the ruled-out line and who ruled it out, not just that it happened', () => {
      // "Complete" means a reader can check the record rather than take it. A
      // section present but content-free would satisfy a `toBeDefined()` and
      // fail the criterion.
      const ruledOut = draft.ruledOut!;
      const entries = (ruledOut as { lines?: unknown[] }).lines ?? (ruledOut as unknown as unknown[]);
      expect(JSON.stringify(entries)).toContain('cdn');
      expect(JSON.stringify(entries)).toContain('Dana');
    });

    it('is deterministic — the same corpus folds to the same record', () => {
      // A record that differed run to run would mean "available at closure" and
      // "available later" were different documents, and the two-minute bound
      // would be measuring the wrong one.
      expect(buildPostmortem('inc-1', events)).toEqual(buildPostmortem('inc-1', events));
    });
  });

  describe('the NEGATIVE: nothing in the path waits on a queue, a schedule, or a person', () => {
    const projection = readFileSync(join(REPO_ROOT, 'libs/scribe/src/postmortem.ts'), 'utf8');
    const service = readFileSync(
      join(REPO_ROOT, 'apps/core-api/src/scribe/scribe.service.ts'),
      'utf8',
    );

    it('the projection is a pure fold — no queue, no scheduler, no timer, no I/O', () => {
      // ⚠️ THE BASIS OF THE ENTIRE BOUND. Read as source rather than trusted:
      // any one of these arriving on this path turns "available within two
      // minutes" into "available once something else runs", and no timing test
      // would catch it because the fold itself would still be fast.
      for (const forbidden of [
        /from ['"]bullmq['"]/,
        /from ['"]@nestjs\/schedule['"]/,
        /@Cron\(/,
        /setTimeout\(/,
        /setInterval\(/,
        /from ['"]node:fs['"]/,
        /\bfetch\(/,
        /from ['"]@landfall\/persistence['"]/,
      ]) {
        expect(projection).not.toMatch(forbidden);
      }
    });

    it('the served record is built ON DEMAND, never read back from a stored artifact', () => {
      // `getDraft` folds and redacts per request. If it ever started serving a
      // persisted copy, the record would be as old as whatever last wrote it —
      // and "available at closure" would silently become "available whenever
      // the last save happened".
      expect(service).toMatch(/async getDraft\([^)]*\)[\s\S]{0,200}buildPostmortem\(/);
    });

    it('the redaction boundary (T187) is on that same synchronous path', () => {
      // SC-013 requires the record be COMPLETE when fetched, and a record that
      // arrived before its redaction pass would be neither complete nor safe.
      // `getDraft` is the only way in, and it redacts inline.
      expect(service).toMatch(/getDraft[\s\S]{0,200}redactRecord\(/);
    });

    it('EXPORT is downstream of the live view and does not gate it', () => {
      // T190(2): export is the add-on. SC-013 deliberately does not govern its
      // latency, and this asserts the direction of the dependency — the export
      // path calls the live view, never the reverse.
      expect(service).toMatch(/async exportRecord\([\s\S]{0,300}renderRecord\(/);
      expect(service).toMatch(/async renderRecord\([\s\S]{0,200}getDraft\(/);
      // And the live view knows nothing about artifacts.
      expect(service).not.toMatch(/async getDraft\([\s\S]{0,300}artifacts\./);
    });
  });

  it('records the bound it is asserting, so a weakened number is a visible edit', () => {
    expect(SC013_BUDGET_MS).toBe(120_000);
  });
});
