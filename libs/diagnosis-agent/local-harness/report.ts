// report.ts — Check/Report types and rendering for the local investigation harness
// (feature 119, T007/T008). Field shape reused from @landfall/incident-sim's
// PitfallAssertion/HarnessRun convention (research.md R10) rather than invented in
// parallel — the same monorepo already has one "pure pass/fail with evidence"
// convention for a harness run's checks; this feature adds new domain-specific
// checks in that same shape, not a second incompatible one.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// Note: this local-harness/ subtree's own package.json overrides the parent's
// "type": "module" back to CommonJS — see bootstrap.ts's comment.

/** One independently pass/fail-able validation performed during a run
 * (data-model.md's `Check` entity). Field names/shape mirror
 * `@landfall/incident-sim`'s `PitfallAssertion` (`verdict`, `evidence`, `shortfall`)
 * plus two additions this feature needs that library doesn't: `durationMs` (timeout
 * diagnosis) and `genuineEvidence` (FR-018 anti-vacuity — see README below). */
export interface Check {
  id: string;
  verdict: 'pass' | 'fail';
  evidence: { seq?: number; dbRow?: { table: string; id: string } };
  /** Human-readable reason on `fail`; `null` on `pass`. */
  shortfall: string | null;
  durationMs: number;
  /**
   * FR-018 (anti-vacuity): true only if this Check observed genuine, scenario-specific
   * agent-produced evidence, not merely the absence of an error. A Check MUST NOT be
   * constructed with `verdict: 'pass'` and `genuineEvidence: false` — see
   * `assertGenuine` below, which enforces this at construction time rather than
   * leaving it to each check author to remember.
   */
  genuineEvidence: boolean;
}

/** One execution of the harness against one scenario (data-model.md's `Run` entity). */
export interface Run {
  runId: string;
  orgSlug: string;
  incidentId: string;
  scenarioKey: string;
  startedAt: string;
  endedAt?: string;
  checks: Check[];
  /** What the harness did to the room once the plays were over. `kept` also
   * covers a close that was asked for and refused: the room is still open
   * either way, which is what a repeat run needs to know. Collab runs only. */
  endedWith?: 'resolved' | 'archived' | 'kept';
  /** Who was in the run, with the role the members listing reported (not the
   * one asked for) and how many agents each had. `org` marks a user of a
   * second organization. Collab runs only. */
  participants?: Array<{ name: string; role: string; agents: number; org?: string }>;
}

/** Construct a Check, enforcing FR-018: a `pass` verdict requires `genuineEvidence:
 * true`. Call sites that would otherwise report a vacuous pass MUST fail instead —
 * this function is the single place that invariant is enforced, so no individual
 * check implementation can silently skip it. */
export function makeCheck(input: Omit<Check, 'verdict'> & { verdict: Check['verdict'] }): Check {
  if (input.verdict === 'pass' && !input.genuineEvidence) {
    return {
      ...input,
      verdict: 'fail',
      shortfall: `reported as passing but no genuine scenario-specific evidence was observed (FR-018 anti-vacuity guard) — original shortfall: ${input.shortfall ?? 'none given'}`,
    };
  }
  return input;
}

const CHECK_NAMES: Record<string, string> = {
  'investigation-concluded': 'investigation reached a terminal state',
  // 20260906-204144-data-source-sdk (T039, SC-001)
  'discovery-reaches-declared-kinds':
    'kind-based discovery reached every connected source declaring metrics or logs',
  // specs/20260921-101054-war-room-chat-context (T025)
  'run-progress-row': 'an agent.step landed between a run start and its end',
  'no-percentage-rendered': 'every hypothesis confidence is a 0..1 number on the wire, never a NN% string',
  // specs/20260921-101054-war-room-chat-context (T036, FR-021 / SC-003), collab harness
  'reactions-visible-to-agents': "a human's chat.reaction reaches another investigator's agent",
  'beacon-quiet-on-room-talk': 'Beacon takes no turn on plain human-to-human messages',
  'beacon-replies-when-mentioned': 'an @agent mention after room talk gets exactly one reply',
  'dashboard-widgets-match-scenario': 'dashboard shows scenario-appropriate widgets',
  'dashboard-live-update': 'a second investigation pass produces new widgets',
  'chat-reply': 'a directed chat message gets a real agent reply',
  'investigator-reads-findings': 'a joined investigator can read prior findings',
  'investigator-contribution-visible':
    "a joined investigator's contribution is visible back on the incident",
  'org-memory-cited': 'a second investigation cites the first entry',
  'org-memory-citation-visible': 'the citation record is visible via the API',
  // specs/20260921-101054-war-room-chat-context (T058b, US4)
  'related-card-present':
    'a related.suggested candidate landed, or the org genuinely had no prior closed incident to suggest',
  // specs/20260825-architecture-map (T035): see checks/architecture-map.ts's
  // own header comment for this check's honest scope.
  'architecture-map-surfaced':
    'a seeded architecture element is live on the map when query_org_memory genuinely runs',
  // 20260906-204144-data-source-sdk (T070, --with-fake-source)
  'sdk-fake-discover': 'the catalog lists the fake source with metrics and logs',
  'sdk-fake-query': 'the fake source answers list reads through the tenant proxy',
  'sdk-fake-widget': "a range read shapes a chart widget through the plugin's own adapters",
  'sdk-joining-agent-catalog': 'a joining agent reads the fake source from the incident catalog',
  // collab/ — the multi-investigator collaboration harness
  'join-brief': "every investigator's agent gets a brief naming the incident on join",
  'note-broadcast': "one agent's ungated note reaches every other agent",
  'finding-admin-held':
    "another investigator's finding is held from every other agent until admitted",
  'finding-admin-admitted': 'an admin admits the waiting finding directly, with a reason',
  'finding-admin-visible': 'the admitted finding reaches every other agent',
  'admitted-finding-reaches-get-updates':
    'get_updates carries the admitted finding in full to every other agent',
  'finding-corroborate-held':
    "another investigator's finding is held from every other agent until corroborated",
  'finding-corroborate-admitted': 'a different human corroborating the finding admits it',
  'finding-corroborate-visible': 'the corroborated finding reaches every other agent',
  'artifact-handoff': "one agent's uploaded artifact is visible to every other agent",
  'artifact-content-by-http':
    "another investigator's agent credential can fetch a shared markdown file's bytes",
  'artifact-content-by-tool':
    "another investigator's agent can reach a shared markdown file's words through its tools",
  'artifact-content-by-search':
    "another investigator's agent finds a word that exists only inside a shared file by search",
  'voice-segments-on-timeline':
    'a voice conversation lands as speaker-attributed segments on the timeline',
  'voice-transcript-reaches-agents': 'every agent can find the spoken words by search',
  'voice-transcript-in-get-updates': 'get_updates shows the spoken words to every agent',
  'presence-roster': 'the room lists every agent, present, under its own human',
  'search-finds-admitted-finding':
    "another investigator's agent finds the admitted finding by search",
  // collab/plays-personas.ts — what each role may and may not do to one room
  'admin-nonowner-admits':
    "an admin who is not the owner admits a responder's waiting finding with a reason, and the owner's agent hears of it",
  'admin-admit-audited':
    "the direct admit is on the org audit log and the admin's reason is on the claim.admitted event",
  'admin-admit-refused-when-off':
    "with the \"Admins may admit items directly\" switch off the admin's admit is refused 409, and works again once it is back on",
  'responder-admit-refused': "a responder's direct admit is refused 403 on both admit routes and the finding stays waiting",
  'viewer-reads': 'a viewer reads the timeline, the claims and the catch-up brief',
  'viewer-writes-refused':
    "a viewer's chat message, share-link mint, admit and status change are all refused",
  'agent-human-only-refused':
    "an agent's incident-scoped token is refused 403 when it appends status.changed, context.attached or steer.recorded",
  'outsider-sees-nothing':
    "the owner of another organization is refused every read and write on this org's room and sees none of its words",
  'api-key-reads': "a personal API key reads the room's timeline",
  'api-key-appends-chat': 'a personal API key appends a chat message that shows on the timeline, and revoking it stops it',
  'catch-up-names-admitted':
    'the handoff brief puts the admitted finding under known and never the finding nobody admitted',
  'second-fire-folds-into-open-room':
    'firing the same alert again while the room is open folds into it instead of opening a second room',
  'learning-pass-wrote': 'after resolve the learning pass wrote a review from the admitted findings and none from the staged one',
  'postmortem-present': 'after resolve the postmortem establishes the admitted findings and not the staged one',
};

/** Render the ledger format quickstart.md describes — mirrors
 * `@landfall/incident-sim`'s `formatLedger` convention (research.md R10). */
export function formatLedger(checks: Check[]): string {
  return checks
    .map((c) => {
      const status = c.verdict === 'pass' ? 'PASS' : 'FAIL';
      const suffix = c.shortfall ? `  (${c.shortfall})` : '';
      const name = CHECK_NAMES[c.id] ?? c.id;
      return `${c.id} ${name}: ${status} [${c.durationMs}ms]${suffix}`;
    })
    .join('\n');
}

/** Write a Run's report to `.runs/<runId>/report.json`, gitignored (research.md R7 —
 * never a git-tracked path; this directory is excluded via `.gitignore`). */
export function writeReport(run: Run, baseDir: string = join(__dirname, '.runs')): string {
  const dir = join(baseDir, run.runId);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'report.json');
  writeFileSync(path, JSON.stringify(run, null, 2), 'utf8');
  return path;
}

/** True if every Check in the run passed. */
export function allPassed(run: Run): boolean {
  return run.checks.every((c) => c.verdict === 'pass');
}
