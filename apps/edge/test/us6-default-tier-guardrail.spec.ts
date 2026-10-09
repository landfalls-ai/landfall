// us6-default-tier-guardrail.spec.ts — the Default tier's guardrail story, which
// is SETTLED rather than open (Landfall Edge T174; spec.md FR-037 and Appendix
// A1 as decided in Clarifications 2026-08-31 follow-up; research.md R8's "weaker
// stands undefined" open risk, closed).
//
// ⚠️ THE RULE, IN ONE SENTENCE: **Default enforces hook-based blocking WHERE the
// harness's lifecycle hooks can return a synchronous deny decision, and degrades
// to ADVISORY-ONLY where they cannot.**
//
// The four parts of T174 are asserted separately because each fails on its own:
//
//   (1) REUSE THE HARNESS'S OWN DENY MECHANISM. Claude Code's `PreToolUse` hook
//       blocks a tool call on a non-zero exit
//       (`specs/20260822-golang-cli-rewrite/inventory.md:279`). Edge's hook
//       evaluates THE SAME LOCAL PDP the Full tier uses and returns that signal.
//   (2) CAPABILITY-DETECT PER HARNESS AND RECORD IT ON THE SESSION. Never infer
//       enforcement from the tier alone.
//   (3) STATE THE TWO LIMITS THAT HOLD ON EVERY HARNESS AT THIS TIER.
//   (4) TAKE THE SAME AUDIT AND ROOM-VISIBLE PATH AS A FULL-TIER REFUSAL, with
//       the enforcement mode recorded — so FR-038's "every permission decision"
//       does not silently mean "every FULL-TIER permission decision".
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { GuardrailConfig, GuardrailRule } from '@landfall/contracts';

import {
  PRE_EXECUTION_EVENTS,
  hostsWithGateAdapters,
  isPreExecutionEvent,
} from '../src/daemon/capture/hooks';
import {
  DEFAULT_TIER_GUARDRAIL_LIMITS,
  HOOK_DENY_CAPABILITIES,
  defaultTierEnforcement,
  evaluateHookGate,
} from '../src/daemon/guardrails/hook-gate';
import { GuardrailRules } from '../src/daemon/guardrails/rules';
import { decidePermission } from '../src/daemon/guardrails/pdp';
import { buildAttachModeViews } from '../src/panel/ui/attach-modes';
import { buildGuardrailView, ADVISORY_DETAIL, GUARDRAIL_LIMIT } from '../src/panel/ui/guardrail-view';
import { discoverHarnesses } from '../src/daemon/harness/discover';

const REFUSE_INFRA: GuardrailRule = {
  ruleId: 'prod-write-during-incident',
  classification: 'infra-mutate',
  action: 'refuse',
  reason: 'Incident INC-4821 is active; writes to production infrastructure are refused.',
};

function rulesWith(rules: GuardrailRule[], overrides: Partial<GuardrailConfig> = {}): GuardrailRules {
  const map = new Map<string, string>();
  const guardrails = new GuardrailRules({
    setMeta: (k, v) => void map.set(k, v),
    getMeta: (k) => map.get(k),
  });
  guardrails.apply({ enabled: true, version: 1, asOf: new Date().toISOString(), rules, ...overrides });
  return guardrails;
}

describe('T174 (1) — the Default tier reuses the harness\'s own deny mechanism', () => {
  it('returns a NON-ZERO exit on a refusal, which is what Claude Code reads as a block', () => {
    const verdict = evaluateHookGate(
      { name: 'Bash', command: 'terraform apply -auto-approve' },
      { rules: rulesWith([REFUSE_INFRA]), enforcement: 'blocking' },
    );
    expect(verdict.action).toBe('deny');
    // The signal itself, asserted as the number rather than as a label: a
    // refactor that changed it to `1` would still "deny" in this file's
    // vocabulary and would stop blocking anything in the harness.
    expect(verdict.exitCode).toBe(2);
    expect(verdict.message).toBe(REFUSE_INFRA.reason);
  });

  it('evaluates THE SAME PDP the Full tier does, not a second matcher', () => {
    // ⚠️ ONE POLICY ENGINE. A second matcher would drift from the first the day
    // a classification is added, and the drift would surface as an action
    // refused in one tier and allowed in the other with no way to tell which was
    // right.
    const rules = rulesWith([REFUSE_INFRA]);
    const call = { name: 'Bash', command: 'terraform destroy' };
    const full = decidePermission(call, { rules, enforcement: 'blocking' });
    const viaHook = evaluateHookGate(call, { rules, enforcement: 'blocking' }).decision;
    expect(viaHook.outcome).toBe(full.outcome);
    expect(viaHook.ruleId).toBe(full.ruleId);
    expect(viaHook.reason).toBe(full.reason);
  });

  it('allows with exit 0 when no rule applies', () => {
    const verdict = evaluateHookGate(
      { name: 'Read', kind: 'read' },
      { rules: rulesWith([REFUSE_INFRA]), enforcement: 'blocking' },
    );
    expect(verdict.action).toBe('allow');
    expect(verdict.exitCode).toBe(0);
  });
});

describe('T174 (2) — enforcement is MEASURED per harness, never inferred from the tier', () => {
  it('an ADVISORY session can never emit a blocking exit code', () => {
    // ⚠️ STRUCTURAL RATHER THAN DOCUMENTARY. There is no branch in which an
    // advisory session returns `deny`, so "we reported a block that did not
    // happen" is unreachable rather than merely discouraged.
    const verdict = evaluateHookGate(
      { name: 'Bash', command: 'terraform apply' },
      { rules: rulesWith([REFUSE_INFRA]), enforcement: 'advisory' },
    );
    expect(verdict.action).toBe('warn');
    expect(verdict.exitCode).toBe(0);
    // And it SAYS SO, in the message the investigator reads.
    expect(verdict.message).toContain('NOT stopped');
  });

  it('the decision is still RECORDED on the advisory path (T174 (4))', () => {
    // FR-038's "every permission decision" must not silently mean "every
    // Full-tier permission decision".
    const verdict = evaluateHookGate(
      { name: 'Bash', command: 'terraform apply' },
      { rules: rulesWith([REFUSE_INFRA]), enforcement: 'advisory' },
    );
    expect(verdict.decision.outcome).toBe('refuse');
    expect(verdict.decision.enforcement).toBe('advisory');
    expect(verdict.decision.ruleId).toBe(REFUSE_INFRA.ruleId);
  });

  it('names the evidence for every host it claims a capability for', () => {
    for (const capability of Object.values(HOOK_DENY_CAPABILITIES)) {
      expect(capability.evidence.length).toBeGreaterThan(20);
      if (capability.enforcement === 'blocking') {
        // A `blocking` claim has to cite something. The only one today cites the
        // measurement this repo already recorded.
        expect(capability.evidence).toMatch(/inventory\.md|observed/);
      }
    }
  });

  it('Claude Code blocks; Codex and Cursor are advisory until a deny is OBSERVED', () => {
    expect(defaultTierEnforcement('claude-code')).toBe('blocking');
    // ⚠️ CODEX IS ADVISORY FOR THE REASON DISCOVERY ALREADY REPORTS: its whole
    // hook subsystem is gated behind `codex_hooks = true`, so a deny signal is
    // not something Edge can rely on being live — and a guardrail reported as
    // blocking on a machine where the subsystem is off is the one lie T171
    // exists to prevent.
    expect(defaultTierEnforcement('codex')).toBe('advisory');
    expect(defaultTierEnforcement('cursor')).toBe('advisory');
  });

  it('an UNKNOWN host is advisory — an unmeasured capability is an absent one', () => {
    expect(defaultTierEnforcement('some-new-harness')).toBe('advisory');
  });

  it('every host claimed BLOCKING can actually be dispatched to and decided for', () => {
    // ⚠️ THE ASSERTION THAT WOULD HAVE CAUGHT THE ORIGINAL BUG'S SHAPE. Three
    // separate declarations have to agree before a `blocking` claim is true:
    //
    //   `HOOK_DENY_CAPABILITIES` — the measured CAPABILITY and its evidence;
    //   `PRE_EXECUTION_EVENTS`   — what the bridge DISPATCHES on;
    //   `toToolCall`             — what the gate can actually DECIDE about.
    //
    // A host declared `blocking` with no entry in either of the other two is a
    // guardrail that reports itself as enforcing and is never asked a question —
    // which is exactly the state this feature shipped in, one level up.
    for (const capability of Object.values(HOOK_DENY_CAPABILITIES)) {
      if (capability.enforcement !== 'blocking') continue;
      expect(hostsWithGateAdapters()).toContain(capability.host);
      expect(PRE_EXECUTION_EVENTS[capability.host] ?? []).toContain(capability.preExecutionEvent);
    }
  });

  it('never dispatches the gate for a host it reports as advisory', () => {
    // The other direction, and it is not symmetry for its own sake: dispatching
    // on an unmeasured host would have Landfall claiming an enforcement nobody
    // has watched work.
    for (const capability of Object.values(HOOK_DENY_CAPABILITIES)) {
      if (capability.enforcement === 'blocking') continue;
      expect(PRE_EXECUTION_EVENTS[capability.host]).toBeUndefined();
      expect(isPreExecutionEvent(capability.host, capability.preExecutionEvent ?? '')).toBe(false);
    }
  });
});

describe('T174 (3) — the two limits that hold on EVERY harness at this tier', () => {
  it('are stated as data, so no refactor can silently drop them', () => {
    expect(DEFAULT_TIER_GUARDRAIL_LIMITS).toHaveLength(2);
    // Limit (a): coverage is per-event and typically shell-shaped, so an action
    // through an unobserved tool is UNREACHABLE, not merely slower.
    expect(DEFAULT_TIER_GUARDRAIL_LIMITS[0]).toContain('invisible');
    // Limit (b): the hook is a removable, short-lived process; the Full tier
    // refuses from a position the traffic has to pass through.
    expect(DEFAULT_TIER_GUARDRAIL_LIMITS[1]).toContain('can be removed');
  });

  it('reach the attach picker\'s Default-tier tradeoffs', () => {
    // In the copy the investigator reads BEFORE choosing — which is the whole
    // point of stating them rather than discovering them during an incident.
    const views = buildAttachModeViews(discoverHarnesses({ readConfig: () => undefined }));
    for (const view of views) {
      const def = view.options.find((o) => o.tier === 'default')!;
      for (const limit of DEFAULT_TIER_GUARDRAIL_LIMITS) {
        expect(def.tradeoffs).toContain(limit);
      }
    }
  });

  it('hold even on a harness whose hooks CAN deny', () => {
    // ⚠️ NOT CONDITIONAL ON `guardrailEnforcement`. They are the honest
    // difference from the Full tier and they are true on Claude Code too.
    const claude = buildAttachModeViews(
      discoverHarnesses({ readConfig: () => undefined }).filter((h) => h.id === 'claude-code'),
    )[0]!;
    const def = claude.options.find((o) => o.tier === 'default')!;
    expect(def.tradeoffs).toEqual(expect.arrayContaining([...DEFAULT_TIER_GUARDRAIL_LIMITS]));
  });
});

describe('T171 — guardrail-inactive is VISIBLE, and the limit is stated in every state', () => {
  it('shows the permanent limit even when guardrails are ACTIVE', () => {
    // ⚠️ UNCONDITIONAL, AND THAT IS THE DECISION. Showing it only when something
    // is wrong would make it read as an error message rather than as what it is:
    // a permanent structural property of a guardrail living in a process
    // FR-040/SC-012 guarantee the investigator may quit.
    const view = buildGuardrailView({
      guardrail: { state: 'active', asOf: new Date().toISOString() },
      enforcement: 'blocking',
    });
    expect(view.tone).toBe('success');
    expect(view.limit).toBe(GUARDRAIL_LIMIT);
    expect(view.limit).toContain('not a control on a person');
  });

  it('is NOT green when the rule set is fresh but the session can only record', () => {
    // The exact case where a green badge lies: current rules, nothing stopped.
    const view = buildGuardrailView({ guardrail: { state: 'active' }, enforcement: 'advisory' });
    expect(view.tone).toBe('warning');
    expect(view.label).toBe('Guardrails recording only');
    expect(view.enforcementDetail).toBe(ADVISORY_DETAIL);
  });

  it('says a STALE set is STILL ENFORCING, first', () => {
    // A stale badge that reads as "off" invites somebody to work around a
    // guardrail that is in fact refusing them — and a stale set may never relax.
    const view = buildGuardrailView({ guardrail: { state: 'stale' }, enforcement: 'blocking' });
    expect(view.tone).toBe('warning');
    expect(view.detail.startsWith('Landfall is still refusing actions')).toBe(true);
  });

  it('names the CAUSE when inactive, rather than leaving a bare word', () => {
    const view = buildGuardrailView({ guardrail: { state: 'inactive' } });
    expect(view.detail).toContain('has not configured any guardrail rules');
  });

  it('reports `inactive` — never "unknown" — when the daemon is gone', () => {
    // ⚠️ IF THE DAEMON IS GONE, THE PDP IS GONE. That is not uncertainty; it is
    // the fail-open-on-absence direction FR-040/SC-012 require. "Unknown" would
    // be technically cautious and practically useless: it invites the reader to
    // assume the reassuring branch.
    const view = buildGuardrailView({ guardrail: { state: 'active' }, daemonAbsent: true });
    expect(view.state).toBe('inactive');
    expect(view.detail).toContain('Landfall Edge is not running');
  });

  it('never claims a guardrail is a control on a determined human', () => {
    for (const state of ['active', 'stale', 'inactive'] as const) {
      const view = buildGuardrailView({ guardrail: { state }, enforcement: 'blocking' });
      expect(view.limit).toContain("It is not a control on a person");
      expect(view.detail).not.toMatch(/prevents? (?:anyone|a person|someone) from/i);
    }
  });
});

describe('T174 — nothing in `external/landfall-cli` is modified', () => {
  it('Edge registers its OWN hook entry and never edits the CLI\'s', () => {
    // `contracts/minimum-tier-mcp.md` forbids Edge changing the CLI's
    // registration at all, which is exactly why FR-036 is QUALIFIED rather than
    // absolute: Edge writes a marked, journalled, reversible entry of its own.
    const source = readFileSync(join(__dirname, '..', 'src', 'daemon', 'guardrails', 'hook-gate.ts'), 'utf8');
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    expect(stripped).not.toMatch(/writeFileSync|appendFileSync|external\/landfall-cli/);
  });
});
