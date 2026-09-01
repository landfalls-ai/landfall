// guardrail-view.ts — what the guardrail surface says, as data (Landfall Edge
// T171; FR-037, FR-040, SC-012, `contracts/panel-daemon-ipc.md`).
//
// ⚠️ THE COPY LIVES HERE AND NOT IN THE `.tsx`, for the reason `attach-modes.ts`
// and `decisions-view.ts` already record: a rule expressed only as JSX is a rule
// any refactor reverses silently. Every sentence below is that kind of rule.
//
// ── THE REQUIREMENT: GUARDRAIL-INACTIVE MUST BE **VISIBLE**, NOT INFERRED ──
//
// A local PDP is only as strong as the process running it, and FR-040/SC-012
// *require* that an investigator can quit Edge and keep working. Put those two
// together and the honest statement is uncomfortable and has to be made anyway:
//
//   **FR-037 is a guardrail against an AGENT'S MISTAKE, not a control against a
//   DETERMINED HUMAN.**
//
// A regulated buyer will otherwise read it as the stronger claim — research.md
// R8 records this as the limit most likely to be misread — and so will a
// responder who stops watching because they believe something is watching for
// them. So this surface states the limit in the product, beside the status,
// rather than only in a plan document nobody in an incident is reading.
//
// ── THREE STATES, SHOWN DISTINCTLY, AND `stale` IS NOT A FLAVOUR OF `active` ─
//
//   active    a rule set is present, enabled and fresh. Refusals are real.
//   stale     a rule set is present and OLD, or its cache cannot be read. IT IS
//             STILL ENFORCING and may never relax on staleness — so this is not
//             a warning that protection is off, it is a warning that the
//             protection may not be the CURRENT policy.
//   inactive  no rule set. The common case: `Organization.guardrailConfig` is
//             default-OFF. Nothing is being refused, and the panel says so
//             rather than letting silence be read as reassurance.
//
// ── AND A FOURTH THING, WHICH IS NOT A STATE OF THE RULE SET AT ALL ────────
//
// `enforcement: 'blocking' | 'advisory'` (T174) is orthogonal. A session can
// have a fresh, enabled, ACTIVE rule set and still not be able to BLOCK
// anything, because its harness's hooks cannot return a synchronous deny. Those
// two facts are shown together and never collapsed: "guardrails active" on a
// session that can only warn is precisely the sentence that makes somebody stop
// watching.
import type { GuardrailEnforcement } from '../../daemon/guardrails/pdp';
import type { StatusResult } from '../../daemon/ipc/protocol';

export type GuardrailState = StatusResult['guardrail']['state'];

/** What the guardrail surface renders. */
export interface GuardrailView {
  state: GuardrailState;
  /** The badge tone. `stale` is a warning, never a success — see the header. */
  tone: 'success' | 'warning' | 'neutral';
  /** The short label. */
  label: string;
  /** One sentence of what this state MEANS for the investigator right now. */
  detail: string;
  /**
   * The honest limit. **Present in every state, including `active`.**
   *
   * ⚠️ IT IS NOT CONDITIONAL, AND THAT IS THE DECISION. Showing it only when
   * something is wrong would make it read as an error message rather than as
   * what it is: a permanent, structural property of a guardrail that lives in a
   * process the investigator is allowed to quit.
   */
  limit: string;
  /** How old the rule set is, when there is one. */
  asOf?: string;
  /** T174: whether this session can BLOCK, or only record. */
  enforcement: GuardrailEnforcement;
  /** The enforcement sentence, when the session can only warn. */
  enforcementDetail?: string;
}

/**
 * The permanent limit, exported so a test can assert its presence rather than
 * its wording drifting away.
 */
export const GUARDRAIL_LIMIT =
  'Landfall guards against an agent acting by mistake. It is not a control on a person: quitting Landfall Edge ' +
  'removes it, and your harness keeps working either way.';

export interface GuardrailViewInput {
  /** `status.guardrail`. Carries its own `enforcement`, which is what this view
   * should normally read — the explicit field below exists for the callers that
   * have a measured value from somewhere else (a picker preview, a test). */
  guardrail: Omit<StatusResult['guardrail'], 'enforcement'> & {
    enforcement?: GuardrailEnforcement;
  };
  /** Overrides `guardrail.enforcement`. Absent falls back to the status field,
   * and absent from BOTH means unmeasured — see {@link buildGuardrailView}. */
  enforcement?: GuardrailEnforcement;
  /** True when the panel could not reach the daemon. */
  daemonAbsent?: boolean;
}

/**
 * Project daemon status into the guardrail surface.
 *
 * ⚠️ A PANEL THAT CANNOT REACH THE DAEMON REPORTS `inactive`, NEVER "UNKNOWN".
 * If the daemon is gone, the PDP is gone — that is not uncertainty, it is the
 * fail-open-on-absence direction FR-040/SC-012 require, and it is a fact the
 * investigator can act on. Reporting "unknown" would be technically cautious and
 * practically useless: it invites the reader to assume the reassuring branch.
 *
 * ⚠️ AN UNSTATED ENFORCEMENT IS `advisory`, NOT `blocking`, AND THAT DEFAULT WAS
 * BACKWARDS. It used to be `blocking`, so any caller that did not pass the field
 * — which was every caller, including `App.tsx` — got a green *"Guardrails
 * active: actions your organization prohibits during an incident are refused
 * before they run"* on a session with no pre-execution hook registered at all.
 * The rule this file already applies everywhere else is the right one here too:
 * an unmeasured capability is an absent one, and the reassuring branch is never
 * the one assumed.
 */
export function buildGuardrailView(input: GuardrailViewInput): GuardrailView {
  const enforcement: GuardrailEnforcement =
    input.enforcement ?? input.guardrail.enforcement ?? 'advisory';

  if (input.daemonAbsent) {
    return {
      state: 'inactive',
      tone: 'warning',
      label: 'Guardrails inactive',
      detail: 'Landfall Edge is not running, so nothing is checking your agent\'s actions.',
      limit: GUARDRAIL_LIMIT,
      enforcement,
    };
  }

  const asOf = input.guardrail.asOf;

  if (input.guardrail.state === 'inactive') {
    return {
      state: 'inactive',
      tone: 'neutral',
      label: 'Guardrails inactive',
      // ⚠️ NAMES THE CAUSE. "Inactive" with no reason is what makes somebody
      // file a bug about a feature their organization simply has not turned on.
      detail: 'Your organization has not configured any guardrail rules, so no action is refused.',
      limit: GUARDRAIL_LIMIT,
      enforcement,
    };
  }

  if (input.guardrail.state === 'stale') {
    return {
      state: 'stale',
      tone: 'warning',
      label: 'Guardrails enforcing a stale rule set',
      // ⚠️ SAYS "STILL ENFORCING" FIRST. A stale badge that reads as "off"
      // would invite somebody to work around a guardrail that is in fact
      // refusing them, and a stale set may never relax.
      detail:
        'Landfall is still refusing actions, using the last rules it received — they may not be your ' +
        'organization\'s current policy. Reconnect to refresh them.',
      limit: GUARDRAIL_LIMIT,
      ...(asOf ? { asOf } : {}),
      enforcement,
      ...(enforcement === 'advisory' ? { enforcementDetail: ADVISORY_DETAIL } : {}),
    };
  }

  return {
    state: 'active',
    // ⚠️ `success` ONLY WHEN THE SESSION CAN ACTUALLY BLOCK. An advisory session
    // with a fresh rule set is the exact case where a green badge lies: the
    // rules are current, and nothing is stopped by them.
    tone: enforcement === 'blocking' ? 'success' : 'warning',
    label: enforcement === 'blocking' ? 'Guardrails active' : 'Guardrails recording only',
    detail:
      enforcement === 'blocking'
        ? 'Actions your organization prohibits during an incident are refused before they run.'
        : 'Your organization\'s rules are current, but this harness cannot be blocked — see below.',
    limit: GUARDRAIL_LIMIT,
    ...(asOf ? { asOf } : {}),
    enforcement,
    ...(enforcement === 'advisory' ? { enforcementDetail: ADVISORY_DETAIL } : {}),
  };
}

/**
 * The advisory sentence (T174 (2)).
 *
 * ⚠️ IT SAYS WHAT HAPPENS INSTEAD, NOT JUST WHAT DOES NOT. "Cannot block" alone
 * leaves an investigator unsure whether anything at all is happening; naming the
 * record is what makes an advisory session worth attaching at.
 */
export const ADVISORY_DETAIL =
  'This harness\'s hooks cannot refuse a tool call, so Landfall records the decision and warns you — it does ' +
  'not stop the action. Attach at the Full tier for a refusal that actually holds.';
