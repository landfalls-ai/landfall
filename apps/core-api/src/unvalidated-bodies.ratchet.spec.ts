// unvalidated-bodies.ratchet.spec.ts — request bodies get a runtime schema.
//
// There is no global ValidationPipe: a body is checked only when its param
// carries `new ZodValidationPipe(Schema)` (common/zod-validation.pipe.ts). A
// bare `@Body()` typed with a TypeScript interface is not checked at all at
// runtime. This spec pins how many bare `@Body()` params each controller has
// today and fails when a count goes UP or a new controller adds one, so new
// routes validate their bodies. When you add a schema to an existing route,
// lower (or delete) its entry here.
//
// The webhook controllers under triggers/ take provider payloads that their
// signature guards and per-provider normalizers check, and are expected to
// stay on this list.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC_ROOT = join(__dirname);

/** Bare `@Body()` params per controller as of this spec (91 in 40 files). */
const BASELINE = new Map<string, number>([
  ['architecture-map/architecture-map.controller.ts', 6],
  ['artifacts/artifact-grants.controller.ts', 2],
  ['artifacts/artifacts.controller.ts', 1],
  ['buzz/buzz-connection.controller.ts', 3],
  ['comms/comms.controller.ts', 3],
  ['demo/demo.controller.ts', 1],
  ['diagnosis/agent-definition.controller.ts', 1],
  ['edge/edge-join.controller.ts', 1],
  ['edge/edge-shortlink.controller.ts', 1],
  ['edge/edge.controller.ts', 11],
  ['edge/guardrail-decisions.controller.ts', 2],
  ['incidents/incident-share.controller.ts', 2],
  ['integrations/integrations.controller.ts', 7],
  ['mcp-gateway/mcp-gateway.controller.ts', 1],
  ['oncall/chat-bridge.controller.ts', 1],
  ['oncall/escalation-config.controller.ts', 1],
  ['oncall/oncall-egress.controller.ts', 1],
  ['oncall/oncall.controller.ts', 3],
  ['remediation/remediation.controller.ts', 1],
  ['scim/scim.controller.ts', 4],
  ['signals/signals.controller.ts', 1],
  ['tenant-idp/cli-handoff.controller.ts', 2],
  ['tenant-idp/cli-refresh.controller.ts', 2],
  ['tenant-idp/edge-refresh.controller.ts', 2],
  ['tenant-idp/session-refresh.controller.ts', 2],
  ['triggers/alertmanager-webhook.controller.ts', 1],
  ['triggers/buzz-webhook.controller.ts', 1],
  ['triggers/multi-source.controller.ts', 1],
  ['triggers/opsgenie-webhook.controller.ts', 1],
  ['triggers/triggers-provider.controller.ts', 1],
  ['triggers/triggers.controller.ts', 1],
  ['vendor-status/vendor-status.controller.ts', 1],
  ['vetting/admission-policy.controller.ts', 1],
  ['vetting/admission.controller.ts', 7],
  ['vetting/vetting.controller.ts', 5],
  ['voice/voice-recording.controller.ts', 1],
  ['voice/voice-retention.controller.ts', 1],
  ['voice/voice.controller.ts', 5],
  ['widget-data/widget-data.controller.ts', 1],
  ['workflows/workflow-config.controller.ts', 1],
]);

function bareBodyCounts(dir: string, out = new Map<string, number>()): Map<string, number> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      bareBodyCounts(full, out);
    } else if (full.endsWith('.controller.ts')) {
      const count = (readFileSync(full, 'utf8').match(/@Body\(\s*\)/g) ?? []).length;
      if (count > 0) out.set(relative(SRC_ROOT, full), count);
    }
  }
  return out;
}

describe('request bodies are validated at runtime', () => {
  it('adds no new bare @Body() params (use ZodValidationPipe)', () => {
    const grown = [...bareBodyCounts(SRC_ROOT)]
      .filter(([file, count]) => count > (BASELINE.get(file) ?? 0))
      .map(([file, count]) => `${file}: ${count} bare @Body() (baseline ${BASELINE.get(file) ?? 0})`);
    expect(grown).toEqual([]);
  });
});
