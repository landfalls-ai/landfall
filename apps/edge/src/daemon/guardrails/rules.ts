// rules.ts — how the guardrail rule set reaches the laptop (Landfall Edge T161;
// `contracts/control-plane.md` §7 "Rule distribution", `data-model.md` §11,
// research.md R8's open risks).
//
// ⚠️ PUSHED AT JOIN, REFRESHED OVER THE EXISTING REALTIME CHANNEL, CACHED IN THE
// LOCAL MIRROR — AND *NEVER* FETCHED PER TOOL CALL. Appendix A6, SC-008 and
// FR-013 each forbid the per-call fetch independently, and the failure is the
// same one every time: a network round-trip in front of a tool call converts a
// partition into a HUNG TOOL CALL, which is the exact thing local-first exists
// to prevent. So the PDP reads this cache synchronously and this module is the
// only thing that ever talks to the network about rules.
//
// ⚠️ A STALE SET KEEPS ENFORCING AND MAY NEVER RELAX. Fail closed on the RULES,
// open only on the daemon's own ABSENCE (`data-model.md` §11). Those are
// different failures with opposite correct answers: a rule set that is an hour
// old still describes what the organization decided, so it refuses; a daemon
// that is not running is an investigator working without Landfall at all, which
// FR-040/SC-012 REQUIRE be possible. What is forbidden is the middle: a stale
// set that starts allowing things because it is stale.
//
// ⚠️ AND THE STALENESS IS SURFACED, NOT INFERRED. `contracts/panel-daemon-ipc.md`
// requires `guardrail: { state: 'active' | 'inactive' | 'stale' }` on `status`,
// with `stale` DISTINCT from the other two, because a responder who believes a
// guardrail is current when it is a day old has been told something false by
// omission.
//
// ── THE OPEN RISK THIS FILE CARRIES RATHER THAN HIDES (research.md R8) ─────
//
// SC-003's three-second claim is about a timeline change reaching a JOINED
// participant. It does NOT cover rule propagation to a partitioned machine, and
// nothing in this design makes it. A newly-prohibited destructive action is one
// of only four interrupt-worthy events (FR-019), and it reaches an offline edge
// LATE OR NOT AT ALL — the laptop keeps enforcing the last set it saw. That is
// the honest bound, and {@link GuardrailRuleSet.ageMs} is what makes it visible
// instead of assumed.
import { GuardrailConfigSchema, type GuardrailConfig, type GuardrailRule } from '@landfall/contracts';

/** The mirror `meta` key the cached set is stored under. One key, so a corrupt
 * write is a corrupt read of one thing rather than a half-applied rule set. */
export const GUARDRAIL_META_KEY = 'guardrail.config';

/**
 * How old a cached set may be before the panel calls it `stale`.
 *
 * ⚠️ THIS IS A DISPLAY THRESHOLD, NOT AN EXPIRY. Nothing here discards a set
 * when it crosses this line and nothing relaxes — see the header. Six hours is
 * chosen against the shape of the thing being protected: an org changes its
 * guardrails rarely, and an incident runs for hours, so a set that has not been
 * refreshed within one working half-day is worth flagging without flagging every
 * ordinary reconnect.
 */
export const GUARDRAIL_STALE_AFTER_MS = 6 * 60 * 60 * 1000;

/** The minimal store surface this module needs, so it can be driven in a test
 * without a SQLite file and so nothing here reaches past `meta`. */
export interface GuardrailCacheStore {
  setMeta(key: string, value: string): void;
  getMeta(key: string): string | undefined;
}

/** A validated set plus how old it is. */
export interface GuardrailRuleSet {
  config: GuardrailConfig;
  /** Milliseconds since `config.asOf`. Negative (a clock that moved backwards)
   * reads as ZERO rather than as "fresh from the future" — the same
   * backward-clock-jump discipline FR-014's reaper uses, applied where the
   * consequence is a badge rather than a delete. */
  ageMs: number;
  stale: boolean;
}

/**
 * The rule cache.
 *
 * ⚠️ VALIDATED ON THE WAY IN *AND* ON THE WAY OUT. In on `apply()`, because a
 * pushed set arrives over a socket from a peer; out on `current()`, because the
 * cache is a file on a laptop that another process could have written. The
 * schema is `libs/contracts`' — the SAME declaration core-api validates with at
 * save time — so a rule that the server accepted and this rejects is a version
 * skew that fails LOUDLY here rather than being enforced differently on two
 * machines.
 */
export class GuardrailRules {
  private cached?: GuardrailConfig;
  /** ⚠️ "WE HAD RULES AND CAN NO LONGER READ THEM" IS A THIRD STATE, AND IT IS
   * THE ONLY ONE WHERE FAILING CLOSED MEANS REFUSING WITHOUT A RULE. It is not
   * the same as "this org configured none" (the common case, default-OFF), and
   * collapsing the two would either block every org that never opted in or
   * silently unprotect one whose cache got corrupted. See {@link integrity}. */
  private unreadable = false;

  constructor(
    private readonly store: GuardrailCacheStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Apply a set pushed at join or over the realtime channel.
   *
   * ⚠️ A SET WITH A LOWER `version` THAN THE CACHED ONE IS REFUSED. Realtime
   * pushes and a join-time fetch overlap by design (`live-room.ts` records that
   * replay and live push overlap), so an out-of-order delivery is normal — and
   * applying an older set would be exactly the relaxation the header forbids,
   * arriving as a race rather than as a decision.
   */
  apply(raw: unknown): { applied: boolean; reason?: string } {
    const parsed = GuardrailConfigSchema.safeParse(raw);
    if (!parsed.success) {
      return { applied: false, reason: 'the pushed guardrail set does not match the shape Landfall accepts' };
    }
    const incoming = parsed.data;
    const existing = this.readCache();
    if (existing && incoming.version < existing.version) {
      return {
        applied: false,
        reason: `ignored an out-of-order guardrail set (v${incoming.version} behind cached v${existing.version})`,
      };
    }
    this.cached = incoming;
    this.unreadable = false;
    this.store.setMeta(GUARDRAIL_META_KEY, JSON.stringify(incoming));
    return { applied: true };
  }

  /**
   * Whether the cache can be trusted to say what the rules are.
   *
   * `'ok'` — either a valid set, or nothing was ever configured.
   * `'unreadable'` — a set IS cached and cannot be parsed. `pdp.ts` refuses
   * every classified action in this state (fail closed on the rules), and the
   * panel shows `stale` with the reason rather than `active`.
   */
  integrity(): 'ok' | 'unreadable' {
    this.readCache();
    return this.unreadable ? 'unreadable' : 'ok';
  }

  /**
   * The set in force, or `undefined` when this org has never configured one.
   *
   * ⚠️ `undefined` IS "NO GUARDRAILS CONFIGURED", WHICH IS *NOT* THE SAME AS
   * "GUARDRAILS INACTIVE". `Organization.guardrailConfig` is default-OFF
   * (`data-model.md` §11), so most orgs have none, and the panel must say
   * `inactive` for them rather than implying a protection that was never turned
   * on. `pdp.ts` reads the same distinction on the decision side.
   */
  current(): GuardrailRuleSet | undefined {
    const config = this.readCache();
    if (!config) return undefined;
    const ageMs = Math.max(0, this.now().getTime() - Date.parse(config.asOf));
    return { config, ageMs, stale: ageMs > GUARDRAIL_STALE_AFTER_MS };
  }

  /** The rules the PDP matches on. Empty when the set is disabled — a disabled
   * set is not a set with no rules, and the difference is visible in
   * {@link state}. */
  activeRules(): readonly GuardrailRule[] {
    const set = this.current();
    if (!set || !set.config.enabled) return [];
    return set.config.rules;
  }

  /**
   * What `status.guardrail` reports (`contracts/panel-daemon-ipc.md`).
   *
   * Three values, and the third is the point: `stale` is not a flavour of
   * `active`. A panel that only had two would have to choose between telling an
   * investigator their day-old rules are current and telling them the guardrail
   * is off while it is still refusing things.
   */
  state(): { state: 'active' | 'inactive' | 'stale'; asOf?: string } {
    const set = this.current();
    // Checked BEFORE the `!set` branch: an unreadable cache would otherwise
    // report `inactive`, which is the one answer that is both wrong and
    // reassuring — it says "no guardrail here" about a machine that is refusing
    // things.
    if (this.integrity() === 'unreadable') return { state: 'stale' };
    if (!set || !set.config.enabled) return { state: 'inactive' };
    return { state: set.stale ? 'stale' : 'active', asOf: set.config.asOf };
  }

  private readCache(): GuardrailConfig | undefined {
    if (this.cached) return this.cached;
    const raw = this.store.getMeta(GUARDRAIL_META_KEY);
    if (!raw) {
      this.unreadable = false;
      return undefined;
    }
    try {
      const parsed = GuardrailConfigSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        this.unreadable = true;
        return undefined;
      }
      this.cached = parsed.data;
      this.unreadable = false;
      return this.cached;
    } catch {
      // ⚠️ A CORRUPT CACHE IS "WE HAD RULES AND CANNOT READ THEM", NOT "THERE
      // ARE NO RULES". Returning `undefined` alone would be the second reading,
      // and would silently unprotect a machine whose organization does enforce
      // guardrails. `integrity()` carries the difference and `pdp.ts` refuses on
      // it.
      this.unreadable = true;
      return undefined;
    }
  }
}
