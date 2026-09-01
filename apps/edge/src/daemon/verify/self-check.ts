// self-check.ts — FR-046 / US5 AC5: prove the installation works BEFORE a real
// incident needs it (Landfall Edge T136).
//
// ⚠️ THE REQUIREMENT IS "AGAINST A SYNTHETIC INCIDENT", AND THE WORD THAT MAKES
// IT WORTH BUILDING IS *SYNTHETIC*. A self-check that read configuration and
// reported it well-formed would pass on a machine where capture is silently
// disabled, where the local store cannot be opened, and where the outbound queue
// refuses every write — because none of those are configuration problems. So
// this drives an actual event through the actual pipeline, against an incident
// id that exists nowhere but the local mirror, and asserts what came out the
// other end.
//
// ── THE ONE RULE THAT MAKES THIS HONEST ───────────────────────────────────
//
// A check that CANNOT RUN reports `unavailable`, and a run holding an
// unavailable REQUIRED check can never report `pass`. It reports `incomplete`.
//
// That distinction is the whole value of the file. plan.md's Post-Design
// Constitution Re-Check puts it in these terms: *"delivery itself must be
// asserted, not assumed"* — every externally-negotiated capability this design
// depends on gets a real round-trip assertion at attach time, never a schema
// read. A self-check that silently skipped what it could not test would produce
// a green result on a machine where the two things most worth verifying were
// never verified, which is worse than no self-check at all: it converts "we do
// not know" into "we checked".
//
// ── TWO REQUIRED CHECKS ARE UNAVAILABLE TODAY, DELIBERATELY AND VISIBLY ────
//
// `guardrail-permission-hook` (T145) and `inbound-context-delivery` (T144) are
// the two round-trip assertions plan.md makes mandatory, and both need the Full
// tier's ACP session, which is Phase 8. They are REGISTERED HERE, marked
// required, and report `unavailable` with the task that closes them. They are
// not omitted, and they are not stubbed to pass.
//
// Omitting them would mean a later implementer had to remember to add them, and
// nothing would fail if they did not. Stubbing them green would mean this file
// reports a guardrail that fires on a machine where no guardrail exists — the
// single most dangerous lie this product could tell an operator, since the whole
// point of a guardrail is that somebody stops watching once they believe it is
// there. `us5-self-check.spec.ts` asserts both are present, both are required,
// and that the overall verdict is `incomplete` while either is unavailable — so
// the day Phase 8 lands, wiring them is what turns the suite green, and
// forgetting to is what keeps it red.
import { classifyActivity } from '../capture/classify';
import { normalizeHookEvent } from '../capture/hooks';
import { summarizeActivity } from '../capture/summarize';
import type { MirrorStore } from '../mirror/store';
import type { Spool } from '../spool/spool';

export type CheckOutcome = 'pass' | 'fail' | 'unavailable';

export interface CheckResult {
  id: string;
  title: string;
  /** A required check that is not `pass` prevents an overall `pass`. */
  required: boolean;
  outcome: CheckOutcome;
  /** Always present. A `pass` says what it proved; a `fail` says what broke; an
   * `unavailable` says what is missing and — when it is our own unbuilt work —
   * which task closes it. A result with no detail is a result an operator cannot
   * act on. */
  detail: string;
  /** Milliseconds the check took. Reported because a self-check that passes in
   * 40 seconds is a finding of its own on a laptop somebody is about to use in
   * an incident. */
  durationMs: number;
}

export type SelfCheckVerdict =
  /** Every required check ran and passed. */
  | 'pass'
  /** At least one required check FAILED. */
  | 'fail'
  /** Nothing failed, but at least one required check could not run. NEVER
   * collapsed into `pass` — see this file's header. */
  | 'incomplete';

export interface SelfCheckReport {
  verdict: SelfCheckVerdict;
  /** The synthetic incident id this run used. On the report so an operator can
   * tell the local rehearsal apart from a real incident in the mirror. */
  syntheticIncidentId: string;
  results: CheckResult[];
  /** A single line for a notification or an MDM log. */
  summary: string;
}

export interface SelfCheckDeps {
  store: MirrorStore;
  spool: Spool;
  /** Present when a control plane is configured. Absent is a normal state — a
   * daemon that has never joined a room — and the network checks report
   * `unavailable` rather than `fail`, because "you are not signed in yet" is not
   * a broken installation. */
  controlPlane?: { apiBase: string; probe(): Promise<boolean> };
  /**
   * Phase 8's two ACP round trips, injected once they exist (T144/T145).
   * Absent ⇒ `unavailable`, which is the honest state today. Injected rather
   * than imported so this file does not depend on a module that is not written
   * yet, and so wiring them is one call site rather than an edit here.
   */
  acp?: {
    /** T144: does an inbound context block actually reach the model? A round
     * trip against a live session, never a capability read — an adapter that
     * ADVERTISES `embeddedContext` and drops the block is exactly the failure
     * this check exists for. */
    contextRoundTrip?(): Promise<{ ok: boolean; detail: string }>;
    /** T145: does the guardrail permission hook actually fire? Asserted by
     * provoking a refusal, never by reading configuration. */
    permissionHookFires?(): Promise<{ ok: boolean; detail: string }>;
  };
  now?: () => number;
}

/** The synthetic incident's id. A fixed, obviously-not-real value rather than a
 * random uuid: it must be recognizable in the mirror and in any log, and a
 * random one would accumulate a new orphan row on every run. */
export const SYNTHETIC_INCIDENT_ID = 'edge-self-check-synthetic-incident';

/**
 * Run the full self-check.
 *
 * Never throws. It runs at the end of setup on a machine nobody is watching, and
 * an exception there is a setup that reports nothing at all — which is the
 * failure mode FR-046 exists to remove, arrived at from the other direction.
 */
export async function runSelfCheck(deps: SelfCheckDeps): Promise<SelfCheckReport> {
  const now = deps.now ?? ((): number => Date.now());
  const results: CheckResult[] = [];

  const record = async (
    id: string,
    title: string,
    required: boolean,
    run: () => Promise<{ outcome: CheckOutcome; detail: string }> | { outcome: CheckOutcome; detail: string },
  ): Promise<void> => {
    const startedAt = now();
    try {
      const { outcome, detail } = await run();
      results.push({ id, title, required, outcome, detail, durationMs: now() - startedAt });
    } catch (error) {
      results.push({
        id,
        title,
        required,
        outcome: 'fail',
        detail: String(error),
        durationMs: now() - startedAt,
      });
    }
  };

  // ---- The local pipeline, driven end to end on a synthetic incident -------

  await record('local-store', 'The local mirror opens and round-trips an entry', true, () => {
    // A WRITE AND A READ BACK, not "the file exists". The store is encrypted
    // (T028) and its key lives in the Keychain; a machine where the key cannot
    // be read opens the database fine and fails on the first decrypt — during an
    // incident, on the first thing somebody tries to look at.
    const note = 'synthetic entry written by the Landfall Edge self-check';
    deps.store.putEntry({
      seq: 0,
      incidentId: SYNTHETIC_INCIDENT_ID,
      type: 'edge.self-check',
      actor: { kind: 'system' },
      payload: { note },
      createdAt: new Date(now()).toISOString(),
    });
    const found = deps.store.entriesSince(SYNTHETIC_INCIDENT_ID, -1).find((e) => e.seq === 0);
    if (!found) return { outcome: 'fail' as const, detail: 'the entry written a moment ago could not be read back' };
    if ((found.payload as { note?: string }).note !== note) {
      return { outcome: 'fail' as const, detail: 'the entry read back does not match what was written' };
    }
    // Removed again: a synthetic incident left in the mirror would appear in
    // any surface that lists what this daemon knows about.
    deps.store.clearEntries(SYNTHETIC_INCIDENT_ID);
    return { outcome: 'pass' as const, detail: 'wrote and read back one encrypted entry' };
  });

  await record('capture-classification', 'A harness hook event becomes a publishable step', true, () => {
    // The real adapters and the real classifier, on a payload shaped the way a
    // harness sends one. This is the hop that decides whether an investigator's
    // work reaches the room at all, and it is silent when it breaks: a hook that
    // normalizes to nothing produces no error anywhere.
    const events = normalizeHookEvent('claude-code', 'PostToolUse', {
      tool_name: 'Bash',
      tool_input: { command: 'aws cloudfront get-distribution --id EDGESELFCHECK' },
      tool_response: { stdout: 'ok' },
    });
    if (events.length === 0) {
      return {
        outcome: 'fail' as const,
        detail: 'a well-formed Claude Code PostToolUse event normalized to nothing — capture would be silently zero',
      };
    }
    const classified = classifyActivity(events[0]!);
    const summary = summarizeActivity({ classified });
    if (!summary || summary.trim() === '') {
      return { outcome: 'fail' as const, detail: 'the classified step produced an empty summary' };
    }
    return { outcome: 'pass' as const, detail: `classified as \`${classified.kind}\` and summarized` };
  });

  await record('outbound-spool', 'The outbound queue accepts and durably holds a write', true, () => {
    // Written and read back OFF DISK. The spool is what makes an offline
    // investigation survive (FR-010, SC-011), and a spool that accepts in memory
    // and never lands is indistinguishable from a working one until a laptop
    // sleeps.
    const key = `self-check-${now()}`;
    deps.spool.accept({
      incidentId: SYNTHETIC_INCIDENT_ID,
      kind: 'capture',
      body: { summary: 'Landfall Edge self-check', captureKind: 'inspect' },
      idempotencyKey: key,
    });
    const pending = deps.spool.all(SYNTHETIC_INCIDENT_ID).filter((e) => e.idempotencyKey === key);
    if (pending.length !== 1) {
      return { outcome: 'fail' as const, detail: `expected exactly one queued entry, found ${pending.length}` };
    }
    // Cleaned up: the self-check must not leave a synthetic entry that a real
    // reconnect would publish into a real war room.
    deps.spool.markAbandoned(SYNTHETIC_INCIDENT_ID, pending[0]!.id);
    deps.spool.compact(SYNTHETIC_INCIDENT_ID);
    return { outcome: 'pass' as const, detail: 'queued one entry, read it back off disk, and removed it' };
  });

  // ---- The control plane ---------------------------------------------------

  await record('control-plane', 'The control plane is reachable', false, async () => {
    if (!deps.controlPlane) {
      return {
        outcome: 'unavailable' as const,
        detail: 'no control plane is configured yet — sign in and join a war room, then run this again',
      };
    }
    const ok = await deps.controlPlane.probe();
    return ok
      ? { outcome: 'pass' as const, detail: `reached ${deps.controlPlane.apiBase}` }
      : { outcome: 'fail' as const, detail: `could not reach ${deps.controlPlane.apiBase}` };
  });

  // ---- The two mandatory round trips (T144/T145) ---------------------------

  await record('inbound-context-delivery', 'An update actually reaches the model (T144)', true, async () => {
    const probe = deps.acp?.contextRoundTrip;
    if (!probe) {
      return {
        outcome: 'unavailable' as const,
        detail:
          'the Full-tier ACP session is not built yet (T144, Phase 8). Until it is, this installation cannot ' +
          'prove that a room update reaches your agent, and this self-check will not claim that it does.',
      };
    }
    const { ok, detail } = await probe();
    return { outcome: ok ? ('pass' as const) : ('fail' as const), detail };
  });

  await record('guardrail-permission-hook', 'The guardrail permission hook actually fires (T145)', true, async () => {
    const probe = deps.acp?.permissionHookFires;
    if (!probe) {
      return {
        outcome: 'unavailable' as const,
        detail:
          'the Full-tier guardrail PDP is not built yet (T145, Phase 8). Guardrails are INACTIVE on this ' +
          'installation, and the panel says so — a self-check that reported otherwise would be the one lie ' +
          'that makes somebody stop watching.',
      };
    }
    const { ok, detail } = await probe();
    return { outcome: ok ? ('pass' as const) : ('fail' as const), detail };
  });

  return finalize(SYNTHETIC_INCIDENT_ID, results);
}

/** The verdict rule, as its own function so it can be asserted directly. */
export function verdictOf(results: readonly CheckResult[]): SelfCheckVerdict {
  const required = results.filter((r) => r.required);
  if (required.some((r) => r.outcome === 'fail')) return 'fail';
  if (required.some((r) => r.outcome === 'unavailable')) return 'incomplete';
  return 'pass';
}

function finalize(syntheticIncidentId: string, results: CheckResult[]): SelfCheckReport {
  const verdict = verdictOf(results);
  const failed = results.filter((r) => r.outcome === 'fail');
  const unavailable = results.filter((r) => r.required && r.outcome === 'unavailable');

  // ⚠️ THE SUMMARY NEVER SAYS "READY" ON AN `incomplete` RUN. This is the one
  // sentence most operators will read, and it is the last place a
  // could-not-check can quietly become a checked.
  const summary =
    verdict === 'pass'
      ? `Landfall Edge is ready: ${results.length} checks passed.`
      : verdict === 'fail'
        ? `Landfall Edge is NOT ready: ${failed.length} check(s) failed — ${failed.map((r) => r.title).join('; ')}.`
        : `Landfall Edge is partly verified: ${unavailable.length} required check(s) could not run — ` +
          `${unavailable.map((r) => r.title).join('; ')}. Do not treat the unchecked parts as working.`;

  return { verdict, syntheticIncidentId, results, summary };
}
