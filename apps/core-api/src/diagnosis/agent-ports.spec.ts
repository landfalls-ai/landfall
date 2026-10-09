// agent-ports.spec.ts — pluggable-core T063 (research.md R14): the CJS
// re-declaration of the agent capability wall must not drift from the ESM
// lib's authoritative `ports.d.mts`.
//
// core-api cannot import the `.d.mts` (moduleResolution: node), so the two
// declarations are kept in step the same way `agent-model-label.spec.ts` keeps
// `ModelProviderConfig` in step: read the `.d.mts` as text and compare names.
// Both directions are asserted — every exported type and every top-level
// member of `AgentPorts`/`AgentContext` named in the `.d.mts` is named here,
// and nothing named here is missing from the `.d.mts` (a member invented on
// the CJS side would be a port the engine never calls).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PORTS_DMTS = join(__dirname, '../../../../libs/diagnosis-agent/src/ports.d.mts');
const AGENT_PORTS_TS = join(__dirname, 'agent-ports.ts');

const dmts = readFileSync(PORTS_DMTS, 'utf8');
const ts = readFileSync(AGENT_PORTS_TS, 'utf8');

/** The body of `export type <name> = { ... };` — the block up to the first `};` at column 0. */
function typeBlock(source: string, name: string): string {
  const m = source.match(new RegExp(`^export type ${name} = \\{\\n([\\s\\S]*?)^\\};`, 'm'));
  if (!m) throw new Error(`no \`export type ${name} = {\` block`);
  return m[1];
}

/** Top-level member names of a type block: exactly two-space indented `name:` / `name?:`. */
function topLevelMembers(block: string): string[] {
  return [...block.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]).sort();
}

function exportedTypeNames(source: string): string[] {
  return [...source.matchAll(/^export type (\w+)\b/gm)].map((m) => m[1]).sort();
}

describe('agent-ports.ts mirrors libs/diagnosis-agent/src/ports.d.mts', () => {
  it('exports exactly the type names the .d.mts exports', () => {
    expect(exportedTypeNames(ts)).toEqual(exportedTypeNames(dmts));
  });

  it.each(['AgentPorts', 'AgentContext'])('%s has exactly the top-level members the .d.mts declares', (name) => {
    expect(topLevelMembers(typeBlock(ts, name))).toEqual(topLevelMembers(typeBlock(dmts, name)));
  });

  it('declares the members the engine actually consumes (the R14 list)', () => {
    // 20260906-204144-data-source-sdk (T034, T036): `metrics`/`logs` — the KIND-based
    // discovery ports `discover_metrics`/`discover_log_groups` call, added to both sides.
    expect(topLevelMembers(typeBlock(dmts, 'AgentPorts'))).toEqual(
      ['data', 'discover', 'finding', 'hypothesis', 'logs', 'metrics', 'narrate', 'orgMemory', 'proposal', 'room', 'widget'].sort(),
    );
    // 2026-09-29: `now`/`openedAt`, the server's clock for the prompt and add_widget's window
    // check (without the date, Beacon wrote widget windows in 2024).
    expect(topLevelMembers(typeBlock(dmts, 'AgentContext'))).toEqual(
      ['entityHint', 'incidentId', 'narrative', 'now', 'openedAt', 'scope', 'tenantId', 'widgetCatalog'].sort(),
    );
  });

  it('keeps the optional members optional on both sides', () => {
    for (const source of [dmts, ts]) {
      const ports = typeBlock(source, 'AgentPorts');
      for (const optional of ['discover', 'narrate', 'room', 'orgMemory', 'metrics', 'logs']) expect(ports).toMatch(new RegExp(`^ {2}${optional}\\?:`, 'm'));
      for (const required of ['data', 'finding', 'hypothesis', 'widget', 'proposal']) expect(ports).toMatch(new RegExp(`^ {2}${required}:`, 'm'));
    }
  });

  it('the engine itself is annotated against the .d.mts (checkJs is what makes those annotations real)', () => {
    const lib = join(__dirname, '../../../../libs/diagnosis-agent');
    for (const file of ['src/tools.mjs', 'src/runner.mjs', 'src/answer.mjs', 'src/scenario.mjs']) {
      expect(readFileSync(join(lib, file), 'utf8')).toContain("import('./ports.d.mts').AgentPorts");
    }
    const tsconfig = JSON.parse(readFileSync(join(lib, 'tsconfig.lib.json'), 'utf8')) as {
      compilerOptions: { allowJs?: boolean; checkJs?: boolean };
      include: string[];
    };
    expect(tsconfig.compilerOptions.allowJs).toBe(true);
    expect(tsconfig.compilerOptions.checkJs).toBe(true);
    expect(tsconfig.include).toContain('src/**/*.mjs');
  });
});
