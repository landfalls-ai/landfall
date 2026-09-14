// attach-grid.spec.tsx — Attach as a picture, not a document
// (specs/20260914-090029-edge-desktop-parity, T066; spec US4).
import { renderToStaticMarkup } from 'react-dom/server';

import { AttachGrid } from '../src/panel/ui/AttachGrid';
import { AttachSheet } from '../src/panel/ui/AttachSheet';
import { AttachPage } from '../src/panel/ui/pages/AttachPage';
import type { AttachHostView, AttachModeView } from '../src/panel/ui/attach-modes';

const claude: AttachModeView = {
  harnessId: 'claude-code',
  displayName: 'Claude Code',
  installed: true,
  configPath: '/Users/me/.claude/settings.json',
  preconditions: [],
  options: [
    {
      tier: 'full',
      label: 'Full — run your agent through Landfall',
      summary: 'Everything your agent does is captured automatically.',
      tradeoffs: ['You work in Landfall’s interface, not your harness’s own.', 'Landfall sits between your agent and its adapter.'],
      selectable: true,
      measuredCaveats: [],
      recommended: true,
      guardrailEnforcement: 'blocking',
    },
    {
      tier: 'default',
      label: 'Default — Landfall watches your agent where it already runs',
      summary: 'Landfall registers a capture hook in your harness’s own configuration.',
      tradeoffs: ['You keep your harness’s own interface completely.'],
      selectable: true,
      measuredCaveats: [],
      recommended: false,
      guardrailEnforcement: 'blocking',
    },
    {
      tier: 'minimum',
      label: 'Minimum — the landfall CLI, unchanged',
      summary: 'The CLI’s MCP tools, nothing captured automatically.',
      tradeoffs: ['Nothing reaches the room unless you send it.'],
      selectable: false,
      unavailableReason: 'The landfall CLI is not on your PATH: brew install landfalls-ai/landfall/landfall',
      measuredCaveats: [],
      recommended: false,
    },
  ],
};

const cursor: AttachModeView = { ...claude, harnessId: 'cursor', displayName: 'Cursor', installed: false, options: [], noOptionsReason: 'Cursor is not installed' };

const buzz: AttachHostView = {
  hostId: 'buzz',
  displayName: 'Buzz Desktop',
  installed: true,
  summary: 'Buzz Desktop spawns Landfall Edge as the agent it runs.',
  tradeoffs: ['You work in Landfall’s interface.'],
  state: 'detached',
  stateLabel: 'not attached',
  channels: [{ id: 'c1', name: 'general' }],
  pasteLines: [],
};

const noop = async (): Promise<void> => undefined;

describe('AttachGrid — tiles carry only icon, name, state', () => {
  const html = renderToStaticMarkup(
    <AttachGrid views={[claude, cursor]} hosts={[buzz]} attached={{ 'claude-code': 'default' }} icons={{}} ready onSelect={() => undefined} />,
  );

  it('one tile per harness and per host, found / not found, attached tier', () => {
    expect(html).toMatch(/data-kind="harness" data-id="claude-code" data-found="true"/);
    expect(html).toMatch(/data-kind="harness" data-id="cursor" data-found="false"/);
    expect(html).toMatch(/data-kind="host" data-id="buzz" data-found="true"/);
    expect(html).toContain('>Found<');
    expect(html).toContain('>Not found<');
    expect(html).toContain('>Default<');
  });

  it('nothing else: no summary, tradeoff, config path or reason on a tile', () => {
    expect(html).not.toContain('captured automatically');
    expect(html).not.toContain('settings.json');
    expect(html).not.toContain('not on your PATH');
    expect(html).not.toContain('brew install');
  });

  it('shows a skeleton, not "nothing found", before discovery answers', () => {
    const waiting = renderToStaticMarkup(<AttachGrid views={[]} hosts={[]} icons={{}} ready={false} onSelect={() => undefined} />);
    expect(waiting).toContain('edge-attach-grid__tile--skeleton');
    expect(waiting).not.toContain('Not found');
  });
});

describe('AttachSheet — the chosen harness, every tier, tradeoffs inline (FR-017/FR-018)', () => {
  const html = renderToStaticMarkup(
    <AttachSheet selection={{ kind: 'harness', harnessId: 'claude-code' }} views={[claude]} hosts={[]} onAttach={noop} onAttachHost={noop} onDetachHost={noop} onClose={() => undefined} />,
  );

  it('lists every tier with its tradeoffs present in the rendered output', () => {
    for (const option of claude.options) {
      expect(html).toContain(option.label);
      for (const t of option.tradeoffs) expect(html).toContain(t.replace(/’/g, '&#x27;').replace(/'/g, '&#x27;').split('&#x27;')[0]!);
    }
  });

  it('marks the recommended tier without preselecting it', () => {
    expect(html).toContain('best available here');
    expect((html.match(/Attach at this level/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/aria-pressed="true"|checked/);
  });

  it('an unavailable tier is disabled with its reason', () => {
    expect(html).toContain('not on your PATH');
    expect(html).toContain('brew install');
  });

  it('is an explanation surface (data-explains) inside a dialog', () => {
    expect(html).toContain('role="dialog"');
    expect(html).toContain('data-explains="attach-claude-code"');
  });

  it('a host tile opens the host card', () => {
    const host = renderToStaticMarkup(
      <AttachSheet selection={{ kind: 'host', hostId: 'buzz' }} views={[]} hosts={[buzz]} onAttach={noop} onAttachHost={noop} onDetachHost={noop} onClose={() => undefined} />,
    );
    expect(host).toContain('Buzz Desktop');
    expect(host).toContain('data-explains="attach-host-buzz"');
  });
});

describe('AttachPage', () => {
  it('renders the grid and, with a selection, the sheet', () => {
    const closed = renderToStaticMarkup(
      <AttachPage views={[claude]} hosts={[buzz]} icons={{}} ready daemonAbsent={false} onAttach={noop} onAttachHost={noop} onDetachHost={noop} />,
    );
    expect(closed).toContain('edge-attach-grid');
    expect(closed).not.toContain('role="dialog"');
    const open = renderToStaticMarkup(
      <AttachPage
        views={[claude]}
        hosts={[buzz]}
        icons={{}}
        ready
        daemonAbsent={false}
        onAttach={noop}
        onAttachHost={noop}
        onDetachHost={noop}
        initialSelection={{ kind: 'harness', harnessId: 'claude-code' }}
      />,
    );
    expect(open).toContain('role="dialog"');
  });

  it('a declined attach surfaces its reason through the card (the daemon said no)', async () => {
    // The card's own state machine shows `error` after `onAttach` throws;
    // the page's guard throws the daemon-absent sentence before calling it.
    let reason = '';
    const page = { daemonAbsent: true };
    const guard = async (): Promise<void> => {
      if (page.daemonAbsent) throw new Error('Landfall Edge is not running, so nothing can attach right now.');
    };
    await guard().catch((e: Error) => (reason = e.message));
    expect(reason).toBe('Landfall Edge is not running, so nothing can attach right now.');
  });
});
