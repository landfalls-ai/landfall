// The bounded investigation runner: assemble the Strands agent with the scoped
// tools and drive one investigation, streaming events to the narration port.
import { Agent } from '@strands-agents/sdk';
import { SYSTEM_PROMPT } from './system-prompt.mjs';
import { buildTools } from './tools.mjs';

export async function runInvestigation(ctx, ports, { model }) {
  const agent = new Agent({ model, systemPrompt: SYSTEM_PROMPT, tools: buildTools(ctx, ports) });
  const prompt =
    `A CloudWatch alarm opened incident ${ctx.incidentId} for ${ctx.entityHint}. ` +
    `Investigate it. Your scope resources are: ${ctx.scope.resources.join(', ')} ` +
    `(source=${ctx.scope.sources.join('/')}, operations=${ctx.scope.operations.join('/')}). ` +
    `Query them, post findings with provenance, then raise one root-cause hypothesis.`;
  const started = Date.now();
  const result = await agent.invoke(prompt);
  return { result, wallMs: Date.now() - started };
}
