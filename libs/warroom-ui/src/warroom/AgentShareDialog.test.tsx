// AgentShareDialog.test.tsx — 2026-09-28 (room copy and declare). A redeemed
// agent link acts as whoever created it, so the dialog must say it connects
// YOUR agent as you, and that each teammate creates their own. It used to say
// to paste it into "any teammate's" agent and "mint a new one per teammate".
// String-rendered (react-dom/server, no jsdom).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { AGENT_SHARE_HINT, AGENT_SHARE_OWN_LINK, AgentShareDialog } from './AgentShareDialog';

function render(): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <AgentShareDialog slug="acme" incident="inc-1" onClose={() => undefined} />
    </QueryClientProvider>,
  );
}

describe('<AgentShareDialog> copy', () => {
  it('says the link connects your own agent, as you', () => {
    const html = render();
    expect(html).toContain('your own coding agent');
    expect(html).toContain('as you');
    expect(html).toContain('under your name');
  });

  it('says each teammate creates their own link, and never to hand it on', () => {
    expect(AGENT_SHARE_OWN_LINK).toContain('Each teammate opens this room in their own browser and creates their own link');
    expect(AGENT_SHARE_OWN_LINK).toContain('Do not send it to a teammate');
    expect(render()).toContain('works once and expires in 15 minutes');
  });

  it("no longer tells anyone to paste it into a teammate's agent, and names no tool", () => {
    const html = render();
    expect(html).not.toMatch(/teammate(&#x27;|')s MCP-capable agent/);
    expect(html).not.toContain('mint a new one per teammate');
    expect(html).not.toContain('get_updates');
    expect(`${AGENT_SHARE_HINT} ${AGENT_SHARE_OWN_LINK}`).not.toContain('—');
  });
});
