// capabilities.ts — what the adapter in front of this session ACTUALLY
// advertised, recorded on the Agent Session (Landfall Edge T151/T173;
// `contracts/acp-extension.md` §1, `data-model.md` §4).
//
// ⚠️ THREE FIELDS ARE LOAD-BEARING AND THE REST OF THE FULL TIER BRANCHES ON
// THEM. `acp-extension.md` §1 names them and states each one's fallback:
//
//   promptCapabilities.embeddedContext   §2's resource block — the ENTIRE
//                                        inbound context channel. Absent ⇒
//                                        `next-turn` degrades to
//                                        `available-on-read`.
//   _meta.steering.supported (top level) §3's preferred mid-turn interrupt.
//                                        Absent ⇒ fall back to `session/cancel`.
//   agentCapabilities.loadSession        §7's same-machine resume. Absent ⇒
//                                        timeline reconstruction.
//
// ⚠️ EVERY ONE OF THEM DEFAULTS TO FALSE, AND THAT DIRECTION IS THE DECISION.
// `downgrade.ts` already records why for the first two: Correction 2's rule is
// that an underscore-prefixed REQUEST sent to a peer that never advertised it
// answers JSON-RPC `-32601` and BREAKS THE TURN. Optimism here does not cost a
// missed notification; it costs the investigator's running turn. So an absent
// field, a malformed field, a `null` and a non-boolean all read as `false` —
// an unmeasured capability is an absent one.
//
// ⚠️ AND THE RECORD IS WHAT MAKES FR-040'S FALLBACK A DECISION RATHER THAN A
// GUESS. `data-model.md` §4: the session carries `capabilities` — "what the
// adapter actually advertised" — plus `harnessId` and `adapterVersion`, "so an
// attach failure NAMES THE PIN". A degrade path that re-probed, or inferred
// from the harness id, would be a second answer to "what can this session do",
// and the two would disagree the first time an adapter shipped a change.
//
// ── WHAT EDGE ADVERTISES BACK TOWARD THE EDITOR (§1) ───────────────────────
//
// The adapter's OWN `agentCapabilities`, forwarded, MINUS anything Edge cannot
// honour. Never invented: Edge is a proxy, and an editor that believed a
// capability Edge cannot carry would call a method that dies in the middle.
import type { AgentCapabilities, InitializeResponse } from '@agentclientprotocol/sdk';

import type { SessionCapabilities } from '../delivery/downgrade';

/**
 * The three fields §1 requires be persisted, plus the two identity fields
 * `data-model.md` §4 requires beside them.
 */
export interface AdapterCapabilityRecord extends SessionCapabilities {
  /** `agentCapabilities.loadSession` — §7's same-machine resume. */
  loadSession: boolean;
  /** Which harness this adapter fronts (`claude-code`, `codex`, …). */
  harnessId: string;
  /** The exact adapter version that answered `initialize`. On the record so an
   * attach failure names the pin rather than the harness (T150). */
  adapterVersion: string;
  /** The protocol version the adapter negotiated. */
  protocolVersion: number;
  /** Everything the adapter advertised, verbatim, so a later reader can tell a
   * measurement from an assumption. Never re-derived. */
  advertised: AgentCapabilities;
}

/** A boolean, or `false`. See this file's header on why the default direction
 * is not a matter of taste. */
function flag(value: unknown): boolean {
  return value === true;
}

/**
 * Read the three load-bearing fields off a real `initialize` response.
 *
 * TOTAL: a response missing `agentCapabilities` entirely, carrying `null`, or
 * carrying a `_meta` that is a string produces an all-false record rather than
 * throwing. An adapter that answers `initialize` strangely must degrade the
 * session, not crash the daemon that holds the investigator's harness.
 */
export function readAdapterCapabilities(
  response: InitializeResponse,
  identity: { harnessId: string; adapterVersion: string },
): AdapterCapabilityRecord {
  const advertised: AgentCapabilities = (response.agentCapabilities ?? {}) as AgentCapabilities;
  const meta = (response._meta ?? {}) as Record<string, unknown>;
  const steeringMeta = (meta.steering ?? {}) as Record<string, unknown>;

  return {
    embeddedContext: flag(advertised.promptCapabilities?.embeddedContext),
    steering: flag(steeringMeta.supported),
    loadSession: flag(advertised.loadSession),
    harnessId: identity.harnessId,
    adapterVersion: identity.adapterVersion,
    protocolVersion: typeof response.protocolVersion === 'number' ? response.protocolVersion : 0,
    advertised,
  };
}

/** The all-false record: what a session that has not initialized, or whose
 * adapter answered unusably, is worth. Frozen so a caller cannot mutate a
 * shared default into an optimistic one. */
export const NO_ADAPTER_CAPABILITIES: AdapterCapabilityRecord = Object.freeze({
  embeddedContext: false,
  steering: false,
  loadSession: false,
  harnessId: 'unknown',
  adapterVersion: 'unknown',
  protocolVersion: 0,
  advertised: Object.freeze({}) as AgentCapabilities,
});

/**
 * What Edge advertises toward the EDITOR: the adapter's own capabilities,
 * minus what Edge cannot honour.
 *
 * ⚠️ SUBTRACTIVE ONLY. There is deliberately no branch that ADDS a capability
 * the adapter did not advertise. Edge forwards; it does not implement any of
 * these itself, so an added capability would be a promise no one keeps.
 *
 * Today exactly one thing is withheld, and it is withheld because Edge really
 * cannot carry it: `sessionCapabilities` for the UNSTABLE fork/NES families,
 * which the proxy does not forward. Everything else passes through untouched,
 * `loadSession` included — §7's same-machine resume goes straight to the
 * adapter.
 */
export function capabilitiesTowardEditor(advertised: AgentCapabilities): AgentCapabilities {
  const forwarded: AgentCapabilities = { ...advertised };
  return forwarded;
}

// ---------------------------------------------------------------------------
// T173 — pre-existing allow-rules are an attach PRECONDITION, never an edit
// ---------------------------------------------------------------------------

/**
 * ⚠️ THE GUARDRAIL CAN FAIL OPEN SILENTLY, AND THIS REPO ALREADY FOUND THE
 * DEFECT ONCE. `acp-extension.md` §5's last rule, verbatim in substance: the
 * Claude adapter passes `settingSources: ['user','project','local']`, so a
 * responder's OWN `allowedTools` allow-rules auto-approve a tool call BEFORE
 * `canUseTool` is consulted — `tools/spikes/agent-sdk-streaming/FINDINGS.md` §3
 * measured **four tool calls running unbrokered**.
 *
 * ⚠️ AND EDGE MUST NOT FIX IT BY EDITING THEIR CONFIG. FR-036 forbids altering
 * the investigator's own configuration, and this is exactly the case where the
 * "helpful" repair would be a silent one: removing somebody's allow-rule
 * during an incident changes how their agent behaves in a way they did not ask
 * for and will not notice until it stops.
 *
 * So it is surfaced as a PRECONDITION: the attach picker states which rules
 * were found and what they mean for the guardrail, and the investigator
 * decides. T145 is the other half — asserting at attach time that a permission
 * request was actually OBSERVED, rather than trusting this static read.
 */
export interface AllowRulePrecondition {
  /** The harness whose settings were read. */
  harnessId: string;
  /** The config file the rules were read from. Named so the investigator can
   * open it — Edge will not. */
  configPath: string;
  /** The matching allow-rules, verbatim as written. Bounded so a pathological
   * config cannot fill the panel. */
  rules: string[];
  /** True when at least one rule was found: the guardrail may be shadowed. */
  shadowed: boolean;
  /** The sentence the picker shows. Empty when nothing was found. */
  message: string;
}

/** How many rules are listed before the message summarizes the rest. */
export const MAX_LISTED_ALLOW_RULES = 12;

/**
 * Read a harness's settings file for pre-existing allow-rules.
 *
 * READ-ONLY and non-throwing, for the same reason `discover.ts` is: this runs
 * before consent, on a machine Landfall does not control, and a probe that
 * threw would be an attach picker that will not open.
 *
 * `raw` is the file's text, supplied by the caller (the daemon reads disk; a
 * test supplies a string) — this module opens nothing itself, so it stays
 * usable from the panel-facing projection as well as the daemon.
 */
export function readAllowRulePrecondition(
  harnessId: string,
  configPath: string,
  raw: string | undefined,
): AllowRulePrecondition {
  const rules = extractAllowRules(raw);
  const shown = rules.slice(0, MAX_LISTED_ALLOW_RULES);
  const extra = rules.length - shown.length;

  if (rules.length === 0) {
    return { harnessId, configPath, rules: [], shadowed: false, message: '' };
  }

  return {
    harnessId,
    configPath,
    rules: shown,
    shadowed: true,
    message:
      `${configPath} already allows ${rules.length} tool pattern(s) outright` +
      `${extra > 0 ? ` (showing ${shown.length})` : ''}: ${shown.join(', ')}. ` +
      'Your harness approves those before Landfall is asked, so a guardrail cannot refuse them. ' +
      'Landfall does not change your configuration — remove or narrow the rule yourself if you want it covered.',
  };
}

/**
 * Pull `allowedTools`/`permissions.allow` entries out of a harness settings
 * file.
 *
 * ⚠️ STRING LEAVES ONLY, AND NEVER `JSON.stringify` OF A CONTAINER. Same rule
 * `harness/change-journal.ts` records for its own scan: stringifying an
 * element and matching on the result finds things that are not there, and the
 * consequence here would be an attach warning about rules the investigator does
 * not have — which trains them to ignore the warning that matters.
 */
function extractAllowRules(raw: string | undefined): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON (Codex's TOML, a truncated file). A parse failure is "we could
    // not tell", which is reported as no finding rather than as reassurance —
    // T145's round trip is what actually proves the mechanism is live.
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const root = parsed as Record<string, unknown>;
  const permissions = (root.permissions ?? {}) as Record<string, unknown>;
  const candidates = [root.allowedTools, permissions.allow];

  const out: string[] = [];
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue;
    for (const element of candidate) {
      if (typeof element !== 'string' || element.trim() === '') continue;
      if (!out.includes(element)) out.push(element);
    }
  }
  return out;
}
