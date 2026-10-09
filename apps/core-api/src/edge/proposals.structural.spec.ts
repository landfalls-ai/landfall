// proposals.structural.spec.ts — the two US4 properties that are ABSENCES
// (Landfall Edge T114 and T117), asserted as shape-of-the-code facts rather than
// left as comments.
//
// This is the genre this codebase already uses for exactly this problem —
// `room-state-exclusivity.structural.spec.ts`, `no-bare-slug-org-reads.spec.ts`,
// `signals/sc010-no-bespoke-wiring.spec.ts`, `diagnosis/diagnosis-scope
// .structural.spec.ts`. An absence has no call site to unit-test: you cannot
// invoke the timer that does not exist, and a comment saying "never add one" is
// a comment. What CAN be tested is that the code does not contain the shapes an
// implementation of it would have to take.
//
//   T114 — NO FORCING FUNCTION. A proposal that never reaches a majority stays
//          open indefinitely, BY DECISION (`spec.md` FR-030, Clarifications
//          2026-08-31 follow-up). Every timeout, escalation, abstention rule,
//          participation floor and override role writes an incident-state change
//          with no human behind it, which FR-026 forbids. So `ProposalsService`
//          must hold no timer, register no scheduler, and read no expiry.
//
//   T117 — `remediation approve`'s CORROBORATION-GATE OVERRIDE stays unreachable
//          from every agent-callable surface, including the five routes T106
//          added. Constitution Principle V, carried from plan.md.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const EDGE_DIR = __dirname;
const SRC_ROOT = join(__dirname, '..');

function read(relative: string): string {
  return readFileSync(join(SRC_ROOT, relative), 'utf8');
}

/** Source with comments stripped, so the long prose explaining WHY a mechanism
 * is absent cannot satisfy a grep looking for that mechanism. This bites
 * immediately here: `proposals.service.ts`'s header contains the words
 * "timeout", "auto-escalation" and "override" precisely because it is explaining
 * that none of them exist. */
function code(relative: string): string {
  return read(relative)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function tsFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...tsFilesUnder(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

describe('T114 — a proposal has no forcing function, and the absence is structural', () => {
  const service = code('edge/proposals.service.ts');

  it('registers no scheduler and holds no timer', () => {
    // `@nestjs/schedule` is how this codebase schedules recurring work
    // (`ProvisionalSweepService` uses it), so it is the shape an expiry sweep
    // would actually take here — not a hypothetical.
    expect(service).not.toContain('@Cron');
    expect(service).not.toContain('@Interval');
    expect(service).not.toContain('@Timeout');
    expect(service).not.toContain('SchedulerRegistry');
    expect(service).not.toMatch(/\bsetTimeout\s*\(/);
    expect(service).not.toMatch(/\bsetInterval\s*\(/);
  });

  it('borrows none of feature 034’s freshness/decay machinery as a substitute', () => {
    // Named explicitly by T114, because it is the tempting shortcut: 034 already
    // has machinery that ages a position out, and reusing it here would produce
    // a verdict nobody voted for while looking like reuse.
    expect(service).not.toContain('decay');
    expect(service).not.toContain('freshness');
    expect(service).not.toContain('expiresAt');
    expect(service).not.toContain('expiry');
  });

  it('the decision function itself takes no clock', () => {
    // A timeout, an escalation or an abstention rule each needs a notion of NOW.
    // `decideProposal` is `(tally, denominator, opts)` — pure and total — so the
    // same inputs decide the same way a week later, which is also what makes a
    // recorded verdict replayable under Principle IV.
    const decide = readFileSync(
      join(SRC_ROOT, '..', '..', '..', 'libs', 'vetting', 'src', 'proposals.ts'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, ' ');
    expect(decide).not.toMatch(/Date\.now\(\)/);
    expect(decide).not.toMatch(/new Date\(/);
  });

  it('the only exit from open other than a majority is an author’s withdrawal', () => {
    // Three write paths reach a state change, and this is all of them.
    const writes = service.match(/PROPOSAL_EVENT_TYPES\.(opened|withdrawn|signal|voted|decided)/g) ?? [];
    expect(new Set(writes)).toEqual(
      new Set([
        'PROPOSAL_EVENT_TYPES.opened',
        'PROPOSAL_EVENT_TYPES.withdrawn',
        'PROPOSAL_EVENT_TYPES.signal',
        'PROPOSAL_EVENT_TYPES.voted',
        'PROPOSAL_EVENT_TYPES.decided',
      ]),
    );
    // …and `proposal.decided` is appended from exactly ONE place, the private
    // `reconcile` that only a vote calls. A second appender would be a second
    // way for a verdict to appear.
    //
    // ⚠️ WHAT THIS DOES NOT PROVE, STATED SO NOBODY READS IT AS MORE THAN IT IS:
    // one CALL SITE is not one EVENT. That call site sits inside an
    // optimistic-concurrency retry loop, and it once appended a duplicate
    // verdict on the retry — two votes crossing the majority at the same moment
    // both found the proposal `open`, and the loser of the seq race re-read,
    // computed a fresh MAX(seq)+1 past the winner's verdict and appended a
    // second one. A grep over the source cannot see that; only running the race
    // can. It is run twice, deliberately at two levels:
    //   • `proposals.spec.ts` — deterministically, over a fake timeline with
    //     `IncidentsService`'s exact `expectedSeq` contract;
    //   • `test/integration/line-claim-arbitration.integration-spec.ts` §7 —
    //     two genuinely concurrent HTTP votes over real Postgres.
    expect(service.match(/PROPOSAL_EVENT_TYPES\.decided/g)).toHaveLength(1);
  });

  it('nothing in apps/core-api/src/edge sweeps proposals on a schedule', () => {
    // `ProvisionalSweepService` in this same directory DOES use `@Cron`, and is
    // the reason this check is scoped per-file rather than per-directory: what
    // must not exist is a scheduled path that touches PROPOSALS.
    for (const file of tsFilesUnder(EDGE_DIR)) {
      const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
      if (!/@Cron|@Interval|@Timeout/.test(source)) continue;
      expect(source).not.toContain('ProposalsService');
      expect(source).not.toContain('proposal.decided');
    }
  });
});

describe('T117 — the remediation corroboration-gate override stays out of reach', () => {
  it('no file under apps/core-api/src/edge touches the remediation approval surface', () => {
    // Principle V: the override exists so a genuinely solo human is not
    // deadlocked by the gate. It must not become a second way for an agent to
    // approve its own uncorroborated proposal — and every route on
    // `EdgeController` is reachable by an edge session, which is a credential a
    // member hands to their local coding agent.
    for (const file of tsFilesUnder(EDGE_DIR)) {
      const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
      expect(source).not.toContain('RemediationService');
      expect(source).not.toContain('RemediationController');
      expect(source).not.toContain('remediation/proposals');
    }
  });

  it('none of the five US4 routes accepts an override, and none could', () => {
    // The DTOs are `.strict()`, so a body carrying `override` is a 400 rather
    // than a silently-ignored field. Asserted on the schemas themselves rather
    // than on the controller, because that is where the property lives.
    const dto = readFileSync(
      join(SRC_ROOT, '..', '..', '..', 'libs', 'contracts', 'src', 'dto', 'edge-decisions.ts'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, ' ');
    expect(dto).not.toContain('override');
    // Every request schema in the file is `.strict()`. Count them rather than
    // spot-checking: a new one added without `.strict()` is exactly how a body
    // field starts being accepted again.
    const objects = dto.match(/z\s*\n?\s*\.object\(/g) ?? [];
    const stricts = dto.match(/\.strict\(\)/g) ?? [];
    expect(objects.length).toBeGreaterThan(0);
    expect(stricts.length).toBeGreaterThanOrEqual(objects.length);
  });

  it('the remediation controller exposes no approve/execute handler and no override at all', () => {
    // Suggest-only remediation (20260903-223324, constitution v2.0.0): the
    // approve and execute routes survive only to answer old CLI binaries with
    // 410 Gone. Neither reaches the service, and the override field is gone
    // with the approval it used to qualify.
    const controller = readFileSync(join(SRC_ROOT, 'remediation', 'remediation.controller.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(controller).not.toContain('override');
    expect(controller).not.toContain('this.remediation.approve(');
    expect(controller).not.toContain('this.remediation.execute(');
    expect(controller.match(/GoneException\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('an agent-facing MCP tool surface exposes no approval verb at all', () => {
    // The CLI's own tool list is the agent-callable surface, and its Minimum-tier
    // baseline is already captured as executable data by T009. Neither mode
    // carries an approve/override verb — a proposal is a thing an agent
    // proposes, never a thing it approves (Principle V, FR-026).
    const surface = JSON.parse(
      readFileSync(
        join(SRC_ROOT, '..', '..', 'edge', 'test', 'fixtures', 'minimum-tier-tool-surface.json'),
        'utf8',
      ),
    ) as { modes: { direct: { tools: string[] }; bridge: { tools: string[] } } };
    for (const name of [...surface.modes.direct.tools, ...surface.modes.bridge.tools]) {
      expect(name).not.toMatch(/approve|override|execute/i);
    }
  });
});
