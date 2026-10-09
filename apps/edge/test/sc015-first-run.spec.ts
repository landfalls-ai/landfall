// sc015-first-run.spec.ts — SC-015: *"An investigator can complete their first
// incident having read no documentation"* (Landfall Edge T214).
//
// ── HOW YOU TEST A CRITERION ABOUT A HUMAN ─────────────────────────────────
//
// You cannot assert that somebody understood something. What you CAN assert —
// and what makes the difference between this criterion having a test and having
// a hope — is that at every point where the first-run walk requires a DECISION,
// the product itself carries what that decision needs. A step whose meaning
// lives only in `apps/docs` is a step SC-015 fails at, and it fails silently:
// the code works, the tests pass, and the investigator opens a browser tab
// during an outage.
//
// So this file walks the real first run in order, through the real modules, and
// at each step asserts the affordance exists AND that its explanation travels
// with it. It is the same shape `attach-modes.ts` and `guardrail-view.ts` each
// already argue for in their own headers — *"a rule expressed only as JSX is a
// rule any refactor reverses silently"* — applied to the walk as a whole rather
// than one screen at a time.
//
// ── THE WALK ───────────────────────────────────────────────────────────────
//
//   0. Edge is running (launchd started it at login, FR-042) and nothing has
//      been joined. The panel must say what state it is in.
//   1. A teammate pastes a link into chat. The investigator pastes it back.
//   2. They pick how their harness attaches, and must be able to tell the tiers
//      apart WITHOUT being told what a "tier" is.
//   3. They read the room: what is established, what is ruled out, what is open.
//   4. They see whether anything is guarding their agent — including the case
//      where nothing is.
//
// ⚠️ WHAT THIS FILE DELIBERATELY DOES NOT CLAIM. It does not prove somebody
// succeeded; a real first-run walk with a real person belongs in the US5 fleet
// pilot beside the other on-hardware checks. What it proves is the NECESSARY
// condition — that no step of the walk is blank, and that none of them defers to
// documentation. That is the half a regression can silently take away.
import { buildAttachModeViews, MINIMUM_TIER_SURFACE } from '../src/panel/ui/attach-modes';
import {
  BRIEF_SECTION_LABELS,
  BRIEF_SECTION_ORDER,
  BRIEF_SECTION_TONES,
} from '../src/panel/ui/brief-order';
import { buildGuardrailView, GUARDRAIL_LIMIT } from '../src/panel/ui/guardrail-view';
import { parseJoinCode } from '../src/panel/ui/join-code';
import type { DiscoveredHarness } from '../src/daemon/harness/discover';

/** Words that mean "go and read something else". A step of a first run that
 * says one of these has handed the investigator to a browser tab, which is
 * precisely what SC-015 says must not be necessary. */
const DEFERS_TO_DOCUMENTATION =
  /\b(see the (docs|documentation|guide)|read the (docs|documentation|manual)|refer to the (docs|documentation)|documentation for details|consult the)\b/i;

function harness(overrides: Partial<DiscoveredHarness> = {}): DiscoveredHarness {
  return {
    id: 'claude-code',
    displayName: 'Claude Code',
    installed: true,
    configPath: '/Users/sam/.claude/settings.json',
    bestTier: 'full',
    tiers: [
      { tier: 'full', available: true, caveats: [], guardrailEnforcement: 'blocking' },
      { tier: 'default', available: true, caveats: [], guardrailEnforcement: 'blocking' },
      { tier: 'minimum', available: true, caveats: [] },
    ],
    ...overrides,
  } as DiscoveredHarness;
}

describe('SC-015 — a first incident with no documentation (T214)', () => {
  describe('step 1 — joining from whatever a teammate actually sent', () => {
    // The most likely place a first run dies, and it dies as "the app wouldn't
    // take the link". Every one of these is a paste a real person makes.
    it.each([
      ['a bare code', 'a1b2c3d4'],
      ['the full link', 'https://app.landfalls.ai/j/a1b2c3d4'],
      ['a link with a sentence-ending period stuck to it', 'https://app.landfalls.ai/j/a1b2c3d4.'],
      ['a link a mail client wrapped', '<https://app.landfalls.ai/j/a1b2c3d4>'],
      ['a link with whitespace around it', '  https://app.landfalls.ai/j/a1b2c3d4  '],
      ['a proxied deployment under a path prefix', 'https://corp.example.com/landfall/j/a1b2c3d4'],
    ])('accepts %s without the investigator having to edit it', (_label, pasted) => {
      expect(parseJoinCode(pasted)).toBe('a1b2c3d4');
    });

    it('does NOT claim to find a link inside a whole pasted sentence — a known bound, not a bug found here', () => {
      // ⚠️ ASSERTED AS A LIMIT RATHER THAN LEFT UNTESTED, because writing this
      // walk is exactly when somebody would "helpfully" widen the parser.
      // `join-code.ts` is deliberately *forgiving about shape, strict about
      // content*: it strips wrappers and trailing punctuation from a paste that
      // IS a link, and does not scan prose for one. Widening it to search a
      // sentence would mean accepting the first `/j/<code>`-shaped substring in
      // arbitrary text, which is a different and much less careful function
      // than the one whose output goes straight into a URL path.
      //
      // Whether a first-timer pastes a whole chat line rather than just the
      // link is a real UX question and a real one to put to the fleet pilot —
      // it is NOT something to settle by loosening a parser inside a polish
      // task. Recorded here so the next person finds the boundary rather than
      // rediscovering it as a failing case.
      expect(parseJoinCode('join here https://app.landfalls.ai/j/a1b2c3d4')).toBeUndefined();
    });

    it('refuses a bad paste with `undefined` rather than an exception', () => {
      // A person copying one character too few is the ORDINARY case, not an
      // error condition. It deserves a message; a thrown exception during an
      // incident is a panel that will not open.
      expect(parseJoinCode('')).toBeUndefined();
      expect(parseJoinCode('https://app.landfalls.ai/incidents/123')).toBeUndefined();
      expect(parseJoinCode('not a link')).toBeUndefined();
    });
  });

  describe('step 2 — choosing an attach mode without knowing what a tier is', () => {
    const [view] = buildAttachModeViews([harness()]);

    it('every option says what it DOES and what it COSTS', () => {
      expect(view!.options.length).toBeGreaterThan(0);
      for (const option of view!.options) {
        expect(option.label.length).toBeGreaterThan(0);
        // A summary alone is marketing. FR-033 requires the tradeoffs, and an
        // empty list is how a picker quietly becomes marketing.
        expect(option.summary.length).toBeGreaterThan(0);
        expect(option.tradeoffs.length).toBeGreaterThan(0);
        for (const tradeoff of option.tradeoffs) {
          expect(tradeoff.length).toBeGreaterThan(0);
          expect(tradeoff).not.toMatch(DEFERS_TO_DOCUMENTATION);
        }
        expect(option.summary).not.toMatch(DEFERS_TO_DOCUMENTATION);
      }
    });

    it('marks one option as recommended, so a first-timer has a default', () => {
      // Three cards with equal weight and no recommendation is a decision
      // handed to somebody with no basis for making it, thirty seconds into
      // their first incident.
      expect(view!.options.filter((o) => o.recommended)).toHaveLength(1);
      expect(view!.options.find((o) => o.recommended)?.tier).toBe('full');
    });

    it('states the Minimum tier in terms of what the agent can actually do', () => {
      // Not "reduced functionality" — a NUMBER, and which mode it applies to,
      // because "the Minimum tier can help with vetting" is true in one mode
      // and false in the other.
      const minimum = view!.options.find((o) => o.tier === 'minimum');
      const text = [minimum!.summary, ...minimum!.tradeoffs].join(' ');
      expect(text).toContain(String(MINIMUM_TIER_SURFACE.directToolCount));
      expect(text).toContain(String(MINIMUM_TIER_SURFACE.bridgeToolCount));
    });

    it('explains an UNAVAILABLE tier rather than hiding it', () => {
      // Hiding turns "your Codex hooks are switched off" into "Landfall does
      // not support Codex" — a conclusion a first-timer cannot recover from,
      // because there is nothing on screen to disagree with.
      const [limited] = buildAttachModeViews([
        harness({
          bestTier: 'minimum',
          tiers: [
            { tier: 'full', available: false, reason: 'no ACP adapter found for this harness', caveats: [] },
            { tier: 'default', available: false, reason: 'hooks are disabled in ~/.codex/config.toml', caveats: [] },
            { tier: 'minimum', available: true, caveats: [] },
          ],
        } as Partial<DiscoveredHarness>),
      ]);
      const unavailable = limited!.options.filter((o) => !o.selectable);
      expect(unavailable.length).toBe(2);
      for (const option of unavailable) {
        expect(option.unavailableReason).toBeTruthy();
        expect(option.unavailableReason).not.toMatch(DEFERS_TO_DOCUMENTATION);
      }
    });

    it('reaches ONE honest sentence when nothing is selectable, not three dead cards', () => {
      const [none] = buildAttachModeViews([
        harness({
          installed: false,
          bestTier: undefined,
          tiers: [
            { tier: 'full', available: false, reason: 'not installed', caveats: [] },
            { tier: 'default', available: false, reason: 'not installed', caveats: [] },
            { tier: 'minimum', available: false, reason: 'not installed', caveats: [] },
          ],
        } as Partial<DiscoveredHarness>),
      ]);
      expect(none!.noOptionsReason).toBeTruthy();
      expect(none!.noOptionsReason).toContain('Claude Code');
    });

    it('surfaces the allow-rule precondition BEFORE the choice, naming the file', () => {
      // T173: the investigator's own allow-rules auto-approve before the
      // guardrail is consulted. Landfall does not edit them (FR-036), so the
      // only thing that keeps this from being a silent fail-open is saying so
      // here, where they can act on it.
      const [shadowed] = buildAttachModeViews([
        harness({
          allowRules: {
            shadowed: true,
            message:
              'Your ~/.claude/settings.json allows Bash(kubectl:*) without asking, so Landfall will not see those calls.',
          },
        } as Partial<DiscoveredHarness>),
      ]);
      expect(shadowed!.preconditions).toHaveLength(1);
      expect(shadowed!.preconditions[0]).toContain('settings.json');
    });
  });

  describe('step 3 — reading the room', () => {
    it('presents the brief in a fixed order with human labels', () => {
      // "Established / Ruled out / Open decisions / Working theories" is
      // readable by somebody who has never seen the product. `disproved` and
      // `workingTheory` are not.
      expect(BRIEF_SECTION_ORDER).toEqual(['established', 'disproved', 'open', 'workingTheory']);
      for (const key of BRIEF_SECTION_ORDER) {
        expect(BRIEF_SECTION_LABELS[key].length).toBeGreaterThan(0);
        expect(BRIEF_SECTION_LABELS[key]).not.toBe(key);
      }
    });

    it('marks working theories as the ONLY cautionary section', () => {
      // An unconfirmed guess must not read like a fact on a screen somebody is
      // scanning under time pressure — which is the whole reason a first-timer
      // can trust the top of the list without being taught to.
      expect(BRIEF_SECTION_TONES.workingTheory).toBe('warning');
      expect(BRIEF_SECTION_TONES.established).toBe('success');
      const cautionary = BRIEF_SECTION_ORDER.filter((k) => BRIEF_SECTION_TONES[k] === 'warning');
      expect(cautionary).toEqual(['workingTheory']);
    });
  });

  describe('step 4 — knowing whether anything is guarding the agent', () => {
    it('states the permanent limit in EVERY state, including the reassuring one', () => {
      // Shown only on failure, it would read as an error message. It is a
      // structural property of a guardrail living in a process the investigator
      // may quit, and a first-timer who is never told forms the stronger belief
      // by default.
      for (const state of ['active', 'stale', 'inactive'] as const) {
        const view = buildGuardrailView({ guardrail: { state }, enforcement: 'blocking' });
        expect(view.limit).toBe(GUARDRAIL_LIMIT);
        expect(view.detail.length).toBeGreaterThan(0);
        expect(view.detail).not.toMatch(DEFERS_TO_DOCUMENTATION);
      }
    });

    it('never lets `stale` read as a flavour of `active`', () => {
      // Enforcement is stated on BOTH sides, because it is the other, orthogonal
      // fact — holding it constant is the only way this assertion is about
      // staleness rather than about enforcement.
      expect(
        buildGuardrailView({ guardrail: { state: 'stale', enforcement: 'blocking' } }).tone,
      ).toBe('warning');
      expect(
        buildGuardrailView({ guardrail: { state: 'active', enforcement: 'blocking' } }).tone,
      ).toBe('success');
    });

    it('is NOT green for a fresh rule set whose enforcement was never measured', () => {
      // ⚠️ THIS USED TO RENDER GREEN, AND THAT WAS THE LIE. The default was
      // `blocking`, so any caller that did not state enforcement — which was
      // every caller, `App.tsx` included — got "Guardrails active: actions your
      // organization prohibits during an incident are refused before they run"
      // on a session with no pre-execution hook registered at all. An unmeasured
      // capability is an absent one.
      const unmeasured = buildGuardrailView({ guardrail: { state: 'active' } });
      expect(unmeasured.enforcement).toBe('advisory');
      expect(unmeasured.tone).toBe('warning');
      expect(unmeasured.label).toBe('Guardrails recording only');
    });

    it('says plainly that nothing is checking, when nothing is', () => {
      // Silence read as reassurance is the failure mode. An absent daemon is
      // reported as inactive-with-a-reason, never as "unknown".
      const gone = buildGuardrailView({ guardrail: { state: 'active' }, daemonAbsent: true });
      expect(gone.state).toBe('inactive');
      expect(gone.detail).toMatch(/not running|nothing is checking/i);
    });

    it('does not let "guardrails active" imply blocking on an advisory session', () => {
      // The sentence that makes somebody stop watching. T174 keeps the two
      // facts side by side; a first-timer has no way to know they are separate.
      const advisory = buildGuardrailView({
        guardrail: { state: 'active' },
        enforcement: 'advisory',
      });
      expect(advisory.enforcement).toBe('advisory');
      expect(advisory.enforcementDetail?.length ?? 0).toBeGreaterThan(0);
    });
  });

  it('no step of the walk defers the investigator to documentation', () => {
    // The criterion, asserted over every string the walk actually renders,
    // rather than screen by screen — a new screen added later is covered by
    // whichever describe block builds it, and this is the backstop that fails
    // if one of them stops being built.
    const [view] = buildAttachModeViews([harness()]);
    const walk = [
      ...view!.options.flatMap((o) => [o.summary, ...o.tradeoffs, o.unavailableReason ?? '']),
      ...view!.preconditions,
      ...Object.values(BRIEF_SECTION_LABELS),
      ...(['active', 'stale', 'inactive'] as const).flatMap((state) => {
        const g = buildGuardrailView({ guardrail: { state } });
        return [g.label, g.detail, g.limit, g.enforcementDetail ?? ''];
      }),
    ].filter(Boolean);

    expect(walk.length).toBeGreaterThan(10);
    for (const sentence of walk) expect(sentence).not.toMatch(DEFERS_TO_DOCUMENTATION);
  });
});
