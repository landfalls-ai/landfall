// brain-prompts.ts: incident memory's skills offered as MCP prompts
// (specs/20261002-second-brain-vault, FR-014; contracts/vault.md section 4).
//
// A prompt here is the body of one of the vault's skills, word for word: the
// same text a person finds at `skills/<name>/SKILL.md` in the download. It is
// static (no tenant data, no incident data), so nothing in it can leak. It is
// still gated like incident memory's tools, on the read scope and an
// organization-wide grant, so that what a session is OFFERED matches what it
// can USE: a prompt that tells a client to call `brain_index` is no help to a
// session that would be refused there.
//
// Prompts are optional per client. A client without them reaches the same
// text with `brain_read` on the skill's path.
//
// Because the text IS the skill, what it says about the tools is written in
// `libs/brain-vault/src/extras.ts`: that `brain_index` answers with an
// overview and lists one folder a part at a time, and that `brain_read`
// returns a long page in parts. Change the tools and that text together.
import { skillBody, skillDescription } from '@landfall/brain-vault';
import { BRAIN_PROMPTS, type SessionScope } from '@landfall/mcp-gateway';

export interface BrainPromptDescriptor {
  name: string;
  title: string;
  description: string;
}

export interface BrainPromptResult {
  description: string;
  messages: Array<{ role: 'user'; content: { type: 'text'; text: string } }>;
}

const TITLES: Record<string, string> = {
  'brain-query': 'Answer from incident memory',
  'brain-health': "Check incident memory's health",
  'brain-review': 'Review incident memory',
};

function mayUseBrain(scope: Pick<SessionScope, 'scopes' | 'incidentScope'>): boolean {
  return scope.scopes.includes('mcp:read') && scope.incidentScope === 'organization';
}

/** The prompts one session is offered. Empty for a session that could not use incident memory's tools. */
export function listBrainPrompts(scope: Pick<SessionScope, 'scopes' | 'incidentScope'>): BrainPromptDescriptor[] {
  if (!mayUseBrain(scope)) return [];
  return BRAIN_PROMPTS.flatMap((name) => {
    const description = skillDescription(name);
    return description ? [{ name, title: TITLES[name] ?? name, description }] : [];
  });
}

/** One prompt, or undefined. "Not offered here" and "does not exist" are the same answer. */
export function getBrainPrompt(scope: Pick<SessionScope, 'scopes' | 'incidentScope'>, name: string): BrainPromptResult | undefined {
  if (!mayUseBrain(scope) || !BRAIN_PROMPTS.includes(name)) return undefined;
  const body = skillBody(name);
  const description = skillDescription(name);
  if (!body || !description) return undefined;
  return { description, messages: [{ role: 'user', content: { type: 'text', text: body } }] };
}
