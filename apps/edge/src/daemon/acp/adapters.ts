// adapters.ts — which adapter Edge spawns, at which version (Landfall Edge
// T150; `contracts/acp-extension.md` §1 "Adapter pinning", spec Appendix A4,
// FR-048).
//
// ⚠️ PIN → TEST → PROMOTE, NEVER LATEST-ALWAYS, AND THE SPEC'S OWN EDGE CASE IS
// WHY. spec.md:224 lists *"an investigator's harness is upgraded mid-incident
// and the attachment breaks"*. An Edge that resolved `latest` from the registry
// on every attach would make that edge case a SCHEDULED event: every adapter
// publish becomes an untested change to the thing sitting between an
// investigator and their agent, arriving during whatever incident happens to be
// running. The registry is read for what EXISTS; this file decides what RUNS.
//
// ⚠️ NEVER FORK, NEVER VENDOR (A4). Adapters are third-party packages Edge
// installs and keeps current. Nothing here copies adapter source, patches it, or
// falls back to a local variant — `us6-contract-prohibited.spec.ts` asserts the
// absence, because "we vendored it just to get past a bug" is a decision that
// only ever gets made under time pressure.
//
// ⚠️ AND ONLY THE `agentclientprotocol` ORG'S PACKAGES. R2 records the trap: the
// ACP docs site still links `zed-industries/codex-acp`, which is ARCHIVED, and
// both `zed-industries` packages are stale. A pin naming that scope would
// install an abandoned adapter that initializes correctly and then diverges
// silently from the harness it fronts.
//
// ⚠️ AN ATTACH FAILURE NAMES THE PIN, NOT THE HARNESS (§1). `harnessId` +
// `adapterVersion` are recorded on the session (T151) precisely so the message
// an investigator sees is "codex adapter 1.7.0 failed to start", which is
// actionable, rather than "Codex failed to start", which sends them to debug
// their harness.

/** The machine-readable registry §1 names. Read for discovery ONLY — never
 * resolved at attach time; see this file's header. */
export const ACP_REGISTRY_URL = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';

/** The npm scope adapters may come from. Anything else is refused. */
export const ADAPTER_SCOPE = '@agentclientprotocol/';

/** One adapter Edge knows how to run, at the version it was TESTED at. */
export interface AdapterPin {
  /** The harness this adapter fronts — matches `harness/discover.ts`'s ids. */
  harnessId: string;
  /** The package, always inside {@link ADAPTER_SCOPE}, or `undefined` for a
   * harness whose ACP adapter is its OWN binary (Cursor's native `agent acp`),
   * which Edge neither installs nor versions. */
  package?: string;
  /** The exact version tested and promoted. Never a range. */
  version: string;
  /** How to start it. `command` is resolved on PATH or from the installed
   * package; `args` are the adapter's own, never Landfall's. */
  command: string;
  args: readonly string[];
}

/**
 * The promoted set.
 *
 * ⚠️ THE VERSIONS ARE T002'S PROBED PINS, AND THEY MATCH `discover.ts`'s
 * `ACP_CAPABILITIES` DELIBERATELY. A capability matrix measured at one version
 * and an adapter spawned at another is a matrix that describes a program nobody
 * is running — the exact failure `discover.ts`'s header exists to prevent one
 * level up. `us6-fallback.spec.ts` asserts the two tables agree, so promoting an
 * adapter without re-probing its capabilities fails a test rather than shipping.
 */
export const ADAPTER_PINS: readonly AdapterPin[] = [
  {
    harnessId: 'claude-code',
    package: '@agentclientprotocol/claude-agent-acp',
    version: '0.70.0',
    command: 'npx',
    args: ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0'],
  },
  {
    harnessId: 'codex',
    package: '@agentclientprotocol/codex-acp',
    version: '1.7.0',
    command: 'npx',
    args: ['--yes', '@agentclientprotocol/codex-acp@1.7.0'],
  },
  {
    // Native: Cursor ships its own ACP mode. No package, so no pin to promote —
    // the version is the harness's, and Edge records what it observed rather
    // than what it chose.
    harnessId: 'cursor',
    version: '2026.08.11',
    command: 'cursor',
    args: ['agent', 'acp'],
  },
  {
    harnessId: 'gemini-cli',
    version: '0.57.0',
    command: 'gemini',
    args: ['--experimental-acp'],
  },
  {
    harnessId: 'copilot',
    version: '1.0.82',
    command: 'copilot',
    args: ['--acp'],
  },
];

export function pinFor(harnessId: string): AdapterPin | undefined {
  return ADAPTER_PINS.find((pin) => pin.harnessId === harnessId);
}

/**
 * Refuse a pin that names a package outside the ACP org.
 *
 * A function rather than a comment because A4 is the kind of rule that gets
 * broken by a well-meaning one-line edit. `us6-contract-prohibited.spec.ts`
 * calls it over the whole table.
 */
export function isPermittedPackage(pin: AdapterPin): boolean {
  return pin.package === undefined || pin.package.startsWith(ADAPTER_SCOPE);
}

/** How an adapter is launched, as data. The spawn itself lives in `proxy.ts`'s
 * composition seam so this module opens no process and can be asserted over
 * without one. */
export interface AdapterLaunch {
  harnessId: string;
  adapterVersion: string;
  command: string;
  args: string[];
}

/**
 * Resolve a launch, or explain why not.
 *
 * ⚠️ A MISSING PIN IS A NAMED REFUSAL, NEVER A GUESS. Spawning "whatever is on
 * PATH called <harness>-acp" would run an unknown program, unpinned, in the
 * middle of the investigator's agent's traffic.
 */
export function launchFor(harnessId: string): AdapterLaunch | { error: string } {
  const pin = pinFor(harnessId);
  if (!pin) {
    return {
      error:
        `Landfall Edge has no tested ACP adapter for ${harnessId}. The Full tier is unavailable for it; ` +
        'Default or Minimum still work.',
    };
  }
  if (!isPermittedPackage(pin)) {
    return { error: `refusing to run an adapter from outside ${ADAPTER_SCOPE} (${pin.package})` };
  }
  return {
    harnessId: pin.harnessId,
    adapterVersion: pin.version,
    command: pin.command,
    args: [...pin.args],
  };
}
