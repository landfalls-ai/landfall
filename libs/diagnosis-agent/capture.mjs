import { writeFileSync } from 'node:fs';
import { buildModel } from './src/model.mjs';
import { modelConfigFromEnv } from './src/model-config-from-env.mjs';
import { runScenario, SCENARIO } from './src/scenario.mjs';

const modelConfig = modelConfigFromEnv();

const OUT = process.env.CAPTURE_OUT ?? '/tmp/agent-session.json';
const timeline = [];
const t0 = Date.now();
const at = () => Date.now() - t0;
const onNarrate = (e) => {
  if (e.kind === 'query') timeline.push({ t: at(), kind: 'query', source: e.source, operation: e.operation, resource: e.resource });
  if (e.kind === 'denied') timeline.push({ t: at(), kind: 'denied', resource: e.resource });
  if (e.kind === 'finding') timeline.push({ t: at(), kind: 'finding', text: e.text, resource: e.resource });
  if (e.kind === 'widget') timeline.push({ t: at(), kind: 'widget', widgetType: e.type, title: e.title, resource: e.request.query.resource, rationale: e.rationale });
  if (e.kind === 'hypothesis') timeline.push({ t: at(), kind: 'hypothesis', statement: e.statement, confidence: e.confidence, evidence: e.evidence });
  if (e.kind === 'proposal') timeline.push({ t: at(), kind: 'proposal', description: e.description, dryRunPreview: e.dryRunPreview, status: e.status });
};
const out = await runScenario(buildModel(modelConfig), { onNarrate });
const finalText = out.result?.message?.content?.map?.((c) => c.text).filter(Boolean).join(' ') ?? '';
writeFileSync(OUT, JSON.stringify({
  model: modelConfig.label,
  incident: SCENARIO.ctx.incidentId, entity: SCENARIO.ctx.entityHint,
  wallMs: out.wallMs, timeline, finalText,
  counts: { queries: out.queries.length, findings: out.findings.length, widgets: out.widgets.length, hypotheses: out.hypotheses.length, proposals: out.proposals.length, denials: out.denials.length },
}, null, 2));
console.log(`captured ${timeline.length} events (${(out.wallMs/1000).toFixed(1)}s, ${out.findings.length} findings, ${out.widgets.length} widgets) -> ${OUT}`);
