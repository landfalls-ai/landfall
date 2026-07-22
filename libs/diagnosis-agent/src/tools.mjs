// The capability-scoped tool set. Scope + tenant come from the trusted RunContext
// (the model never sets them); out-of-scope reads are DENIED; there is no write tool.
import { tool } from '@strands-agents/sdk';
import { z } from 'zod';
import { buildWidgetSpec } from './codegen.mjs';

export function buildTools(ctx, ports) {
  const inScope = (s, o, r) =>
    ctx.scope.sources.includes(s) && ctx.scope.operations.includes(o) && ctx.scope.resources.includes(r);

  const query_metric = tool({
    name: 'query_metric',
    description: 'Read a metric or log resource (read-only). source/operation/resource must be within scope.',
    inputSchema: z.object({
      source: z.string().describe('e.g. cloudwatch'),
      operation: z.string().describe('e.g. getMetricStatistics | filterLogEvents'),
      resource: z.string().describe('one of the scope resources'),
    }),
    callback: async (i) => {
      if (!inScope(i.source, i.operation, i.resource)) {
        ports.narrate({ kind: 'denied', ...i });
        return `DENIED: ${i.source}/${i.operation}/${i.resource} is outside this incident's scope.`;
      }
      const raw = await ports.data.query(ctx, i);
      ports.narrate({ kind: 'query', ...i });
      return JSON.stringify(raw);
    },
  });

  const post_finding = tool({
    name: 'post_finding',
    description: 'Post a finding with the resource it came from (provenance required).',
    inputSchema: z.object({
      text: z.string(),
      resource: z.string().describe('the scope resource this finding is based on'),
    }),
    callback: (i) => {
      if (!ctx.scope.resources.includes(i.resource)) return 'REJECTED: finding must cite a real queried resource.';
      ports.finding(i);
      return 'ok';
    },
  });

  const raise_hypothesis = tool({
    name: 'raise_hypothesis',
    description: 'State the single most likely root cause, confidence 0-1, and evidence resources.',
    inputSchema: z.object({
      statement: z.string(),
      confidence: z.number().min(0).max(1),
      evidence: z.array(z.string()),
    }),
    callback: (i) => {
      ports.hypothesis(i);
      return 'ok';
    },
  });

  const add_widget = tool({
    name: 'add_widget',
    description: 'Add a dashboard widget that visualizes a finding. The dashboard engine compiles + sandboxes it.',
    inputSchema: z.object({
      widgetType: z.enum(['chart', 'stat', 'table', 'logView', 'timeline']),
      title: z.string(),
      resource: z.string().describe('a scope resource to visualize'),
      transform: z.enum(['passthrough', 'clamp-negative', 'last-value', 'rate']).default('passthrough'),
      rationale: z.string(),
    }),
    callback: (i) => {
      if (!ctx.scope.resources.includes(i.resource)) return 'REJECTED: widget must visualize a scoped resource.';
      const spec = buildWidgetSpec(ctx, i);
      ports.widget(spec);
      return `widget ${spec.widgetId} created (${i.widgetType}) and added to the canvas`;
    },
  });

  const propose_remediation = tool({
    name: 'propose_remediation',
    description: 'Propose a remediation with a dry-run preview. PROPOSAL ONLY — a human must approve; you cannot execute anything.',
    inputSchema: z.object({ description: z.string(), dryRunPreview: z.string() }),
    callback: (i) => {
      ports.proposal({ description: i.description, dryRunPreview: i.dryRunPreview, status: 'proposed' });
      return 'proposed — awaiting human approval; nothing was executed.';
    },
  });

  return [query_metric, post_finding, add_widget, raise_hypothesis, propose_remediation];
}
