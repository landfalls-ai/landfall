// discover.ts — FR-043 / US5 AS2: what AI harnesses are on this machine, which
// of them Landfall can instrument, and at what fidelity (Landfall Edge T129).
//
// ⚠️ THE REPORTED TIER IS A MEASURED FACT, NOT A GUESS, AND THAT IS THE WHOLE
// POINT OF THIS FILE. FR-043 asks for "at what fidelity"; a discovery that
// answered "Full" for every harness with an ACP adapter would be telling an
// investigator they will get automatic capture and mid-turn interruption from a
// harness that advertises neither. T002 probed all five adapters LIVE and the
// answer is not uniform — `embeddedContext` is FALSE on Cursor, and
// `_meta.steering.supported` is true on Claude and Codex ONLY. Those measurements
// are carried here as DATA (`ACP_CAPABILITIES`), with their probe pins beside
// them, so the fidelity this reports is the fidelity T002 measured rather than
// the fidelity the tier's name suggests.
//
// ⚠️ THREE TIERS, THREE DIFFERENT MECHANISMS, AND THEY ARE NOT A LADDER OF ONE
// THING. Minimum is `landfall-cli`'s stdio MCP server, UNMODIFIED (FR-032) —
// Edge neither writes it nor owns it. Default is a capture hook Edge registers
// in the harness's own config (journaled, marked, reversible — FR-044/045). Full
// is an ACP session Edge proxies, which writes nothing to disk at all. A harness
// can therefore be available at Minimum and unavailable at Default (VS Code has
// no post-execution hook), or available at Full and unavailable at Minimum
// (Gemini CLI and Copilot are not in the CLI's harness registry). Collapsing
// them into one number would be wrong for four of the eight rows below.
//
// ── TESTABILITY SEAMS, PORTED ─────────────────────────────────────────────
//
// From `external/landfall-cli/internal/install/platform.go:80-91`, and ported
// for the reason that file states: every probe RE-READS the environment on each
// call rather than caching at module load, and `LANDFALL_TEST_APP_ROOT` replaces
// the hardcoded `/Applications` root. `/Applications` is a fixed OS location
// with no per-user env var of its own — unlike HOME-relative paths, which a test
// already redirects — so without that seam the SC-010 harness could not run
// against a sandboxed root at all, and T118 says it must.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { CAPTURE_HOSTS, type CaptureHost } from '../capture/classify';
import { readCodexHooksFlag } from '../capture/hooks';
import { bundledAdapterEntry, pinFor } from '../acp/adapters';
import { managedCliPath } from './managed-paths';
import { readAllowRulePrecondition, type AllowRulePrecondition } from '../acp/capabilities';
import { defaultTierEnforcement } from '../guardrails/hook-gate';
import type { GuardrailEnforcement } from '../guardrails/pdp';

// ---------------------------------------------------------------------------
// Platform probes — ported seams, re-read per call
// ---------------------------------------------------------------------------

/** The current user's home directory, re-read per call. `HOME` first so a test
 * sandbox redirects every HOME-relative probe with one variable. */
export function homeDir(): string {
  return process.env.HOME || homedir();
}

/**
 * Does `bin` resolve on the current PATH?
 *
 * Answered by reading `$PATH` rather than by shelling out to `which`. The CLI
 * uses `exec.LookPath` for the same reason its own comment gives: the subprocess
 * in the original Node implementation was an artifact of not having a lookup
 * primitive, not a behaviour anything depends on — and spawning a process per
 * probe, eight times, on a daemon that starts at login, is a cost for nothing.
 */
export function isOnPath(bin: string): boolean {
  const path = process.env.PATH ?? '';
  if (path === '') return false;
  return path
    .split(':')
    .filter((dir) => dir !== '')
    .some((dir) => existsSync(join(dir, bin)));
}

export function pathExists(candidate: string): boolean {
  return existsSync(candidate);
}

/**
 * App-bundle paths to probe for a GUI app.
 *
 * `LANDFALL_TEST_APP_ROOT`, when set, replaces `/Applications`. Never set
 * outside a test process — see this file's header.
 */
export function appBundleCandidates(macAppName: string): string[] {
  const root = process.env.LANDFALL_TEST_APP_ROOT || '/Applications';
  return [join(root, `${macAppName}.app`)];
}

// ---------------------------------------------------------------------------
// T002's measured ACP capability matrix, as data
// ---------------------------------------------------------------------------

/** The three fields T002 probed against a RUNNING adapter, per `research.md` R2.
 * Documentation was explicitly not accepted as evidence for any of them. */
export interface AcpCapabilities {
  /** The adapter version T002 actually probed. On the record so a later reader
   * can tell a measurement from an assumption. */
  probedPin: string;
  /** `agentCapabilities.promptCapabilities.embeddedContext` — gates the entire
   * inbound context channel. FALSE on Cursor. */
  embeddedContext: boolean;
  /** `_meta.steering.supported` — the preferred mid-turn interrupt. True on
   * Claude and Codex only. */
  steering: boolean;
  /** `agentCapabilities.loadSession` — same-machine handoff. True on all five. */
  loadSession: boolean;
}

export const ACP_CAPABILITIES: Readonly<Record<string, AcpCapabilities>> = {
  'claude-code': { probedPin: '0.70.0', embeddedContext: true, steering: true, loadSession: true },
  codex: { probedPin: '1.7.0', embeddedContext: true, steering: true, loadSession: true },
  cursor: { probedPin: '2026.08.11', embeddedContext: false, steering: false, loadSession: true },
  'gemini-cli': { probedPin: '0.57.0', embeddedContext: true, steering: false, loadSession: true },
  copilot: { probedPin: '1.0.82', embeddedContext: true, steering: false, loadSession: true },
};

// ---------------------------------------------------------------------------
// The harness registry
// ---------------------------------------------------------------------------

export type TierId = 'full' | 'default' | 'minimum';

/** Highest fidelity first — the order `bestTier` resolves in, and the order the
 * picker lists them in. Declared once so those two can never disagree. */
export const TIERS: readonly TierId[] = ['full', 'default', 'minimum'];

interface HarnessDescriptor {
  id: string;
  displayName: string;
  /** Is it installed? Re-read per call, never cached. */
  detect(): boolean;
  /** Where its own configuration lives — reported so an investigator can see
   * what Edge would write to before agreeing to it. */
  configPath(): string;
  /** The capture-hook host id, when this harness has a post-execution hook T003
   * verified. `undefined` means the Default tier is genuinely unavailable here,
   * not merely unbuilt. */
  hookHost?: CaptureHost;
  /** Whether `landfall-cli` registers this harness at all (its six-adapter
   * registry). `false` means no Minimum tier — see the header. */
  inCliRegistry: boolean;
}

/**
 * Every harness Landfall knows how to reason about, in a fixed order.
 *
 * The first six mirror `landfall-cli`'s own registry order so two reports about
 * one machine list things the same way; Gemini CLI and Copilot follow, because
 * they are Full-tier-only and have no Minimum row to align with.
 */
export const HARNESSES: readonly HarnessDescriptor[] = [
  {
    id: 'claude-code',
    displayName: 'Claude Code',
    detect: () => isOnPath('claude'),
    configPath: () => join(homeDir(), '.claude', 'settings.json'),
    hookHost: 'claude-code',
    inCliRegistry: true,
  },
  {
    id: 'cursor',
    displayName: 'Cursor',
    detect: () => appBundleCandidates('Cursor').some(pathExists) || pathExists(join(homeDir(), '.cursor')),
    configPath: () => join(homeDir(), '.cursor', 'mcp.json'),
    hookHost: 'cursor',
    inCliRegistry: true,
  },
  {
    id: 'vscode',
    displayName: 'VS Code',
    detect: () => isOnPath('code') || appBundleCandidates('Visual Studio Code').some(pathExists),
    configPath: () => join(homeDir(), 'Library', 'Application Support', 'Code', 'User', 'mcp.json'),
    inCliRegistry: true,
  },
  {
    id: 'codex',
    displayName: 'Codex CLI',
    detect: () => isOnPath('codex'),
    configPath: () => join(homeDir(), '.codex', 'config.toml'),
    hookHost: 'codex',
    inCliRegistry: true,
  },
  {
    id: 'claude-desktop',
    displayName: 'Claude Desktop',
    detect: () => appBundleCandidates('Claude').some(pathExists),
    configPath: () =>
      join(homeDir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    inCliRegistry: true,
  },
  {
    id: 'windsurf',
    displayName: 'Windsurf',
    detect: () =>
      appBundleCandidates('Windsurf').some(pathExists) || pathExists(join(homeDir(), '.codeium', 'windsurf')),
    configPath: () => join(homeDir(), '.codeium', 'windsurf', 'mcp_config.json'),
    inCliRegistry: true,
  },
  {
    id: 'gemini-cli',
    displayName: 'Gemini CLI',
    detect: () => isOnPath('gemini'),
    configPath: () => join(homeDir(), '.gemini', 'settings.json'),
    inCliRegistry: false,
  },
  {
    id: 'copilot',
    displayName: 'GitHub Copilot CLI',
    detect: () => isOnPath('copilot'),
    configPath: () => join(homeDir(), '.copilot', 'config.json'),
    inCliRegistry: false,
  },
];

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

/** One tier's availability for one harness. */
export interface TierAvailability {
  tier: TierId;
  available: boolean;
  /** Why it is unavailable. Present exactly when `available` is false, because
   * "not available" with no reason is what makes somebody file a bug about a
   * harness that simply has no post-execution hook. */
  reason?: string;
  /**
   * What this tier will and will not do HERE, measured rather than described.
   *
   * Present on an AVAILABLE tier too — this is where "at what fidelity" lives.
   * A Full attach to Cursor is genuinely available and genuinely cannot deliver
   * inbound context, and an investigator who is not told that will read silence
   * as reassurance.
   */
  caveats: string[];
  /**
   * ⚠️ WHETHER A REFUSAL AT THIS TIER ACTUALLY *BLOCKS* (Landfall Edge T174 (2)).
   *
   * NEVER INFERRED FROM THE TIER'S NAME. The Full tier blocks by construction —
   * the proxy holds the `session/request_permission` response open. The Default
   * tier blocks only where the harness's own lifecycle hooks can return a
   * synchronous deny, and is `advisory` everywhere else. Absent on the Minimum
   * tier, which has no guardrail path at all: Edge neither writes nor owns it
   * (FR-032), so reporting an enforcement for it would be a claim about the
   * CLI's behaviour that Landfall Edge is not entitled to make.
   */
  guardrailEnforcement?: GuardrailEnforcement;
}

export interface DiscoveredHarness {
  id: string;
  displayName: string;
  installed: boolean;
  configPath: string;
  tiers: TierAvailability[];
  /** The highest available tier, or `undefined` when none is. */
  bestTier?: TierId;
  /** Measured ACP capabilities, when this harness has an adapter T002 probed. */
  acp?: AcpCapabilities;
  /**
   * ⚠️ PRE-EXISTING ALLOW-RULES, SURFACED AS AN ATTACH *PRECONDITION* RATHER
   * THAN EDITED (Landfall Edge T173).
   *
   * `acp-extension.md` §5's last rule: the Claude adapter passes
   * `settingSources: ['user','project','local']`, so a responder's own
   * `allowedTools` entries auto-approve a tool call BEFORE `canUseTool` is
   * consulted — `tools/spikes/agent-sdk-streaming/FINDINGS.md` §3 measured four
   * tool calls running unbrokered. That makes the guardrail fail OPEN, SILENTLY.
   *
   * FR-036 forbids Landfall altering the investigator's configuration, so the
   * fix is not to remove the rule: it is to say so, here, before they attach.
   * Absent when nothing was found or the file could not be parsed — and
   * `shadowed: false` is NOT proof the mechanism is live, which is exactly why
   * T145 asserts a permission request was OBSERVED rather than trusting this
   * static read.
   */
  allowRules?: AllowRulePrecondition;
}

export interface DiscoverOptions {
  /** Read a harness's own config file. Injected so a test can drive Codex's
   * feature flag without a real `~/.codex/config.toml`; production reads disk. */
  readConfig?: (path: string) => string | undefined;
  /** Where Edge's one-click install places the CLI (`cli-install.ts`'s
   * `managedCliPath()`), accepted as "installed" beside PATH (self-install
   * §3). Defaults to the real managed path. */
  managedCliPath?: string;
}

function readFileOrUndefined(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Probe this machine.
 *
 * ⚠️ READ-ONLY, AND STRUCTURALLY SO: nothing here writes a file, spawns a
 * process, or opens a socket. Discovery runs at daemon start — before any
 * incident, before any consent — and a probe that wrote to a harness's config to
 * find out whether it could would be FR-036's violation performed in the name of
 * FR-043. It is also half of why US5 AC6 holds: a discovery pass cannot break a
 * harness it never touches.
 */
export function discoverHarnesses(options: DiscoverOptions = {}): DiscoveredHarness[] {
  const readConfig = options.readConfig ?? readFileOrUndefined;
  // Self-install §3: the CLI counts as installed on PATH or at Edge's managed
  // path. Only the second case carries the PATH caveat (`minimumTier`).
  const cliOnPath = isOnPath('landfall');
  const cliManaged = !cliOnPath && existsSync(options.managedCliPath ?? managedCliPath());
  const cli: CliPresence = cliOnPath ? 'on-path' : cliManaged ? 'managed' : 'absent';

  return HARNESSES.map((descriptor) => {
    const installed = descriptor.detect();
    const configPath = descriptor.configPath();
    const acp = ACP_CAPABILITIES[descriptor.id];

    const tiers: TierAvailability[] = [
      fullTier(descriptor, installed, acp),
      defaultTier(descriptor, installed, configPath, readConfig),
      minimumTier(descriptor, installed, cli),
    ];

    const best = TIERS.find((tier) => tiers.find((t) => t.tier === tier)?.available);

    // T173. Read from the SAME injected `readConfig` every other probe uses, so
    // the SC-010 harness and the specs drive it against a sandboxed root without
    // a second seam. Only for a harness that is actually installed: reporting
    // allow-rules from a config file belonging to a tool that is not there would
    // be a warning about a machine the investigator does not have.
    const allowRules = installed
      ? readAllowRulePrecondition(descriptor.id, configPath, readConfig(configPath))
      : undefined;

    return {
      id: descriptor.id,
      displayName: descriptor.displayName,
      installed,
      configPath,
      tiers,
      ...(best ? { bestTier: best } : {}),
      ...(acp ? { acp } : {}),
      ...(allowRules?.shadowed ? { allowRules } : {}),
    };
  });
}


function fullTier(
  descriptor: HarnessDescriptor,
  installed: boolean,
  acp: AcpCapabilities | undefined,
): TierAvailability {
  if (!acp) {
    return {
      tier: 'full',
      available: false,
      reason: `${descriptor.displayName} ships no ACP adapter, so there is no session for Landfall to run the agent through`,
      caveats: [],
    };
  }
  if (!installed) {
    return { tier: 'full', available: false, reason: `${descriptor.displayName} is not installed`, caveats: [] };
  }
  // The two npm adapters ship inside the bundle (T083; `acp/adapters.ts`'s
  // header), so a packaged install needs nothing on PATH for them. A source
  // checkout that never ran `build/vendor-adapters.mjs` falls back to `npx`,
  // and without that either there is no Full tier; the honest place to say so
  // is here rather than as a spawn failure on the first session.
  const pin = pinFor(descriptor.id);
  if (pin?.launch && !bundledAdapterEntry(descriptor.id) && !isOnPath('npx')) {
    return {
      tier: 'full',
      available: false,
      reason: `${descriptor.displayName}'s ACP adapter is not in this build and npx is not on your PATH`,
      caveats: [],
    };
  }
  return {
    tier: 'full',
    available: true,
    caveats: fidelityCaveats(descriptor, acp),
    // ⚠️ `blocking` BY CONSTRUCTION, NOT BY MEASUREMENT (T174 (2)). The proxy
    // holds the `session/request_permission` response open, so a refusal at this
    // tier is a refusal whatever the harness's hook subsystem does or does not
    // support. That is the honest difference from the row below.
    guardrailEnforcement: 'blocking',
  };
}

/**
 * The measured consequences of T002's matrix, stated as what the investigator
 * loses rather than as a field name.
 *
 * `embeddedContext: false` is not "a capability is missing" — it is "updates
 * from your teammates will not reach your agent's turn, at all, on this
 * harness", which is most of what the Full tier is FOR. Saying it in schema
 * terms would be technically complete and practically useless.
 */
function fidelityCaveats(descriptor: HarnessDescriptor, acp: AcpCapabilities): string[] {
  const caveats: string[] = [
    `You work in Landfall's interface rather than ${descriptor.displayName}'s own — that is the cost of this tier.`,
  ];
  if (!acp.embeddedContext) {
    caveats.push(
      `${descriptor.displayName}'s adapter (${acp.probedPin}) does not accept embedded context, so room updates ` +
        'cannot be delivered into your agent\'s turn — they resolve to available-on-read only.',
    );
  }
  if (!acp.steering) {
    caveats.push(
      `${descriptor.displayName}'s adapter (${acp.probedPin}) does not support steering, so an urgent update waits ` +
        'for the next turn boundary rather than interrupting the current one.',
    );
  }
  if (!acp.loadSession) {
    caveats.push(`${descriptor.displayName}'s adapter (${acp.probedPin}) cannot resume a session on the same machine.`);
  }
  return caveats;
}

function defaultTier(
  descriptor: HarnessDescriptor,
  installed: boolean,
  configPath: string,
  readConfig: (path: string) => string | undefined,
): TierAvailability {
  if (!descriptor.hookHost) {
    return {
      tier: 'default',
      available: false,
      reason:
        `${descriptor.displayName} has no post-execution hook Landfall can observe (T003 checked the shipped ` +
        'binary, not its documentation), so there is nothing for automatic capture to hang on',
      caveats: [],
    };
  }
  if (!installed) {
    return { tier: 'default', available: false, reason: `${descriptor.displayName} is not installed`, caveats: [] };
  }

  // T174 (2): MEASURED PER HOST, never inferred from the tier. A harness whose
  // hooks cannot return a synchronous deny gets warn/notify/record and must not
  // be presented as enforcing.
  const enforcement = defaultTierEnforcement(descriptor.hookHost);
  const caveats = [
    // ⚠️ IT NAMES BOTH ENTRIES, BECAUSE ATTACHING WRITES BOTH. This sentence is
    // the investigator's consent to a change in their own configuration
    // (FR-036/FR-044), and consent to "a capture hook" is not consent to a
    // pre-execution hook that can refuse their agent's tool calls — even though
    // that is the one they are attaching for.
    enforcement === 'blocking'
      ? `Landfall registers two hooks in ${configPath}: one that records what your agent did, and one that runs ` +
        'BEFORE a tool call so a guardrail can refuse it. Both entries are marked, journaled and removed exactly ' +
        'on detach; nothing else in that file is touched.'
      : `Landfall registers a capture hook in ${configPath}. The entry is marked, journaled and removed exactly on ` +
        'uninstall; nothing else in that file is touched.',
    `You keep ${descriptor.displayName}'s own interface.`,
    enforcement === 'blocking'
      ? `${descriptor.displayName}'s pre-execution hook can refuse a tool call, so guardrails at this tier really ` +
        'do block — once you attach. Until then nothing is registered and nothing is checked.'
      : `${descriptor.displayName}'s hooks cannot refuse a tool call, so guardrails at this tier RECORD AND WARN ` +
        'but do not stop anything. Attach at the Full tier for a refusal that holds.',
  ];

  // ⚠️ CODEX'S HOOKS ARE FEATURE-FLAGGED OFF BY DEFAULT, AND A DISCOVERY THAT
  // DID NOT SAY SO WOULD BE REPORTING A FIDELITY THE MACHINE CANNOT DELIVER.
  // T003 measured it: the hook exists and carries the tool result, but the whole
  // subsystem is gated behind `codex_hooks = true`. Registering into a file the
  // host is configured to ignore succeeds, journals cleanly, and captures
  // nothing — forever, silently. That is exactly the class of failure FR-012
  // exists to prevent, so it is reported at DISCOVERY time rather than
  // discovered during an incident.
  if (descriptor.hookHost === 'codex') {
    const readiness = readCodexHooksFlag(readConfig(configPath));
    if (!readiness.ready) {
      return {
        tier: 'default',
        available: false,
        reason: readiness.detail,
        caveats: [
          'Set `codex_hooks = true` in ~/.codex/config.toml and re-run discovery. Landfall does not set it for ' +
            'you: that is a change to your own configuration, and every change Landfall writes has to be one it ' +
            'can reverse exactly.',
        ],
      };
    }
  }

  return { tier: 'default', available: true, caveats, guardrailEnforcement: enforcement };
}

type CliPresence = 'on-path' | 'managed' | 'absent';

/** The one-line note the sheet shows while the CLI writes a bare `landfall`
 * into the harness's registration (`cli-install.ts`'s header, point 2). */
export const MANAGED_CLI_PATH_CAVEAT =
  'the landfall CLI is installed by Landfall Edge; add ~/Library/Application Support/ai.landfalls.edge/bin to your PATH so your harness can run it';

function minimumTier(
  descriptor: HarnessDescriptor,
  installed: boolean,
  cli: CliPresence,
): TierAvailability {
  if (!descriptor.inCliRegistry) {
    return {
      tier: 'minimum',
      available: false,
      reason: `the landfall CLI does not register ${descriptor.displayName}`,
      caveats: [],
    };
  }
  if (!installed) {
    return { tier: 'minimum', available: false, reason: `${descriptor.displayName} is not installed`, caveats: [] };
  }
  if (cli === 'absent') {
    return {
      tier: 'minimum',
      available: false,
      reason: 'the landfall CLI is not on your PATH (`brew install landfalls-ai/landfall/landfall`)',
      caveats: [],
    };
  }
  return {
    tier: 'minimum',
    available: true,
    caveats: [
      ...(cli === 'managed' ? [MANAGED_CLI_PATH_CAVEAT] : []),
      // ⚠️ EDGE DOES NOT OWN THIS TIER AND MUST NOT CLAIM TO. FR-032: the
      // Minimum tier is the CLI's existing stdio-MCP server, unmodified. Edge
      // can put the CLI binary on the machine (self-install §3) and removes
      // only that copy with itself; the registration is the CLI's own, which
      // is precisely why the uninstaller reports it `left-in-place`.
      'This tier is the landfall CLI, unchanged. Landfall Edge does not modify its registration.',
      'Your agent pulls context when it chooses to; nothing is captured automatically.',
    ],
  };
}

/**
 * The `harnesses` read verb's payload (`daemon/ipc/read-verbs.ts`).
 *
 * A thin wrapper rather than the panel calling `discoverHarnesses` itself: the
 * panel runs in a renderer with no filesystem access by design, and every probe
 * above reads disk. Keeping the probe in the daemon is what keeps the preload
 * bridge narrow.
 */
export function harnessesForPanel(options: DiscoverOptions = {}): DiscoveredHarness[] {
  return discoverHarnesses(options);
}

// ---------------------------------------------------------------------------
// Attach HOSTS (feature 20260905-104436-buzz-acp-integration, T034)
// ---------------------------------------------------------------------------

/**
 * A third party that SPAWNS Edge — the ACP client role — as opposed to a
 * harness Edge instruments.
 *
 * ⚠️ NOT A HARNESS DESCRIPTOR, AND THE DISTINCTION IS THE WHOLE REASON FOR THE
 * TYPE. Buzz Desktop runs `buzz-acp`, which spawns `landfall-edge acp` the way
 * the investigator's editor would; the harness behind Edge is still claude-code,
 * with claude-code's measured capabilities. A ninth `HARNESSES` row would have
 * put Buzz through `fullTier`/`defaultTier`/`minimumTier` and reported tiers for
 * a thing that has none of its own.
 */
export interface AttachHost {
  id: string;
  displayName: string;
  /** Is it here, and does its CLI run? Re-read per call, never cached. */
  detect(): { installed: boolean; reason?: string };
  /** Which tiers a session through this host can attach at. Buzz spawns an ACP
   * agent, so `full` only. */
  tiers: readonly TierId[];
}

export const ATTACH_HOSTS: readonly AttachHost[] = [
  {
    id: 'buzz',
    displayName: 'Buzz Desktop',
    detect: () => {
      // Lazy so `discover.ts` stays importable without spawning anything at
      // module load, and so the probe re-reads the environment per call.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { detectBuzz } = require('./buzz-host') as typeof import('./buzz-host');
      const detection = detectBuzz();
      if (detection.installed) return { installed: true };
      return {
        installed: false,
        reason:
          detection.reason === 'cli-failed'
            ? `Buzz Desktop is installed but its \`buzz\` command did not run (${detection.detail ?? 'unknown error'})`
            : 'Buzz Desktop is not installed (looked for Buzz.app in /Applications)',
      };
    },
    tiers: ['full'],
  },
];

export interface DiscoveredHost {
  id: string;
  displayName: string;
  installed: boolean;
  reason?: string;
  tiers: readonly TierId[];
}

/** Probe every attach host. Read-only, like {@link discoverHarnesses}. */
export function discoverHosts(): DiscoveredHost[] {
  return ATTACH_HOSTS.map((host) => {
    const detection = host.detect();
    return {
      id: host.id,
      displayName: host.displayName,
      installed: detection.installed,
      ...(detection.reason ? { reason: detection.reason } : {}),
      tiers: host.tiers,
    };
  });
}

/** Every hook host that has a capture adapter AND a descriptor here. Asserted by
 * the discovery spec, so a host added to `CAPTURE_HOSTS` without a matching
 * descriptor fails loudly rather than being undiscoverable. */
export function hookHostsCovered(): readonly CaptureHost[] {
  return CAPTURE_HOSTS.filter((host) => HARNESSES.some((h) => h.hookHost === host));
}
