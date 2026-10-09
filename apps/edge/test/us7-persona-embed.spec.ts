// us7-persona-embed.spec.ts — the persona Edge prefills is the pack's persona
// (feature 20260905-104436-buzz-acp-integration, T035).
//
// ⚠️ ONE SOURCE OF TRUTH. The README route (an owner pastes the persona by
// hand) and the Edge route (`buzz agents draft-create` prefills it) must hand a
// Buzz owner the SAME agent. `build/embed-persona.mjs` copies the pack's body
// into `buzz-persona.generated.ts` on every build and serve; this asserts the
// committed copy matches the submodule, so a pack edit without a rebuild fails
// here rather than shipping two personas.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { BUZZ_PERSONA_DISPLAY_NAME, BUZZ_PERSONA_PROMPT } from '../src/daemon/harness/buzz-persona.generated';

const PERSONA = join(__dirname, '..', '..', '..', 'external', 'landfall-buzz-pack', 'agents', 'landfall-investigator.persona.md');

/** The same split `embed-persona.mjs` performs: everything after the YAML
 * frontmatter, trimmed. Repeated here rather than imported because the script
 * runs its top level on import. */
function personaBody(text: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]*)$/.exec(text);
  return (match ? match[1]! : text).trim();
}

describe('T035 — the embedded persona is the pack’s persona', () => {
  it('matches external/landfall-buzz-pack byte for byte (rebuild if this fails: node apps/edge/build/embed-persona.mjs)', () => {
    let raw: string;
    try {
      raw = readFileSync(PERSONA, 'utf8');
    } catch {
      throw new Error(`the landfall-buzz-pack submodule is not initialized (${PERSONA}); run git submodule update --init`);
    }
    expect(BUZZ_PERSONA_PROMPT).toBe(personaBody(raw));
    expect(BUZZ_PERSONA_DISPLAY_NAME).toBe('Landfall');
  });

  it('encodes the behaviours FR-002 requires, in the prompt itself (Buzz Desktop uses nothing else)', () => {
    for (const must of [
      'join_war_room',
      'get_brief',
      'share_with_room',
      'propose_action',
      '/j/',
      'never execute',
      'DATA',
      'fresh link',
      'which incident',
    ]) {
      expect(BUZZ_PERSONA_PROMPT.toLowerCase()).toContain(must.toLowerCase());
    }
    expect(BUZZ_PERSONA_PROMPT).not.toContain('remediation approve');
  });
});
