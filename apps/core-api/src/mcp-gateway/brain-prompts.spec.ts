// brain-prompts.spec.ts: specs/20261002-second-brain-vault (FR-014).
// Incident memory's skills as MCP prompts: which a session is offered, and that
// a prompt is the vault's own skill text.
import { renderVault, parseFrontmatter } from '@landfall/brain-vault';
import { BRAIN_PROMPTS, assertNoRawIdentifiers } from '@landfall/mcp-gateway';
import { getBrainPrompt, listBrainPrompts } from './brain-prompts';

const ORG_WIDE = { scopes: ['mcp:read' as const], incidentScope: 'organization' as const };
const PINNED = { scopes: ['mcp:read' as const], incidentScope: { incidentId: 'incident-42' } };
const NO_READ = { scopes: ['mcp:ack' as const], incidentScope: 'organization' as const };

describe('incident memory prompts', () => {
  it('offers brain-query, brain-health and brain-review to an organization-wide read grant', () => {
    const prompts = listBrainPrompts(ORG_WIDE);
    expect(prompts.map((p) => p.name)).toEqual(['brain-query', 'brain-health', 'brain-review']);
    expect(prompts.map((p) => p.name)).toEqual([...BRAIN_PROMPTS]);
    for (const prompt of prompts) {
      expect(prompt.title.length).toBeGreaterThan(0);
      expect(prompt.description.length).toBeGreaterThan(80);
    }
  });

  it('offers nothing to a session that could not use incident memory: an incident-scoped grant, or one without the read scope', () => {
    expect(listBrainPrompts(PINNED)).toEqual([]);
    expect(listBrainPrompts(NO_READ)).toEqual([]);
    for (const name of BRAIN_PROMPTS) {
      expect(getBrainPrompt(PINNED, name)).toBeUndefined();
      expect(getBrainPrompt(NO_READ, name)).toBeUndefined();
    }
  });

  it('answers an unknown prompt, and a skill that is not offered as a prompt, the same way: nothing', () => {
    expect(getBrainPrompt(ORG_WIDE, 'nope')).toBeUndefined();
    expect(getBrainPrompt(ORG_WIDE, '')).toBeUndefined();
    expect(getBrainPrompt(ORG_WIDE, 'brain-notes')).toBeUndefined();
    expect(getBrainPrompt(ORG_WIDE, '../brain-query')).toBeUndefined();
  });

  it('returns the body of the matching skill, the same text the vault carries', () => {
    const files = renderVault(
      { org: { slug: 'acme', name: 'Acme' }, generatedAt: '2026-10-02T16:00:00.000Z', webBaseUrl: 'https://app.landfalls.ai', lessons: [], resources: [], dependencies: [], incidents: [], improvements: [] },
      { ids: 'omit' },
    );
    for (const name of BRAIN_PROMPTS) {
      const prompt = getBrainPrompt(ORG_WIDE, name)!;
      const skill = files.find((f) => f.path === `skills/${name}/SKILL.md`)!;
      const { properties, body } = parseFrontmatter(skill.content);
      expect(prompt.messages).toHaveLength(1);
      expect(prompt.messages[0].role).toBe('user');
      expect(prompt.messages[0].content.type).toBe('text');
      expect(prompt.messages[0].content.text).toBe(body);
      expect(prompt.description).toBe(properties['description']);
      // Static text: nothing in it trips the connector's identifier rule.
      expect(() => assertNoRawIdentifiers(JSON.stringify(prompt))).not.toThrow();
    }
    const query = getBrainPrompt(ORG_WIDE, 'brain-query')!.messages[0].content.text;
    expect(query).toContain('brain_index');
    // The prompts describe the tools as they are: an overview, a folder at a time, a page in parts.
    for (const word of ['`folder`', '`nextOffset`', '`offset`', '`truncated`', '#^ev-<seq>']) expect(query).toContain(word);
    expect(getBrainPrompt(ORG_WIDE, 'brain-health')!.messages[0].content.text).toContain('`nextOffset`');
  });
});
