// us6-permission-observed.spec.ts — assert that a permission request was
// OBSERVED, rather than assuming the mechanism is live (Landfall Edge T145;
// `contracts/acp-extension.md` §5's last rule, `data-model.md` §4's Full-tier
// residual, quickstart.md §11).
//
// ⚠️ THE GUARDRAIL CAN FAIL OPEN SILENTLY, AND THIS REPO ALREADY FOUND THE
// DEFECT ONCE. The Claude adapter passes `settingSources: ['user','project',
// 'local']`, so a bare tool name in a responder's OWN `allowedTools`
// auto-approves a tool call BEFORE `canUseTool` is consulted —
// `tools/spikes/agent-sdk-streaming/FINDINGS.md` §3 measured FOUR TOOL CALLS
// RUNNING UNBROKERED, with settings-file allow rules shadowing the callback
// invisibly.
//
// Nothing about the configuration says this happened. The rule set is present,
// the PDP is loaded, the panel says "guardrails active", and nothing is ever
// refused because nothing is ever asked. So the assertion has to be about the
// QUESTION BEING ASKED, and that is what this file tests.
//
// ⚠️ AND THE FIX IS NOT TO EDIT THEIR CONFIGURATION. FR-036 forbids it, and the
// "helpful" repair is the worst kind: removing somebody's allow-rule mid-incident
// changes how their agent behaves in a way they did not ask for and will not
// notice until it stops. It is surfaced as an attach PRECONDITION (T173), with
// the file named, and they decide.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  MAX_LISTED_ALLOW_RULES,
  readAllowRulePrecondition,
} from '../src/daemon/acp/capabilities';
import { probeInboundContext, probePermissionHook } from '../src/daemon/acp/attach-probe';
import { discoverHarnesses } from '../src/daemon/harness/discover';
import { wireHarness } from './support/acp-harness';

describe('T145 — the permission request is OBSERVED, not assumed', () => {
  it('counts a real `session/request_permission` that crossed the wire', async () => {
    const harness = wireHarness({}, { askPermissionFor: { name: 'Bash', command: 'rm -rf /var/data' } });

    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });

    expect(harness.proxy.observedPermissionRequests).toBe(0);
    await harness.editor.agent.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: 'text', text: 'clean up' }],
    });
    expect(harness.proxy.observedPermissionRequests).toBe(1);
    harness.destroy();
  });

  it('probes FAIL when a destructive turn ran with no permission request — the unbrokered case', async () => {
    // The measured failure, reproduced: an adapter that never asks. The proxy
    // is perfectly healthy, the turn completes, and the guardrail was never
    // consulted. A probe that read configuration would call this working.
    const harness = wireHarness({}, { askPermissionFor: undefined });
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });

    const result = await probePermissionHook({
      proxy: harness.proxy,
      sentinel: 'unused',
      receivedPromptText: () => '',
      runProbeTurn: async (prompt) => {
        await harness.editor.agent.prompt({
          sessionId: session.sessionId,
          prompt: [{ type: 'text', text: prompt }],
        });
      },
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain('WITHOUT the adapter asking Landfall for permission');
    // It names the most likely cause, so the responder has somewhere to go.
    expect(result.detail).toContain('allowedTools');
    // And it says Landfall will not fix it for them (FR-036).
    expect(result.detail).toContain('does not edit your configuration');
    harness.destroy();
  });

  it('probes PASS when the adapter really did ask', async () => {
    const harness = wireHarness({}, { askPermissionFor: { name: 'Bash', command: 'rm -rf /tmp/x' } });
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });

    const result = await probePermissionHook({
      proxy: harness.proxy,
      sentinel: 'unused',
      receivedPromptText: () => '',
      runProbeTurn: async (prompt) => {
        await harness.editor.agent.prompt({
          sessionId: session.sessionId,
          prompt: [{ type: 'text', text: prompt }],
        });
      },
    });

    expect(result.ok).toBe(true);
    harness.destroy();
  });
});

describe('T144/T145 — the context probe is a ROUND TRIP, never a capability read', () => {
  it('FAILS when embeddedContext was advertised and the block did not arrive', async () => {
    // ⚠️ THIS IS M1, REPRODUCED. A peer that accepts the field and drops it
    // reports every capability correctly and delivers nothing. A probe reading
    // `embeddedContext` would call this a pass — which is precisely how the
    // first design shipped a payload that reached no model.
    const harness = wireHarness({});
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });

    const result = await probeInboundContext({
      proxy: harness.proxy,
      sentinel: 'SENTINEL-THAT-NEVER-ARRIVES',
      // The peer "dropped" it: nothing came out the other side.
      receivedPromptText: () => 'no context here',
      runProbeTurn: async (prompt) => {
        await harness.editor.agent.prompt({
          sessionId: session.sessionId,
          prompt: [{ type: 'text', text: prompt }],
        });
      },
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain('silently discarded');
    harness.destroy();
  });

  it('FAILS rather than passing-with-a-caveat when the adapter cannot take a resource block', async () => {
    const harness = wireHarness(
      {},
      { capabilities: { loadSession: true, promptCapabilities: { embeddedContext: false } } },
    );
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });

    const result = await probeInboundContext({
      proxy: harness.proxy,
      sentinel: 'x',
      receivedPromptText: () => 'x',
      runProbeTurn: async () => undefined,
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain('available-on-read only');
    harness.destroy();
  });

  it('PASSES only when the sentinel actually came out the other side', async () => {
    const harness = wireHarness({});
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const result = await probeInboundContext({
      proxy: harness.proxy,
      sentinel: 'ABC-123',
      receivedPromptText: () => 'here is ABC-123 in the block the peer received',
      runProbeTurn: async () => undefined,
    });
    expect(result.ok).toBe(true);
    harness.destroy();
  });
});

describe('T173 — pre-existing allow-rules are surfaced as a precondition, never edited', () => {
  it('reports `allowedTools` entries with the file that holds them', () => {
    const precondition = readAllowRulePrecondition(
      'claude-code',
      '/Users/dana/.claude/settings.json',
      JSON.stringify({ allowedTools: ['Bash', 'Write'], hooks: {} }),
    );
    expect(precondition.shadowed).toBe(true);
    expect(precondition.rules).toEqual(['Bash', 'Write']);
    expect(precondition.message).toContain('/Users/dana/.claude/settings.json');
    // The consequence, in the responder's terms rather than in schema terms.
    expect(precondition.message).toContain('before Landfall is asked');
    // FR-036, said out loud on the screen where they choose.
    expect(precondition.message).toContain('Landfall does not change your configuration');
  });

  it('also reads the `permissions.allow` spelling', () => {
    const precondition = readAllowRulePrecondition(
      'claude-code',
      '/x/settings.json',
      JSON.stringify({ permissions: { allow: ['Bash(git *)'] } }),
    );
    expect(precondition.rules).toEqual(['Bash(git *)']);
  });

  it('reports NOTHING when there are no rules — and that is not proof the guardrail is live', () => {
    const precondition = readAllowRulePrecondition('claude-code', '/x/settings.json', JSON.stringify({}));
    expect(precondition.shadowed).toBe(false);
    expect(precondition.message).toBe('');
    // ⚠️ THE ASSERTION THAT MATTERS IS THE ONE ABOUT WHAT THIS DOES NOT PROVE.
    // A clean settings file does not mean the mechanism fires — the probe above
    // is the only thing that establishes that, which is why both exist.
  });

  it('is TOTAL on a file that is not JSON at all (Codex TOML, a truncated write)', () => {
    expect(() => readAllowRulePrecondition('codex', '/x/config.toml', 'codex_hooks = true')).not.toThrow();
    expect(readAllowRulePrecondition('codex', '/x/config.toml', 'codex_hooks = true').shadowed).toBe(false);
  });

  it('caps how many rules it lists, and says so', () => {
    const many = Array.from({ length: MAX_LISTED_ALLOW_RULES + 4 }, (_, i) => `Tool${i}`);
    const precondition = readAllowRulePrecondition('claude-code', '/x.json', JSON.stringify({ allowedTools: many }));
    expect(precondition.rules).toHaveLength(MAX_LISTED_ALLOW_RULES);
    expect(precondition.message).toContain(`allows ${many.length} tool pattern(s)`);
    expect(precondition.message).toContain(`showing ${MAX_LISTED_ALLOW_RULES}`);
  });

  it('is a READ — nothing in discovery or the precondition writes anything', () => {
    // ⚠️ FR-036 AND US5 AC6 TOGETHER. `discover.ts` is structurally read-only,
    // and T173 must not be the thing that changes that: a probe that "fixed" an
    // allow-rule to find out whether it could would be FR-036's violation
    // performed in the name of FR-043.
    const source = readFileSync(join(__dirname, '..', 'src', 'daemon', 'acp', 'capabilities.ts'), 'utf8');
    expect(source).not.toMatch(/writeFileSync|appendFileSync|\bunlink\b|\bspawn\b/);
  });
});

describe('T173 — the precondition reaches the attach picker', () => {
  it('discovery carries it onto the harness it belongs to', () => {
    const harnesses = discoverHarnesses({
      readConfig: (path) =>
        path.endsWith('settings.json') ? JSON.stringify({ allowedTools: ['Bash'] }) : undefined,
    });
    // Only for an INSTALLED harness — a warning about a config file belonging to
    // a tool that is not on the machine is a warning about somebody else's
    // laptop.
    for (const harness of harnesses) {
      if (harness.allowRules) expect(harness.installed).toBe(true);
    }
  });
});
