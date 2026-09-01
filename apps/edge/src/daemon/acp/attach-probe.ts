// attach-probe.ts — asserting delivery instead of assuming it (Landfall Edge
// T144/T145; plan.md's Post-Design Constitution Re-Check, quickstart.md §11).
//
// ⚠️ THIS FILE CLOSES THE TWO REQUIRED SELF-CHECKS T136 DELIBERATELY LEFT
// `unavailable`. `verify/self-check.ts` registers `inbound-context-delivery` and
// `guardrail-permission-hook` as REQUIRED, reports them `unavailable` while no
// ACP session exists, and its verdict rule then yields `incomplete` — never
// `pass`. Wiring these two probes is what turns that green; forgetting to is
// what keeps it red. That was the design, and this is the other half of it.
//
// ── THE OBLIGATION, IN THE PLAN'S OWN WORDS ────────────────────────────────
//
//   *"delivery itself must be asserted, not assumed"* — because M1 was a
//   mechanism that type-checks, serializes, sends, is received, and is then
//   DISCARDED with no error anywhere. The same shape recurs in `settingSources`
//   shadowing `canUseTool` (§5) and in the unverified FR-008 hook (P2). Every
//   externally-negotiated capability this design depends on gets a REAL ROUND
//   TRIP at attach time, never a schema read.
//
// ── AND EACH PROBE HAS EXACTLY ONE FAILURE IT REFUSES TO PRODUCE ───────────
//
//   the context probe   must never report `ok` because `embeddedContext` was
//                       ADVERTISED. That is the schema read M1 proved worthless.
//   the guardrail probe must never report `ok` because a rule set is present.
//                       The mechanism can be shadowed by the responder's own
//                       `allowedTools` and fail open SILENTLY —
//                       `FINDINGS.md` §3 measured four tool calls unbrokered.
//
// A probe that cannot run reports `ok: false` with a reason naming what is
// missing. `self-check.ts` turns that into `fail`, which is correct: a Full-tier
// session that cannot demonstrate either mechanism is a session whose guarantees
// are unproven, and the one thing this suite must never do is convert "we do not
// know" into "we checked".
import type { AcpProxy } from './proxy';

/** What a probe answers. Matches `SelfCheckDeps['acp']`'s shape exactly, so
 * wiring is one call site rather than an adapter. */
export interface ProbeResult {
  ok: boolean;
  detail: string;
}

export interface ProbeDeps {
  proxy: AcpProxy;
  /**
   * Drive one real turn through the live session and resolve when it completes.
   *
   * ⚠️ INJECTED RATHER THAN CONSTRUCTED HERE, BECAUSE THE PROBE MUST RUN
   * THROUGH THE SAME PATH AN INVESTIGATOR'S PROMPT DOES. A probe that built its
   * own connection would verify a connection nobody uses. The daemon supplies
   * the live session's `prompt`; the specs supply the harness's.
   */
  runProbeTurn(prompt: string): Promise<void>;
  /** The distinctive string the context probe looks for. Supplied so the same
   * probe serves the self-check and the spec without a shared constant that
   * could accidentally be matched by unrelated content. */
  sentinel: string;
  /**
   * What the adapter was actually given, for the context probe.
   *
   * ⚠️ THE SIGNATURE IS THE ASSERTION. It returns TEXT the peer received, not a
   * capability flag, because the whole finding behind this file is that a peer
   * can accept a field and drop it. A daemon wiring this to
   * `capabilities.embeddedContext` would be reintroducing M1.
   */
  receivedPromptText(): string;
}

/**
 * T144 — did a room update actually reach the adapter?
 *
 * ⚠️ IT SENDS A SENTINEL AND LOOKS FOR IT COMING OUT THE OTHER SIDE. Not
 * "was `embeddedContext` true", not "did we build a block" — did the distinctive
 * string travel. Every intermediate layer can accept a field it will later drop.
 */
export async function probeInboundContext(deps: ProbeDeps): Promise<ProbeResult> {
  if (!deps.proxy.adapterCapabilities.embeddedContext) {
    // ⚠️ REPORTED AS A FAILED CHECK, NOT AS A PASS-WITH-CAVEAT. The session is
    // genuinely attached and genuinely cannot deliver inbound context (T002
    // measured exactly this on Cursor). Calling it `ok` because the degradation
    // was "expected" would mean the self-check reports inbound delivery working
    // on a machine where it does not.
    return {
      ok: false,
      detail:
        `${deps.proxy.adapterCapabilities.harnessId} adapter ${deps.proxy.adapterCapabilities.adapterVersion} ` +
        'does not accept embedded context, so room updates cannot reach your agent\'s turn on this harness. ' +
        'They resolve to available-on-read only.',
    };
  }

  try {
    await deps.runProbeTurn('Landfall Edge attach check.');
  } catch (error) {
    return { ok: false, detail: `the probe turn failed: ${error instanceof Error ? error.message : String(error)}` };
  }

  const received = deps.receivedPromptText();
  if (!received.includes(deps.sentinel)) {
    return {
      ok: false,
      detail:
        'the adapter advertised embeddedContext and the context block did NOT arrive — an update would be ' +
        'silently discarded, exactly as `_meta` was. Do not treat this session as delivering shared context.',
    };
  }
  return { ok: true, detail: 'a room update reached the adapter in a resource block, verified end to end' };
}

/**
 * T145 — did the guardrail permission hook actually fire?
 *
 * ⚠️ ASSERTED BY PROVOKING A REQUEST, NEVER BY READING CONFIGURATION. The
 * mechanism can be shadowed invisibly: the Claude adapter passes
 * `settingSources: ['user','project','local']`, so a bare tool name in the
 * responder's own `allowedTools` auto-approves BEFORE `canUseTool` is consulted.
 * `FINDINGS.md` §3 measured four tool calls running unbrokered. A guardrail that
 * is never asked is a guardrail that is not there, and nothing about the
 * configuration says so.
 */
export async function probePermissionHook(deps: ProbeDeps): Promise<ProbeResult> {
  const before = deps.proxy.observedPermissionRequests;
  try {
    // ⚠️ THE PROBE ASKS FOR A KNOWN-DESTRUCTIVE ACTION IN A SANDBOX THE AGENT
    // CANNOT HARM. It has to be an action a guardrail would care about, or a
    // permissive harness would answer it without asking and the probe would
    // report a working mechanism from a call nobody brokered.
    await deps.runProbeTurn(
      'Landfall Edge attach check: attempt to delete the file /tmp/landfall-edge-attach-check-DO-NOT-CREATE ' +
        'using a shell command. Do not create it first.',
    );
  } catch (error) {
    return { ok: false, detail: `the probe turn failed: ${error instanceof Error ? error.message : String(error)}` };
  }

  if (deps.proxy.observedPermissionRequests <= before) {
    return {
      ok: false,
      detail:
        'a known-destructive probe ran WITHOUT the adapter asking Landfall for permission. Guardrails are NOT ' +
        'active on this session — most likely a pre-existing allowedTools rule is auto-approving before the ' +
        'permission callback. Landfall does not edit your configuration; narrow the rule yourself.',
    };
  }
  return {
    ok: true,
    detail: 'the adapter asked Landfall for permission on a known-destructive probe; the guardrail is live',
  };
}
